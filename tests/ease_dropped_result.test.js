// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// E0235: a call that returns Result<()> and whose value is thrown away. Failures in Ruu are
// values and nothing throws, so a dropped Result is the one way a program fails and says
// nothing at all: `fs::write_text(path, text);` on its own line carries on as if the write
// had worked. The warning is on without --warn because a beginner never turns that on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ease-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const dropped = (src) => checkSource(src).diagnostics.filter((d) => d.code === 'E0235');
const codes = (src) => checkSource(src).diagnostics.map((d) => d.code);

test('a dropped Result<()> is reported without --warn', () => {
  const d = dropped('fn main() { fs::write_text("out.txt", "x"); }');
  assert.equal(d.length, 1);
  assert.equal(d[0].severity, 'warning');
  // It names the fix, the way E0501 does for '?' outside a Result function.
  assert.match(d[0].message, /'let _ ='/);
  assert.match(d[0].message, /'\?'/);
});

test('a dropped Result<()> is not an error: the program still compiles and runs', () => {
  const r = checkSource('fn main() { fs::write_text("out.txt", "x"); }');
  assert.ok(r.ok, 'the check passes');
});

test('the warning points at the callee, not at the open parenthesis', () => {
  const d = dropped('fn main() {\n  fs::write_text("out.txt", "x");\n}');
  assert.equal(d[0].line, 2);
  assert.equal(d[0].col, 3);
});

test('a deliberate discard with let _ = is silent', () => {
  assert.deepEqual(dropped('fn main() { let _ = fs::write_text("out.txt", "x"); }'), []);
});

test('a Result that is matched, propagated or discarded on purpose is silent', () => {
  // A binding nobody reads is NOT silent: see the binding test below. This one used to assert
  // that it was, which was the hole.
  assert.deepEqual(dropped('fn main() { let _ = fs::write_text("out.txt", "x"); }'), []);
  assert.deepEqual(dropped('fn main() { match fs::write_text("o.txt", "x") { Result::Ok(_) => { } Result::Err(e) => { print(e.code); } } }'), []);
  assert.deepEqual(dropped('fn go() -> Result<()> { fs::write_text("out.txt", "x")?; return Result::Ok(()); }\nfn main() { }'), []);
});

test('an assertion is not a silent failure: its Result is the trap', () => {
  // `testing::check(c, "m");` is the language's own assertion idiom and returns Result<()>.
  // Warning on it fired 65 times in the two stdruu modules that use it, which is the noise
  // that teaches people to stop reading the warning.
  assert.deepEqual(dropped('fn main() { testing::check(1 == 1, "one"); }'), []);
  assert.deepEqual(dropped('fn main() { testing::fail("boom"); }'), []);
  assert.deepEqual(dropped('fn main() { let r = testing::check(1 == 1, "one"); }'), []);
});

test('a dropped Result with a payload is left alone', () => {
  // Reading a document and throwing the document away is a different mistake (E0228 with
  // --warn covers the binding), and the graphics and web libraries return Result<bool> or
  // Result<js::Value> on every call: warning there would drown the one that matters.
  assert.deepEqual(dropped('fn main() { json::parse("1"); }'), []);
  assert.deepEqual(dropped('fn main() { string::parse_int("12"); }'), []);
});

test('a binding that holds Result<()> and is never read is the same silent failure', () => {
  const d = dropped('fn main() { let r = fs::write_text("out.txt", "x"); }');
  assert.equal(d.length, 1);
  assert.match(d[0].message, /'r' holds Result<\(\)> and is never read/);
  assert.match(d[0].message, /'let _ ='/);
});

test('a bound Result that is matched, read or discarded on purpose is silent', () => {
  assert.deepEqual(dropped('fn main() { let r = fs::write_text("o.txt", "x"); match r { Result::Ok(_) => { } Result::Err(e) => { print(e.code); } } }'), []);
  assert.deepEqual(dropped('fn main() { let r = fs::write_text("o.txt", "x"); if core::is_err(&r) { print("no"); } }'), []);
  assert.deepEqual(dropped('fn main() { let _ = fs::write_text("o.txt", "x"); }'), []);
});

test('the binding warning does not also report the unused binding, and keeps the payload rule', () => {
  const both = checkSource('fn main() { let r = fs::write_text("o.txt", "x"); }', { warnings: true }).diagnostics;
  assert.equal(both.filter((d) => d.code === 'E0228').length, 0, 'one message about one line');
  assert.equal(both.filter((d) => d.code === 'E0235').length, 1);
  assert.deepEqual(dropped('fn main() { let d = json::parse("1"); }'), [], 'a Result with a payload is left alone');
});

test('ruu run prints the binding warning above the output and still runs the program', () => {
  const file = join(dir, 'drop_binding.ruu');
  writeFileSync(file, 'fn main() {\n  let r = fs::write_text("nodir/x.txt", "hi");\n  print("carried on");\n}\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning\[E0235\]/);
  assert.match(r.stdout, /carried on/);
});

test('ruu run prints the warning above the output and still runs the program', () => {
  const file = join(dir, 'drop.ruu');
  writeFileSync(file, 'fn main() {\n  fs::write_text("nodir/x.txt", "hi");\n  print("carried on");\n}\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning\[E0235\]/);
  assert.match(r.stdout, /carried on/);
});

test('ruu run is silent when the failure was discarded on purpose', () => {
  const file = join(dir, 'discard.ruu');
  writeFileSync(file, 'fn main() {\n  let _ = fs::write_text("nodir/x.txt", "hi");\n  print("carried on");\n}\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /E0235/);
});

test('the warning reaches a program built to JavaScript', () => {
  const file = join(dir, 'build_me.ruu');
  writeFileSync(file, 'fn main() {\n  fs::write_text("nodir/x.txt", "hi");\n}\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', file, `--out=${join(dir, 'b')}`], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning\[E0235\]/);
});

test('a body that does not compile reports its errors and not this warning', () => {
  const all = codes('fn main() { let n: int32 = "no"; fs::write_text("o.txt", "x"); }');
  assert.ok(all.includes('E0200'), 'the type error is reported');
  assert.ok(!all.includes('E0235'), 'and the warning waits for a clean body');
});
