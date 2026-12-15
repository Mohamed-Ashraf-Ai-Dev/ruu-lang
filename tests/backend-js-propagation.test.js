import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-try-flow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let serial = 0;
function same(source, expected, status = 0) {
  const file = join(dir, `case${++serial}.ruu`);
  const out = join(dir, `build${serial}`);
  writeFileSync(file, source);
  const run = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
  // Warnings are compile-time and dev-time: the interpreter prints them on stderr, the compiled
  // artifact does not. --no-warn keeps this comparison about runtime behaviour on both sides
  // instead of about which side happens to have a front end attached. The warning is still
  // asserted where it belongs, in tests/warnings_default.test.js.
  const interp = run('bin/ruu.js', 'run', '--no-warn', file);
  const built = run('bin/ruu.js', 'build', file, `--out=${out}`);
  assert.equal(built.status, 0, built.stderr);
  const compiled = run(join(out, 'program.mjs'));
  assert.equal(interp.status, status, interp.stderr);
  assert.equal(compiled.status, interp.status, compiled.stderr);
  assert.equal(compiled.stdout, interp.stdout);
  assert.equal(compiled.stderr, interp.stderr);
  if (expected !== undefined) assert.equal(compiled.stdout, expected);
}
const helpers = `
fn opt(x: int32) -> ?int32 { if x == 3 { return none; } return x; }
fn flag(x: int32) -> ?bool { if x == 3 { return none; } return x < 5; }
fn tick(x: &mut int32) -> int32 { *x += 1; print(to_string(*x)); return *x; }
`;

test('? in while conditions is reevaluated, including after continue', () => {
  same(helpers + `
fn f() -> ?int32 { var i = 0; while opt(i)? < 5 { i += 1; if i == 1 { continue; } print(to_string(i)); } return 99; }
fn main() { print(to_string(f() ?? -1)); }`, '2\n3\n-1\n');
});

test('? in both range endpoints evaluates once, left to right', () => {
  same(helpers + `
fn f(x: int32) -> ?int32 { var n = 0; for i in (opt(tick(&mut n))?) .. (opt(x)?) { print(to_string(i)); } return n; }
fn main() { print(to_string(f(4) ?? -1)); print(to_string(f(3) ?? -1)); }`, '1\n1\n2\n3\n1\n1\n-1\n');
});

test('? in a collection header propagates and visits successful collections', () => {
  same(`
fn values(ok: bool) -> ?Vec<int32> { if !ok { return none; } return Vec::from([4, 5]); }
fn f(ok: bool) -> ?Vec<int32> { var n = 0; for x in values(ok)? { n += x; } print(to_string(n)); let empty: Vec<int32> = Vec::new(); return empty; }
fn main() { let a = f(true); let b = f(false); print(to_string(b == none)); }`, '9\ntrue\n');
});

test('? in if expressions and match arms leaves the function, not an expression wrapper', () => {
  same(helpers + `
fn branch(x: bool) -> ?int32 { let y = if x { opt(3)? } else { 8 }; print("branch survived"); return y + 1; }
fn arm(x: bool) -> ?int32 { let y = match x { true => opt(3)?, false => opt(7)? }; print("arm survived"); return y + 1; }
fn main() { print(to_string(branch(true) ?? -1)); print(to_string(branch(false) ?? -1)); print(to_string(arm(true) ?? -1)); print(to_string(arm(false) ?? -1)); }`, '-1\nbranch survived\n9\n-1\narm survived\n8\n');
});

test('propagation preserves short circuiting and argument evaluation order', () => {
  same(helpers + `
fn pair(a: int32, b: int32) -> int32 { return a + b; }
fn f() -> ?int32 { var n = 0; let y = false && opt(tick(&mut n))? < 5; let z = true || opt(3)? < 5; print(to_string(y)); print(to_string(z)); return pair(tick(&mut n), opt(3)?); }
fn main() { print(to_string(f() ?? -1)); }`, 'false\ntrue\n1\n-1\n');
});

