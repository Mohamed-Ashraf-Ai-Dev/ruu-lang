#!/usr/bin/env node
// Fails a suite that builds for llvm or wasm without asking the toolchain helper first.
//
// Fifty of the sixty-four suites that go red without zig named the missing compiler BY ACCIDENT:
// the build's stderr happened to land inside an assertion message. That is a precondition nobody
// checks, and it stops being named the moment a file stops echoing stderr. This guard makes the
// check explicit, and it holds the current population as a recorded list so it protects the next
// suite today instead of after a two-hundred-file edit.
//
// THE LIST IS CHECKED IN BOTH DIRECTIONS, because a list of exemptions that only ever grows is a
// lie the table keeps telling: a suite that spawns an llvm or wasm build without the helper fails
// unless it is listed, and a listed suite that has since imported the helper (or stopped building
// for a native backend) fails until its line is removed.
//
//   node tools/toolchain-guard.mjs            check
//   node tools/toolchain-guard.mjs --write    rewrite the list from the tree, then check
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Overridable so the guard's own test can hand it a doctored list and pin both directions: a suite
// missing from the list, and a line on the list that no longer describes one.
const ALLOW = process.env.RUU_TOOLCHAIN_ALLOW
  ? resolve(process.env.RUU_TOOLCHAIN_ALLOW)
  : join(ROOT, 'tests', 'toolchain-guard-allow.txt');
const HELPER = 'helpers/toolchain.js';

const files = readdirSync(join(ROOT, 'tests'))
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => join('tests', f));

const NEEDS = /--backend=(llvm|wasm)\b/;
const FOURWAY = /from '\.\/_fourway\.js'/;
const HAS = new RegExp(`from '\\./${HELPER.replace(/\./g, '\\.')}'`);

// A suite needs a compiler if it passes --backend=llvm/wasm itself or builds through _fourway,
// which does it for four backends at once. It is covered if it imports the helper, or if it goes
// through _fourway, which asks the helper on everyone's behalf.
const needs = (src) => NEEDS.test(src) || FOURWAY.test(src);
const covered = (src) => HAS.test(src) || FOURWAY.test(src);

const current = files.filter((f) => {
  const src = readFileSync(join(ROOT, f), 'utf8');
  return needs(src) && !covered(src);
});

if (process.argv.includes('--write')) {
  writeFileSync(ALLOW, [
    '# Suites that build for llvm or wasm without tests/helpers/toolchain.js.',
    '#',
    '# Written by `node tools/toolchain-guard.mjs --write` and checked in both directions: a suite',
    '# that spawns a native build without the helper fails unless it is here, and a line here that no',
    '# longer describes such a suite fails until it is removed. Shrink it by importing the helper;',
    '# never grow it by hand.',
    ...current,
    '',
  ].join('\n'));
}

const listed = new Set(
  readFileSync(ALLOW, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')),
);

const unlisted = current.filter((f) => !listed.has(f));
const stale = [...listed].filter((f) => !current.includes(f)).sort();

const needing = files.filter((f) => needs(readFileSync(join(ROOT, f), 'utf8'))).length;
console.log(`toolchain guard: ${files.length} suites, ${needing} build for llvm or wasm, `
  + `${needing - current.length} of those through the helper, ${current.length} without it, `
  + `${listed.size} on the list`);

let bad = 0;
if (unlisted.length) {
  bad = 1;
  console.error('these build for llvm or wasm without tests/helpers/toolchain.js and are not on the list:');
  for (const f of unlisted) console.error(`  ${f}`);
  console.error('import skipWithoutZig/requireZig from the helper, or add the line deliberately.');
}
if (stale.length) {
  bad = 1;
  console.error('these are on the list and no longer describe a suite that needs it - remove them:');
  for (const f of stale) console.error(`  ${f}`);
}
if (!bad) console.log('toolchain guard: the list and the tree agree');
process.exit(bad);
