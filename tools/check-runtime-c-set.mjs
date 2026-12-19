#!/usr/bin/env node
// check-runtime-c-set.mjs - compare the C functions a Ruu tree DEFINES in its freestanding
// runtime against a baseline tree, by name. No build, no toolchain, no host shim.
//
// Why this exists: a host build of a Ruu program links --link=$SHIM, and the shim is
// fb/shim_env.c. A function that exists in fb/shim_env.c but not in the freestanding runtime
// links fine on the host and fails only when cross-compiling for Android, as
// ld.lld: error: undefined symbol: ruu_gfx_boottime_ms. CI run 48344077494 died exactly that
// way on a tree whose host build was green. This check closes that hole.
//
// Usage:
//   node check-runtime-c-set.mjs <baseline-tree> [target-tree]
//   node check-runtime-c-set.mjs --allow allow.json <baseline-tree> [target-tree]
//
// Exit status: 0 when the target defines every function the baseline defines (minus the
// allowlist), 1 when it does not, 2 on bad usage.
//
// WHAT COUNTS AS DEFINED, exactly, because a looser reading gives a different number and a
// check nobody can reproduce is worse than none:
//   * only compiler/backend/llvm.js is read. fb/shim_env.c is the HOST shim and proves nothing
//     about the Android link, so it is deliberately not consulted.
//   * a line counts when it starts in column 0 with one of the return types below, then a space,
//     then ruu_<name>, then '(' ... and the same line also contains ') {' - a definition, not a
//     declaration and not a call. Multi-line bodies still start that way on their first line.
//   * names are deduplicated. This is a SET comparison; counts of references, comments and
//     prototypes in the same file are much larger (a plain `grep -o ruu_[a-z_]*` gives ~770 on
//     this tree, because it also matches every call site inside the emitted C).
//
// An intentional one-sided function belongs in the allowlist file, never in a silent skip:
//   { "only_in_baseline": ["ruu_example_removed_on_purpose"] }

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RET = ['int64_t', 'uint64_t', 'int32_t', 'uint32_t', 'uint8_t', 'int8_t', 'double', 'float',
             'void', 'const char*', 'char*', 'long', 'int', 'size_t', 'bool'];
const esc = RET.map(r => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const DEF = new RegExp(`^(?:${esc}) (ruu_[A-Za-z0-9_]+)\\(.*\\)\\s*\\{`, '');

export function definedFunctions(tree) {
  const src = readFileSync(join(tree, 'compiler', 'backend', 'llvm.js'), 'utf8');
  const out = new Set();
  for (const line of src.split('\n')) {
    const m = DEF.exec(line);
    if (m) out.add(m[1]);
  }
  return out;
}

function usage(msg) {
  if (msg) console.error(msg);
  console.error('usage: check-runtime-c-set.mjs [--allow allow.json] <baseline-tree> [target-tree]');
  process.exit(2);
}

const argv = process.argv.slice(2);
let allowPath = null;
if (argv[0] === '--allow') { allowPath = argv[1]; argv.splice(0, 2); }
if (argv.length < 1 || argv.length > 2) usage();
const baselineTree = argv[0];
const targetTree = argv[1] ?? process.cwd();

const allow = allowPath ? JSON.parse(readFileSync(allowPath, 'utf8')).only_in_baseline ?? [] : [];
const base = definedFunctions(baselineTree);
const target = definedFunctions(targetTree);

const missing = [...base].filter(n => !target.has(n) && !allow.includes(n)).sort();
const extra = [...target].filter(n => !base.has(n)).sort();

console.log(`baseline ${baselineTree}: ${base.size} C functions defined in compiler/backend/llvm.js`);
console.log(`target   ${targetTree}: ${target.size} C functions defined`);
if (allow.length) console.log(`allowlist: ${allow.length} name(s) may be absent by design`);

if (missing.length === 0 && extra.length === 0) {
  console.log('SETS IDENTICAL - every function the baseline defines, the target defines too.');
  process.exit(0);
}
if (missing.length) {
  console.log(`\nMISSING from the target (${missing.length}) - these link on the host through fb/shim_env.c and fail on Android:`);
  for (const n of missing) console.log(`  ${n}`);
}
if (extra.length) {
  console.log(`\nonly in the target (${extra.length}), harmless but say why in the PR if it stays:`);
  for (const n of extra) console.log(`  ${n}`);
}
process.exit(missing.length ? 1 : 0);
