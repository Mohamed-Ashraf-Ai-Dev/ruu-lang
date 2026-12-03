// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Dependency audit: `ruu audit <file>` inside a project, or `ruu audit --deps <file-or-dir>`.
//
// It reads ruu.json, ruu.lock, deps/ and an optional advisory list, and reports. It never
// resolves, fetches, restores or writes anything: `ruu run` and `ruu build` will quietly
// re-vendor a missing deps/ entry or write a missing lock, an audit must not.
//
//   E-D001 error    ruu.json lists dependencies but there is no ruu.lock
//   E-D002 error    ruu.json and ruu.lock disagree (a name on one side only, or a version)
//   E-D003 error    deps/<name> does not hold the bytes ruu.lock recorded (sha256 integrity)
//   E-D004 error    deps/<name> is missing from disk
//   E-D005 error    deps/ holds a package that ruu.lock does not list (vendored but unreviewed)
//   E-D006 error    a locked package is inconsistent: its own manifest name or version differs
//                   from the lock, its entry file is missing, or it lists a dependency the lock lacks
//   E-D007 error    a symlink inside deps/ (it could point outside the project)
//   E-D008 warning  a dependency that is not pinned to something immutable: a path outside the
//                   project, or a git ref that is not a full commit hash
//   E-D009 error    a locked dependency graph that has a cycle
//   E-D100 error    a package or version named by an advisory (ruu-advisories.json or --advisories=)
//   E-D101 error    an advisory file that cannot be read
//   E-D110 info     what a dependency's source can reach: unsafe blocks, fs, io, os, time, random
//   E-D111 warning  a dependency that can write files, exit the process, read the environment or
//                   open the network
//
// The advisory list is a local file. Nothing here talks to a network, so "no advisories" means
// "none in the list you gave", and the report says which list that was.

import { existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, dirname, resolve, relative, sep, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { findProjectRoot } from '../package/project.js';
import { readManifest, DEPS, MANIFEST } from '../package/manifest.js';
import { readLock, integrityOf } from '../package/lock.js';
import { readTree } from '../package/sources.js';
import { PackageError } from '../package/errors.js';
import { usedNatives } from './native-use.js';

const find = (severity, code, message, file) => ({ severity, code, message, line: 0, col: 0, file });

// Versions are exact x.y.z. A range is space-separated comparators that must all hold, such as
// ">=1.0.0 <1.0.3". A bare version means equality.
export function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
export function matchesRange(version, range) {
  const v = parseVersion(version);
  if (!v) return false;
  const parts = String(range).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return false;
  for (const part of parts) {
    const m = /^(<=|>=|<|>|=)?(\d+\.\d+\.\d+)$/.exec(part);
    if (!m) throw new Error(`bad version comparator '${part}'`);
    const c = cmp(v, parseVersion(m[2]));
    const ok = { '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0, '=': c === 0, undefined: c === 0 }[m[1]];
    if (!ok) return false;
  }
  return true;
}

function loadAdvisories(paths, findings) {
  const list = [];
  for (const p of paths) {
    let raw;
    try { raw = JSON.parse(readFileSync(p, 'utf8')); } catch (e) {
      findings.push(find('error', 'E-D101', `advisory file ${p} cannot be read: ${e.message}`, p));
      continue;
    }
    const items = Array.isArray(raw) ? raw : raw?.advisories;
    if (!Array.isArray(items)) { findings.push(find('error', 'E-D101', `advisory file ${p} must hold an "advisories" array`, p)); continue; }
    items.forEach((a, i) => {
      if (!a || typeof a.package !== 'string' || typeof a.versions !== 'string' || typeof a.id !== 'string') {
        findings.push(find('error', 'E-D101', `advisory #${i + 1} in ${p} needs "id", "package" and "versions"`, p));
        return;
      }
      try { matchesRange('0.0.0', a.versions); } catch (e) { findings.push(find('error', 'E-D101', `advisory ${a.id} in ${p}: ${e.message}`, p)); return; }
      list.push({ ...a, file: p });
    });
  }
  return list;
}

function symlinks(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isSymbolicLink()) out.push(full);
    else if (e.isDirectory()) symlinks(full, out);
  }
  return out;
}

