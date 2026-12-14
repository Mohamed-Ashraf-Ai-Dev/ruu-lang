import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cases, reportCases } from './helpers/cases.js';

// Everything here goes through bin/ruu.js, because the lowering and the IR pipeline are
// only in that path. A bug there is invisible to a test that calls the interpreter.
const dir = mkdtempSync(join(tmpdir(), 'ruu-cli-run-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ruu(cmd, src, extra = []) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', cmd, p, ...extra], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

test('every example runs through the CLI without an internal error', () => {
  const exDir = join(process.cwd(), 'examples');
  for (const name of cases('cli_run', readdirSync(exDir).filter((f) => f.endsWith('.ruu')).sort())) {
    const path = join(exDir, name);
    const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
    assert.doesNotMatch(r.stderr, /internal error/, `${name} ran cleanly`);
    assert.doesNotMatch(r.stderr, /at .*\.js:\d+/, `${name} printed no stack`);
  }
});

test('an unsafe block runs through the CLI', () => {
  const r = ruu('run', 'fn main() { unsafe { print("inside"); } }');
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'inside\n');
});

test('an atomic block runs through the CLI', () => {
  const r = ruu('run', 'fn main() { var a: int64 = 1; atomic { a += 1; a += 1; } print(to_string(a)); }');
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '3\n');
});

test('atomic rolls a failed block back', () => {
  const r = ruu('run', `struct S { n: int64 }
fn boom(s: &mut S) -> Result<int64> { s.n = 99; return core::err("std::bad", "no"); }
fn main() {
  var s = S { n: 1 };
  atomic { match boom(&mut s) { Result::Ok(v) => { print(to_string(v)); } Result::Err(e) => { } } }
  print(to_string(s.n));
}`);
  assert.equal(r.status, 0, r.err);
});

test('crypto::reveal inside unsafe runs from the CLI', () => {
  const r = ruu('run', `fn main() {
  let s = crypto::secret_from_bytes(crypto::utf8("hi"));
  unsafe { let raw = crypto::reveal(s); print(crypto::to_hex(raw)); }
  print(to_string(crypto::secret_len(s)));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '6869\n2\n');
});

test('crypto::reveal outside unsafe is refused with a located diagnostic', () => {
  const r = ruu('check', `fn main() {
  let s = crypto::secret_from_bytes(crypto::utf8("hi"));
  let raw = crypto::reveal(s);
  print(crypto::to_hex(raw));
}`);
  assert.equal(r.status, 1);
  assert.match(r.err, /E0310/);
  assert.match(r.err, /:3:\d+:/);
});

test('a program with no main is a plain located error, not an internal one', () => {
  const src = 'fn helper() -> int32 { return 1; }\n';

  const r = ruu('run', src);
  assert.equal(r.status, 1);
  assert.match(r.err, /\.ruu: error\[E-MAIN\]: program has no 'main' function/);
  assert.match(r.err, /a program needs fn main\(\) before it can be run or built/);
  assert.doesNotMatch(r.err, /internal error|this is a bug in ruu/);

  // A build produces something meant to run, so it refuses for the same reason, and it
  // writes no artifact: a program.mjs calling a missing main would fail on the user's
  // machine with a ReferenceError instead of here.
  const out = join(dir, 'no-main-build');
  const b = ruu('build', src, [`--out=${out}`]);
  assert.equal(b.status, 1);
  assert.match(b.err, /error\[E-MAIN\]: program has no 'main' function/);
  assert.doesNotMatch(b.err, /internal error/);
  assert.ok(!existsSync(join(out, 'program.mjs')), 'a failed build writes no artifact');

  // The same file is a perfectly good library: checking it, and running its tests, still work.
  assert.equal(ruu('check', src).status, 0);
  assert.equal(ruu('test', 'fn test_it() { assert(1 == 1); }\n').status, 0);
});

test('ruu build takes -o as the short spelling of --out, and refuses an option it does not have', () => {
  const out = join(dir, 'short-o');
  const r = ruu('build', 'fn main() { print("hi"); }', ['-o', out]);
  assert.equal(r.status, 0, r.err);
  assert.ok(existsSync(join(out, 'program.mjs')), '-o wrote the artifact where it asked');
  assert.match(r.out, /short-o/);

  // The bug this covers: a single-dash token used to fall through into the positional
  // arguments and be dropped, so `ruu build p.ruu -o out` wrote to build/ and exited 0
  // while the caller believed the output was where it asked.
  const bad = ruu('build', 'fn main() { print("hi"); }', ['-z', out]);
  assert.equal(bad.status, 2);
  assert.match(bad.err, /unknown option -z/);

  const noValue = ruu('build', 'fn main() { print("hi"); }', ['-o']);
  assert.equal(noValue.status, 2);
  assert.match(noValue.err, /-o needs the directory/);
});
test.after(() => reportCases('cli_run'));
