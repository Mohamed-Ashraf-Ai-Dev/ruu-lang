#!/usr/bin/env node
// Which tests touch this file? Ask the tree, not your memory of it.
//
//   node tools/tests-for.mjs engine/gpu/gfx.llvm.ruu
//   node tools/tests-for.mjs apps/naql/ui.ruu --quiet      just the file names, one per line
//
// WHY THIS EXISTS. Twice in one night a change was measured against a set of tests chosen by
// judgment - "the ones that touch the path" - and both times the set was wrong in a way a command
// would not have been: a row-at-a-time change to gfx left tests/gfx_copies.test.js red, because that
// file grades the copies against each other rather than the behaviour of any one of them, and
// nothing about its name says so. A person at 03:00 picks by name; the tree does not.
//
// HOW IT MATCHES, deliberately dumb so it over-reports rather than under-reports: a test counts when
// it names the target's path, its basename without the backend suffix (gfx.llvm.ruu -> gfx), or the
// directory it lives in (engine/gpu). Over-reporting costs seconds of a run; under-reporting costs a
// red gate after the patch has been sent, which is what this is for.
//
// WHAT IT CANNOT SEE: a test that reaches a file only through a built artifact with no string naming
// it. That is why each hit prints how it matched, so a reader can judge the list rather than trust it.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = join(ROOT, 'tests');
const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('usage: node tools/tests-for.mjs <path/inside/the/tree> [--quiet]');
  process.exit(2);
}
const abs = join(ROOT, target);
if (!existsSync(abs)) {
  console.error(`tests-for: no such file in the tree: ${target}`);
  process.exit(2);
}

const rel = relative(ROOT, abs).split('\\').join('/');
const base = basename(rel);
const stem = base.replace(/\.(llvm|js|wasm|canvas|interpreted)\.(ruu|js)$/, '').replace(/\.(ruu|js|mjs|c)$/, '');
const dir = dirname(rel);
const keys = [];
if (rel.length > 3) keys.push([rel, `path ${rel}`]);
if (stem.length > 2) keys.push([stem, `module ${stem}`]);
if (dir.length > 2 && dir !== '.') keys.push([dir, `dir ${dir}`]);

const tests = readdirSync(TEST_DIR).filter((f) => f.endsWith('.test.js')).sort();
const hits = [];
for (const file of tests) {
  const text = readFileSync(join(TEST_DIR, file), 'utf8');
  const why = [];
  for (const [key, label] of keys) {
    const hit = label.startsWith('module')
      ? new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)
      : text.includes(key);
    if (hit) why.push(label);
  }
  if (why.length) hits.push({ file, why });
}

if (quiet) {
  for (const h of hits) console.log(h.file);
} else {
  console.log(`${target}: ${hits.length} of ${tests.length} test files name it`);
  for (const h of hits) console.log(`  tests/${h.file}   (${h.why.join(', ')})`);
  if (!hits.length) console.log('  none - which means the change is untested by name, not that it is safe');
}