function hasCycle(packages) {
  const state = new Map();
  const visit = (n, path) => {
    if (state.get(n) === 2) return null;
    if (state.get(n) === 1) return [...path.slice(path.indexOf(n)), n];
    state.set(n, 1);
    for (const d of Object.keys(packages[n]?.dependencies ?? {})) {
      if (!packages[d]) continue;
      const c = visit(d, [...path, n]);
      if (c) return c;
    }
    state.set(n, 2);
    return null;
  };
  for (const n of Object.keys(packages)) { const c = visit(n, []); if (c) return c; }
  return null;
}

// start: a file or directory inside the project. Returns { findings, summary } where summary
// says what was checked, so a clean result is not mistaken for "nothing looked at".
export function auditDependencies(start, { advisories = [] } = {}) {
  const findings = [];
  const abs = resolve(start);
  const startDir = existsSync(abs) && lstatSync(abs).isDirectory() ? abs : dirname(abs);
  const root = findProjectRoot(startDir);
  if (!root) return { findings, summary: { project: null, checked: false, reason: `no ${MANIFEST} found at or above ${startDir}` } };

  const manifestFile = join(root, MANIFEST);
  let manifest;
  try { manifest = readManifest(root); } catch (e) {
    if (e instanceof PackageError) { findings.push(find('error', e.code, e.message, manifestFile)); return { findings, summary: { project: root, checked: false, reason: 'manifest unreadable' } }; }
    throw e;
  }
  const declared = Object.keys(manifest.dependencies);
  const lockFile = join(root, 'ruu.lock');
  let lock = null;
  try { lock = readLock(root); } catch (e) {
    if (e instanceof PackageError) { findings.push(find('error', 'E-D002', e.message, lockFile)); return { findings, summary: { project: root, checked: false, reason: 'lock unreadable' } }; }
    throw e;
  }

  if (!lock) {
    if (declared.length) findings.push(find('error', 'E-D001', `ruu.json lists ${declared.length} dependenc${declared.length === 1 ? 'y' : 'ies'} (${declared.join(', ')}) but there is no ruu.lock, so nothing pins what they contain`, lockFile));
    return { findings, summary: { project: root, checked: true, packages: 0, lock: false } };
  }

  // ruu.json <-> ruu.lock
  const locked = lock.root ?? {};
  for (const n of declared) if (!(n in locked)) findings.push(find('error', 'E-D002', `'${n}' is in ruu.json but not in ruu.lock`, lockFile));
  for (const n of Object.keys(locked)) if (!declared.includes(n)) findings.push(find('error', 'E-D002', `'${n}' is in ruu.lock but not in ruu.json`, lockFile));
  for (const [n, v] of Object.entries(locked)) {
    const want = manifest.dependencies[n]?.version;
    if (want && v && want !== v) findings.push(find('error', 'E-D002', `ruu.json requires ${n}@${want} but ruu.lock holds ${n}@${v}`, lockFile));
  }

  const depsDir = join(root, DEPS);
  const names = Object.keys(lock.packages).sort();

  // deps/ holds nothing the lock does not list
  if (existsSync(depsDir)) {
    for (const e of readdirSync(depsDir, { withFileTypes: true })) {
      if (!lock.packages[e.name]) findings.push(find('error', 'E-D005', `deps/${e.name} is not listed in ruu.lock: code is vendored that no one pinned`, join(depsDir, e.name)));
    }
  }

  const advisoryHits = [];
  for (const name of names) {
    const pkg = lock.packages[name];
    const dir = join(depsDir, name);
    if (!existsSync(dir)) { findings.push(find('error', 'E-D004', `deps/${name} is missing (ruu.lock expects ${name}@${pkg.version})`, dir)); continue; }

    for (const link of symlinks(dir)) findings.push(find('error', 'E-D007', `${relative(root, link)} is a symlink; vendored packages must be plain files`, link));

    const files = readTree(dir);
    const actual = integrityOf(files);
    if (actual !== pkg.integrity) findings.push(find('error', 'E-D003', `deps/${name} does not match ruu.lock (lock ${pkg.integrity.slice(0, 19)}..., disk ${actual.slice(0, 19)}...)`, dir));

    // the package's own manifest must agree with the lock entry
    let pm = null;
    try { pm = readManifest(dir); } catch (e) { findings.push(find('error', 'E-D006', `deps/${name}: ${e.message}`, dir)); }
    if (pm) {
      if (pm.name !== name) findings.push(find('error', 'E-D006', `deps/${name}/ruu.json is named '${pm.name}'`, dir));
      if (pm.version !== pkg.version) findings.push(find('error', 'E-D006', `deps/${name}/ruu.json is version ${pm.version} but ruu.lock says ${pkg.version}`, dir));
      for (const d of Object.keys(pm.dependencies)) if (!lock.packages[d]) findings.push(find('error', 'E-D006', `${name} depends on '${d}', which ruu.lock does not hold`, dir));
    }
    if (!files.has(String(pkg.entry).replace(/^\.\//, ''))) findings.push(find('error', 'E-D006', `deps/${name} has no entry file '${pkg.entry}'`, dir));

    // source pinning
    const s = pkg.source ?? {};
    if (s.kind === 'path') {
      const target = s.resolved ? s.resolved : (isAbsolute(s.path) ? s.path : resolve(root, s.path));
      const rel = relative(root, target);
      if (rel.startsWith('..') || isAbsolute(rel)) findings.push(find('warning', 'E-D008', `${name} comes from a path outside the project (${s.path}); the lock pins its bytes, but the source can change under a later \`ruu add\``, lockFile));
    } else if (s.kind === 'git' && !/^[0-9a-f]{40}$/.test(String(s.rev))) {
      findings.push(find('warning', 'E-D008', `${name} is locked to git ref '${s.rev}', which is not a full commit hash; a tag can be moved`, lockFile));
    }

    // advisories
    for (const a of advisories) {
      if (a.package === name && matchesRange(pkg.version, a.versions)) {
        advisoryHits.push({ package: name, id: a.id });
        findings.push(find(a.severity === 'warning' ? 'warning' : 'error', 'E-D100', `${name}@${pkg.version} matches advisory ${a.id}${a.summary ? `: ${a.summary}` : ''} (affects ${a.versions}, from ${a.file})`, dir));
      }
    }

    // what the code can reach
    const caps = new Map();
    let unsafeCount = 0;
    for (const [rel, bytes] of files) {
      if (!rel.endsWith('.ruu')) continue;
      const u = usedNatives(bytes.toString('utf8'));
      unsafeCount += u.unsafe.length;
      for (const [cap, natives] of u.caps) caps.set(cap, [...new Set([...(caps.get(cap) ?? []), ...natives])]);
    }
    const capNames = [...caps.keys()].sort();
    if (capNames.length || unsafeCount) {
      findings.push(find('info', 'E-D110', `${name}@${pkg.version} can reach: ${[...capNames, ...(unsafeCount ? [`${unsafeCount} unsafe block${unsafeCount === 1 ? '' : 's'}`] : [])].join(', ')}`, dir));
    }
    const risky = capNames.filter((c) => c === 'fs.write' || c === 'os.exit' || c === 'os.env' || c === 'ffi' || c.startsWith('net.'));
    if (risky.length) findings.push(find('warning', 'E-D111', `${name}@${pkg.version} can ${risky.map((c) => ({ 'fs.write': 'write files', 'os.exit': 'exit the process', 'os.env': 'read the environment', ffi: 'call foreign code (extern)' }[c] ?? 'use the network')).join(', ')} (${risky.flatMap((c) => caps.get(c)).join(', ')})`, dir));
  }

  const cyc = hasCycle(lock.packages);
  if (cyc) findings.push(find('error', 'E-D009', `ruu.lock has a dependency cycle: ${cyc.join(' -> ')}`, lockFile));

  const digest = createHash('sha256').update(JSON.stringify(lock)).digest('hex').slice(0, 12);
  return { findings, summary: { project: root, checked: true, lock: true, lockDigest: digest, packages: names.length, advisoryFiles: [...new Set(advisories.map((a) => a.file))], advisories: advisories.length, advisoryHits } };
}

// The advisory lists in effect: --advisories=<file> (repeatable by comma) and <project>/ruu-advisories.json.
export function advisoryPaths(root, explicit) {
  const out = [];
  if (root && existsSync(join(root, 'ruu-advisories.json'))) out.push(join(root, 'ruu-advisories.json'));
  for (const p of explicit ?? []) out.push(resolve(p));
  return [...new Set(out)];
}
export { loadAdvisories };
