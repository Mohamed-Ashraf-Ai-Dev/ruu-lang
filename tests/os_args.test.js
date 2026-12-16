// os::args: the arguments after the program name (docs/REFERENCE.md section 15), delivered on every
// path a user takes - `ruu run file.ruu -- a b` on the interpreter, and a built artifact run with
// arguments on js, llvm and wasm.
//
// The case this file was written for is the one that produced a wrong number: `ruu run file.ruu a b`
// with no `--` dropped both words without a word, so a parameterised program ran its defaults,
// printed a confident answer, and the same measurement repeated six times came back identical.
// A dropped parameter is the one mistake a program cannot show you, so it is an error now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { cases as counted, reportCases } from './helpers/cases.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-args-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8' });
const haveZig = getBackend('llvm').available().ok;

// The contract is the arguments after the program name, not C's argv: two arguments are len 2 and
// args[0] is the first one. REFERENCE.md says so, and every backend agrees.
const PROGRAM = `
fn main() {
  let a = os::args();
  print("len " + to_string(a.len()));
  var i: uint64 = 0;
  while i < a.len() {
    print("arg " + to_string(i) + " [" + a[i] + "]");
    i += 1;
  }
}
`;
const file = join(dir, 'args.ruu');
writeFileSync(file, PROGRAM);
const EXPECT = 'len 2\narg 0 [one]\narg 1 [two]\n';

test('the run path delivers the arguments after a bare --', () => {
  const r = ruu('run', '--cap=args', file, '--', 'one', 'two');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECT);
});

test('a built artifact takes its arguments when it is run', { skip: !haveZig && 'no zig' }, () => {
  for (const backend of ['js', 'llvm', 'wasm']) {
    const out = join(dir, backend);
    const b = ruu('build', '--cap=args', `--backend=${backend}`, `--out=${out}`, file);
    assert.equal(b.status, 0, `${backend}: ${b.stderr}`);
    const r = backend === 'llvm'
      ? spawnSync(join(out, 'program'), ['one', 'two'], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs'), 'one', 'two'], { encoding: 'utf8' });
    assert.equal(r.stdout, EXPECT, backend);
  }
});

test('without the capability the call is os::denied on every path', () => {
  const r = ruu('run', file, '--', 'one');
  assert.notEqual(r.status, 0, 'a trap is not a success');
  assert.match(r.stdout + r.stderr, /os::denied/);
});

// The defect itself: the words were neither arguments nor an error, they were nothing.
test('a bare word that is not the file is refused, not dropped', () => {
  const r = ruu('run', '--cap=args', file, 'one', 'two');
  assert.notEqual(r.status, 0, 'the words must not be dropped in silence');
  assert.match(r.stderr, /after a bare --/);
});

// The same shape in the commands that take a fixed number of positional words: `ruu build a.ruu
// b.ruu` built a.ruu and said nothing at all about b.ruu, which is a whole program's worth of
// silence. One helper answers for all of them (noExtra in bin/ruu.js).
test('a second file given to build or check is refused, not ignored', () => {
  const other = join(dir, 'other.ruu');
  writeFileSync(other, 'fn main() { print("other") }\n');
  const cases = [
    ['build', file, other, `--out=${join(dir, 'out')}`],
    ['check', file, other],
  ];
  for (const args of counted('os_args', cases)) {
    const r = ruu(...args);
    assert.notEqual(r.status, 0, `${args[0]} must not ignore the second file`);
    assert.match(r.stderr, /would be dropped/);
    assert.ok(r.stderr.includes(other), `${args[0]}: the message must name the word it drops`);
  }
});

test('one file given to build still builds', () => {
  const r = ruu('build', file, `--out=${join(dir, 'out2')}`);
  assert.equal(r.status, 0, r.stderr);
});

// The sweep found the same silence in two more places, and neither had a test: a third word on
// `build android` and an extra word on `site build`. Both are refused before any work is done, so
// the test needs no project on disk.
test('a third word on build android and an extra word on site build are refused', () => {
  const cases = [
    ['build', 'android', file, 'extra'],
    ['site', 'build', dir, 'extra'],
  ];
  for (const args of cases) {
    const r = ruu(...args);
    assert.notEqual(r.status, 0, `${args.join(' ')} must not ignore the last word`);
    assert.match(r.stderr, /would be dropped/, args.join(' '));
    assert.ok(r.stderr.includes('extra'), `${args.join(' ')}: the message must name the word it drops`);
  }
});

// The shape that breaks in the real world: a built artifact on every backend, given a word with a
// space, an empty string, a leading dash, a lone dash and non-ASCII. Plain words would not have
// shown a split on whitespace, a dropped empty argument or an option-looking word eaten.
test('a built artifact keeps a spaced word, an empty string, dashes and non-ASCII on js, wasm and llvm', { skip: !haveZig && 'no zig' }, () => {
  const tricky = ['one', 'two words', '', '--flag', '-', '-o', 'é'];
  const want = `len 7\narg 0 [one]\narg 1 [two words]\narg 2 []\narg 3 [--flag]\narg 4 [-]\narg 5 [-o]\narg 6 [é]\n`;
  for (const backend of ['js', 'wasm', 'llvm']) {
    const out = join(dir, `tricky-${backend}`);
    const b = ruu('build', '--cap=args', `--backend=${backend}`, `--out=${out}`, file);
    assert.equal(b.status, 0, `${backend}: ${b.stderr}`);
    const r = backend === 'llvm'
      ? spawnSync(join(out, 'program'), tricky, { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs'), ...tricky], { encoding: 'utf8' });
    assert.equal(r.stdout, want, backend);
  }
});
test.after(() => reportCases('os_args'));
