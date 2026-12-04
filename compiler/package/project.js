// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The project: what `ruu add` writes, and what `ruu run`/`build`/`check`/`test` read
// before compiling.
//
// A project is a directory with a ruu.json. Without one nothing here runs, and the compiler
// behaves exactly as it did before: a program is one file tree.

import { existsSync, rmSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, isAbsolute, sep } from 'node:path';
import { PackageError } from './errors.js';
import { MANIFEST, DEPS, readManifest, writeManifest } from './manifest.js';
import { readLock, writeLock, makeLock, integrityOf } from './lock.js';
import { resolveGraph } from './resolve.js';
import { fetchSource, readTree, writeTree } from './sources.js';

export function findProjectRoot(startDir) {
  let dir = resolve(startDir);
  for (;;) {
    const parent = dirname(dir);
    // A vendored package has its own manifest, but it is not the project: running one of
    // its files directly should still resolve through the project that vendored it.
    const vendored = parent !== dir && basename(parent) === DEPS;
    if (!vendored && existsSync(join(dir, MANIFEST))) return dir;
    if (parent === dir) return null;
    dir = parent;
  }
}

function rootVersions(nodes, manifest) {
  const out = {};
  for (const name of Object.keys(manifest.dependencies)) out[name] = nodes.get(name)?.version ?? null;
  return out;
}

// deps/ is generated output: it is rewritten from the resolved set so a package that was
// removed from the manifest cannot linger and keep being importable.
function vendorAll(nodes, projectDir) {
  const depsDir = join(projectDir, DEPS);
  rmSync(depsDir, { recursive: true, force: true });
  for (const name of [...nodes.keys()].sort()) {
    writeTree(join(depsDir, name), nodes.get(name).files);
  }
}

// The project's own module roots: ruu.json may list directories, relative to the project
// root, that a bare module name resolves in as well as the entry's own directory. That is
// how several apps share one library directory without each carrying a copy of it.
function moduleRootsFrom(projectDir, manifest) {
  return (manifest?.modules ?? []).map((m) => join(projectDir, m));
}

function rootsFrom(projectDir, lock) {
  return Object.keys(lock.packages).sort().map((name) => ({
    dir: join(projectDir, DEPS, name),
    prefix: name,
    entry: lock.packages[name].entry,
  }));
}

// `ruu add <source>`: fetch it, resolve the whole graph with it included, vendor, and only
// then write the manifest and the lock. A failed resolve leaves every file untouched.
export async function addDependency(projectDir, arg, opts = {}) {
  const manifest = readManifest(projectDir);
  const parsed = parseSource(arg, opts);
  const cache = new Map();
  const fetch = async (spec, ctx) => {
    const key = JSON.stringify([spec, ctx.name ?? null]);
    if (!cache.has(key)) cache.set(key, await fetchSource(spec, ctx));
    return cache.get(key);
  };

  const got = await fetch(parsed.spec, { name: parsed.name ?? '?', projectDir });
  const name = parsed.name ?? got.manifest.name;
  const next = { ...manifest, dependencies: { ...manifest.dependencies, [name]: parsed.spec } };
  const nodes = await resolveGraph(projectDir, next, { fetch });

  vendorAll(nodes, projectDir);
  writeManifest(projectDir, next);
  writeLock(projectDir, makeLock(nodes, rootVersions(nodes, next)));
  return { name, version: nodes.get(name).version, packages: nodes.size, source: parsed.spec };
}

// Source syntax, so `ruu add` can take all three kinds without a second command:
//   ../util              a local path (also ./x, /abs/path, and "x" as shorthand in ruu.json)
//   git+<url>[#<rev>]    a git repository; without a rev, the commit that was cloned
//   <name>@<version>     a registry package, with --registry=<url>
export function parseSource(arg, opts = {}) {
  if (typeof arg !== 'string' || !arg) throw new PackageError('E-PKG-0006', 'ruu add needs a source');
  if (arg.startsWith('git+')) {
    const rest = arg.slice(4);
    const hash = rest.lastIndexOf('#');
    const url = hash > 0 ? rest.slice(0, hash) : rest;
    const rev = opts.rev ?? (hash > 0 ? rest.slice(hash + 1) : null);
    if (!url) throw new PackageError('E-PKG-0006', `git source ${arg} has no URL`);
    if (!rev) {
      throw new PackageError('E-PKG-0006', `git source ${arg} needs an exact revision`, [
        'write it as git+<url>#<commit-or-tag>, or pass --rev=<commit-or-tag>',
      ]);
    }
    return { spec: { kind: 'git', git: url, rev }, name: opts.name ?? null };
  }
  const at = arg.lastIndexOf('@');
  if (at > 0 && !arg.startsWith('.') && !arg.startsWith('/') && opts.registry) {
    const name = arg.slice(0, at);
    const version = arg.slice(at + 1);
    return { spec: { kind: 'registry', registry: opts.registry, version }, name };
  }
  if (at > 0 && !arg.startsWith('.') && !arg.startsWith('/') && !existsSync(resolve(arg))) {
    throw new PackageError('E-PKG-0006', `cannot tell what ${arg} is`, [
      'a registry package needs --registry=<url>: ruu add util@1.0.0 --registry=https://packages.example',
      'a local path looks like ../util or ./pkgs/util',
    ]);
  }
  return { spec: { kind: 'path', path: arg }, name: opts.name ?? null };
}