test('Result propagation inside expressions preserves the Err and its message', () => {
  same(`
fn f(ok: bool) -> Result<int64> { let x = if ok { string::parse_int("20")? } else { string::parse_int("bad")? }; return Result::Ok(x + 1 as int64); }
fn main() { match f(true) { Ok(x) => print(to_string(x)), Err(e) => print(e.message) } match f(false) { Ok(x) => print(to_string(x)), Err(e) => print(e.code + ":" + e.message) } }`);
});

test('closures catch their own propagation without returning from their caller', () => {
  same(helpers + `
fn main() { let f = |x: bool| -> ?int32 { let y = if x { opt(3)? } else { 7 }; return y; }; print(to_string(f(true) ?? -1)); print(to_string(f(false) ?? -1)); print("caller survived"); }`, '-1\n7\ncaller survived\n');
});

test('propagation unwinds nested journals, commits writes, and restores the caller journal', () => {
  same(helpers + `
fn f(x: &mut int32) -> ?int32 { atomic { *x += 1; atomic { *x += 2; let y = if true { opt(3)? } else { 5 }; } } return 99; }
fn main() { var n = 0; atomic { print(to_string(f(&mut n) ?? -1)); n += 4; } print(to_string(n)); }`, '-1\n7\n');
});

test('a trap inside a propagated branch retains its exact position and message', () => {
  same(helpers + `
fn f() -> ?int32 { let y = if true { opt(1 / 0)? } else { 7 }; return y; }
fn main() { print(to_string(f() ?? -1)); }`, '', 1);
});

test('successful and failed propagation in nested Result branches respect contracts', () => {
  same(`
fn f(ok: bool) -> Result<int64> ensure true {
  return Result::Ok(match ok { true => string::parse_int("21")?, false => string::parse_int("bad")? });
}
fn main() { print(core::error_code(f(false))); match f(true) { Ok(v) => print(to_string(v)), Err(e) => print(e.code) } }`, 'std::bad_number\n21\n');
});

test('a ? in a match guard does not evaluate guards for earlier unmatched patterns', () => {
  same(helpers + `
fn f(x: int32) -> ?int32 { let n = match x { 0 if opt(3)? == 0 => 8, _ => 9 }; return n; }
fn main() { print(to_string(f(1) ?? -1)); print(to_string(f(0) ?? -1)); }`, '9\n-1\n');
});

test('postconditions still run after a propagated early return', () => {
  same(helpers + `
fn f() -> ?int32 ensure false { let y = if true { opt(3)? } else { 7 }; return y; }
fn main() { print(to_string(f() ?? -1)); }`, '', 1);
});

test('a loop-header trap unwinds nested atomics at the interpreter location', () => {
  same(helpers + `
fn f(x: &mut int32) -> ?int32 { atomic { *x += 1; atomic { *x += 2; while opt(1 / 0)? < 2 { *x += 1; } } } return 9; }
fn main() { var x = 0; print(to_string(f(&mut x) ?? -1)); }`, '', 1);
});

test('core::clone keeps inferred Vec types, alongside annotated bindings and function returns', () => {
  same(`
fn values() -> Vec<int32> { return Vec::from([4, 5]); }
fn main() {
  var a: Vec<int32> = Vec::new(); a.push(1);
  let inferred = core::clone(&a);
  let annotated: Vec<int32> = core::clone(&a);
  let returned = values();
  print(to_string(collections::len(core::clone(&a))));
  print(to_string(inferred.len())); print(to_string(annotated.len())); print(to_string(returned.len()));
  a.push(2); print(to_string(inferred.len())); print(to_string(annotated.len()));
  let m = collections::map_new();
  let mi = core::clone(&m);
  let ma: Map = core::clone(&m);
  print(to_string(collections::map_len(mi))); print(to_string(collections::map_len(ma)));
}`, '1\n1\n1\n2\n1\n1\n0\n0\n');
});
