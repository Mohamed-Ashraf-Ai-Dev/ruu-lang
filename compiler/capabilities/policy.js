// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Capability policy: which package may use which part of std.
//
// ENFORCED (static, before anything runs or builds):
//   every source file the program loads is scanned for natives (compiler/audit/native-use.js).
//   A native is only reachable by writing its name, so a package that does not name fs::write_text
//   cannot call it, on any backend. `extern` is a capability of its own ("ffi") because foreign
//   code is not subject to the scan. A package that names a native it was not granted is an error
//   (E-C001) and nothing is run, tested or built.
// NOT ENFORCED: nothing checks capabilities while the program runs. The only runtime limit is the
//   existing fs:: directory confinement (--fs-root / --fs-open). print() and the other prelude
//   functions are not capabilities. There is no std network API yet: net.connect is reserved, and
//   any use of the reserved names (net::, http::, tcp::, udp::, dns::) is already refused.
//
// Capabilities: fs.read fs.write io.stdin io.stdout os.env os.exit os.args time.clock random
//   process.spawn net.connect ffi (the list is CAPABILITY_OF in compiler/audit/native-use.js,
//   docs/CAPABILITIES.md has the same set). A grant may be `fs.*` or `*`.
//
// Grants come from two places:
//   ruu.caps.json in the project root (or the entry file's directory for a loose program):
//     { "root": ["fs.read", "io.stdout"], "packages": { "util": ["random"] } }
//   When the file exists, a package it does not list gets nothing. Without the file nobody is
//   restricted: this is opt-in, so existing programs keep working.
//   --allow=<cap,cap>  a ceiling for the whole process: nothing outside it is granted to anyone,
//   whatever the file says. --allow= (empty) means no capabilities at all.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';
import { CAPABILITY_OF, RESERVED_NAMESPACES, usedNatives } from '../audit/native-use.js';
import { didYouMeanExport } from '../modules/loader.js';

export const CAPABILITIES = [...new Set([...Object.values(CAPABILITY_OF), ...Object.values(RESERVED_NAMESPACES), 'ffi'])].sort();
export const POLICY_FILE = 'ruu.caps.json';

export class PolicyError extends Error {}

function checkList(list, where) {
  if (!Array.isArray(list) || list.some((c) => typeof c !== 'string')) throw new PolicyError(`${where}: expected a list of capability names`);
  for (const c of list) {
    const ok = c === '*' || CAPABILITIES.includes(c) || (c.endsWith('.*') && CAPABILITIES.some((k) => k.startsWith(c.slice(0, -1))));
    if (!ok) throw new PolicyError(`${where}: unknown capability '${c}'${didYouMeanExport(c, CAPABILITIES)} (known: ${CAPABILITIES.join(', ')}, area wildcards like fs.*, and *)`);
  }
  return list;
}

export function parseAllow(value) {
  return value === '' ? [] : checkList(value.split(',').map((s) => s.trim()), '--allow');
}

export function loadPolicy(dir, { allow = null } = {}) {
  const path = join(dir, POLICY_FILE);
  let file = null;
  if (existsSync(path)) {
    let raw;
    try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new PolicyError(`${path}: not valid JSON: ${e.message}`); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new PolicyError(`${path}: must be a JSON object`);
    const extra = Object.keys(raw).filter((k) => k !== 'root' && k !== 'packages');
    if (extra.length) throw new PolicyError(`${path}: unknown field(s) ${extra.join(', ')}`);
    file = { root: checkList(raw.root ?? [], `${path}: "root"`), packages: {} };
    for (const [n, l] of Object.entries(raw.packages ?? {})) file.packages[n] = checkList(l, `${path}: packages.${n}`);
  }
  return { dir, path: file ? path : null, file, allow };
}

const covers = (grant, cap) => grant.some((g) => g === '*' || g === cap || (g.endsWith('.*') && cap.startsWith(g.slice(0, -1))));

export function granted(policy, pkg, cap) {
  if (policy.allow && !covers(policy.allow, cap)) return false;
  if (!policy.file) return true;
  const list = pkg === null ? policy.file.root : (policy.file.packages[pkg] ?? []);
  return covers(list, cap);
}

// modules: the loader's modules map (each has .file). root: the project (or entry) directory.
// -> [{ pkg, file, line, col, native, cap }]
export function checkCapabilities(modules, root, policy) {
  const out = [];
  const depsDir = join(resolve(root), 'deps') + sep;
  const seen = new Set();
  for (const m of modules.values()) {
    if (!m.file || seen.has(m.file)) continue;
    seen.add(m.file);
    const abs = resolve(m.file);
    const pkg = abs.startsWith(depsDir) ? relative(depsDir, abs).split(sep)[0] : null;
    let src;
    try { src = readFileSync(abs, 'utf8'); } catch { continue; }
    const u = usedNatives(src);
    for (const [native, pos] of u.natives) {
      const cap = native === 'extern' ? 'ffi' : (CAPABILITY_OF[native] ?? RESERVED_NAMESPACES[native.split('::')[0]]);
      if (!granted(policy, pkg, cap)) out.push({ pkg: pkg ?? '(root program)', file: abs, line: pos.line, col: pos.col, native, cap });
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}