// Runs before compiling. Returns the roots the loader resolves package imports through,
// plus the check that keeps a package from importing what it never declared.
export async function prepareEntry(entryFile) {
  const projectDir = findProjectRoot(dirname(resolve(entryFile)));
  if (!projectDir) return null;
  const manifest = readManifest(projectDir);
  let lock = readLock(projectDir);
  const notes = [];

  if (!lock) {
    const nodes = await resolveGraph(projectDir, manifest);
    vendorAll(nodes, projectDir);
    lock = makeLock(nodes, rootVersions(nodes, manifest));
    writeLock(projectDir, lock);
    notes.push(`resolved ${nodes.size} package(s) and wrote ${join(projectDir, 'ruu.lock')}`);
    return { projectDir, manifest, lock, roots: rootsFrom(projectDir, lock), moduleRoots: moduleRootsFrom(projectDir, manifest), notes };
  }

  checkManifestMatchesLock(projectDir, manifest, lock);
  await ensureVendored(projectDir, lock, notes);
  return { projectDir, manifest, lock, roots: rootsFrom(projectDir, lock), moduleRoots: moduleRootsFrom(projectDir, manifest), notes };
}

function checkManifestMatchesLock(projectDir, manifest, lock) {
  const locked = lock.root ?? {};
  const declared = Object.keys(manifest.dependencies);
  const lockedNames = Object.keys(locked);
  const missing = declared.filter((n) => !lockedNames.includes(n));
  const extra = lockedNames.filter((n) => !declared.includes(n));
  if (missing.length || extra.length) {
    throw new PackageError('E-PKG-0007', 'ruu.json and ruu.lock disagree', [
      ...(missing.length ? [`in ruu.json but not in ruu.lock: ${missing.join(', ')}`] : []),
      ...(extra.length ? [`in ruu.lock but not in ruu.json: ${extra.join(', ')}`] : []),
      'run ruu add <source> to update both',
    ]);
  }
  for (const name of Object.keys(locked)) {
    const spec = manifest.dependencies[name];
    const src = lock.packages[name]?.source;
    if (spec && src && !sameSource(spec, src)) {
      throw new PackageError('E-PKG-0007', `ruu.json changed the source of '${name}' since ruu.lock was written`, [
        `ruu.json: ${describeSpec(spec)}`,
        `ruu.lock: ${describeLocked(src)}`,
        'run ruu add <source> to update both',
      ]);
    }
  }
  for (const [name, version] of Object.entries(locked)) {
    const spec = manifest.dependencies[name];
    if (spec?.version && spec.version !== version) {
      throw new PackageError('E-PKG-0007', `ruu.json requires ${name}@${spec.version} but ruu.lock holds ${name}@${version}`, [
        'run ruu add <source> to update both',
      ]);
    }
  }
}

// deps/ must exist and hold exactly what the lock recorded. A missing package is restored
// from the source the lock names; a changed one is an error, because the lock is what makes
// the build reproducible.
async function ensureVendored(projectDir, lock, notes) {
  for (const name of Object.keys(lock.packages).sort()) {
    const pkg = lock.packages[name];
    const dir = join(projectDir, DEPS, name);
    let files;
    if (!existsSync(dir)) {
      const got = await fetchSource(pkg.source, { name, projectDir, locked: { integrity: pkg.integrity, commit: pkg.source.commit ?? null } });
      files = got.files;
      writeTree(dir, files);
      notes.push(`restored ${name}@${pkg.version} into deps/${name} from ${describeLocked(pkg.source)}`);
    } else {
      files = readTree(dir);
    }
    const actual = integrityOf(files);
    if (actual !== pkg.integrity) {
      throw new PackageError('E-PKG-0012', `deps/${name} does not match ruu.lock`, [
        `ruu.lock records ${pkg.integrity}`,
        `deps/${name} holds  ${actual}`,
        `restore the package, or run ruu add <source> for '${name}' to accept the change`,
      ]);
    }
  }
}

function describeLocked(source) {
  if (source.kind === 'path') return `path ${source.path}`;
  if (source.kind === 'git') return `git ${source.git}#${source.rev}`;
  return `registry ${source.registry} ${source.version}`;
}

// Called by the loader once an import has been resolved. An import that lands inside
// deps/<pkg> is a package import, and the package doing it has to have declared <pkg>.
export function importChecker(manifest, lock, depsDir) {
  const packageOf = (file) => {
    const rel = relative(depsDir, file);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    const head = rel.split(sep)[0];
    return lock.packages[head] ? head : null;
  };
  return (parts, fromFile, targetFile) => {
    const target = packageOf(targetFile);
    if (!target) return null;
    const owner = packageOf(fromFile);
    if (owner === target) return null;
    if (owner === null) {
      return manifest.dependencies[target]
        ? null
        : `the project imports package '${target}' but does not list it in ruu.json`;
    }
    const declared = lock.packages[owner]?.dependencies ?? {};
    return declared[target]
      ? null
      : `package '${owner}' imports '${target}' but does not list it in its own ruu.json dependencies`;
  };
}

function describeSpec(spec) {
  return describeLocked(spec);
}

function sameSource(spec, src) {
  if (spec.kind !== src.kind) return false;
  if (spec.kind === 'path') return spec.path === src.path;
  if (spec.kind === 'git') return spec.git === src.git && spec.rev === src.rev;
  return spec.registry === src.registry && spec.version === src.version;
}

function lockedMap(lock) {
  const out = {};
  for (const [name, pkg] of Object.entries(lock?.packages ?? {})) out[name] = { integrity: pkg.integrity, commit: pkg.source.commit ?? null };
  return out;
}

// `ruu remove <name>`: drop a direct dependency, re-resolve what is left, and rewrite
// deps/, ruu.json and ruu.lock together. Packages only the removed one needed disappear.
export async function removeDependency(projectDir, name) {
  const manifest = readManifest(projectDir);
  if (!manifest.dependencies[name]) {
    throw new PackageError('E-PKG-0017', `'${name}' is not a direct dependency in ruu.json`, [
      `direct dependencies: ${Object.keys(manifest.dependencies).sort().join(', ') || '(none)'}`,
      'a package that is only needed by another package leaves when that package is removed',
    ]);
  }
  const { [name]: _gone, ...rest } = manifest.dependencies;
  const next = { ...manifest, dependencies: rest };
  const nodes = await resolveGraph(projectDir, next, { locked: lockedMap(readLock(projectDir)) });
  vendorAll(nodes, projectDir);
  writeManifest(projectDir, next);
  writeLock(projectDir, makeLock(nodes, rootVersions(nodes, next)));
  return { name, packages: nodes.size };
}

// `ruu lock`: resolve everything from ruu.json again and rewrite the lock. Unlike a build
// this ignores the old lock's pins, so a tag that moved is picked up (and shown). Nothing is
// written if resolution fails. Returns what changed against the previous lock.
export async function relock(projectDir) {
  const manifest = readManifest(projectDir);
  const before = readLock(projectDir);
  const nodes = await resolveGraph(projectDir, manifest);
  vendorAll(nodes, projectDir);
  const lock = makeLock(nodes, rootVersions(nodes, manifest));
  writeLock(projectDir, lock);
  const changes = [];
  for (const n of Object.keys(lock.packages)) {
    const a = before?.packages?.[n];
    const b = lock.packages[n];
    if (!a) changes.push(`+ ${n}@${b.version}`);
    else if (a.integrity !== b.integrity) changes.push(`~ ${n} ${a.version} -> ${b.version} (content changed)`);
  }
  for (const n of Object.keys(before?.packages ?? {})) if (!lock.packages[n]) changes.push(`- ${n}@${before.packages[n].version}`);
  return { packages: nodes.size, changes };
}

// `ruu verify`: no network, no writes. Compares deps/ with ruu.lock and ruu.json.
export function verifyProject(projectDir) {
  const problems = [];
  const manifest = readManifest(projectDir);
  const lock = readLock(projectDir);
  if (!lock) return { packages: 0, problems: ['no ruu.lock; run ruu lock'] };
  try { checkManifestMatchesLock(projectDir, manifest, lock); } catch (e) { problems.push(`${e.code}: ${e.message}`); }
  for (const name of Object.keys(lock.packages).sort()) {
    const dir = join(projectDir, DEPS, name);
    if (!existsSync(dir)) { problems.push(`deps/${name} is missing`); continue; }
    const actual = integrityOf(readTree(dir));
    if (actual !== lock.packages[name].integrity) problems.push(`deps/${name} does not match ruu.lock`);
  }
  return { packages: Object.keys(lock.packages).length, problems };
}

// `ruu tree`: the locked graph as text.
export function renderTree(projectDir) {
  const manifest = readManifest(projectDir);
  const lock = readLock(projectDir);
  if (!lock) throw new PackageError('E-PKG-0011', 'no ruu.lock; run ruu lock or build once');
  const lines = [`${manifest.name}@${manifest.version}`];
  const walk = (name, prefix, seen) => {
    const pkg = lock.packages[name];
    const deps = Object.keys(pkg?.dependencies ?? {}).sort();
    deps.forEach((d, i) => {
      const last = i === deps.length - 1;
      const dup = seen.includes(d);
      lines.push(`${prefix}${last ? '`-- ' : '|-- '}${d}@${lock.packages[d]?.version ?? '?'}${dup ? ' (cycle)' : ''}`);
      if (!dup) walk(d, prefix + (last ? '    ' : '|   '), [...seen, d]);
    });
  };
  const top = Object.keys(manifest.dependencies).sort();
  top.forEach((d, i) => {
    const last = i === top.length - 1;
    lines.push(`${last ? '`-- ' : '|-- '}${d}@${lock.packages[d]?.version ?? '?'}`);
    walk(d, last ? '    ' : '|   ', [d]);
  });
  return lines.join('\n');
}
