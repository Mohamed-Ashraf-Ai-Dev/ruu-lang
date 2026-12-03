import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Trunk 1021: one-arm match codegen, --fs-root / --fs-open on build, `?.` method calls,
// collections::map and collections::filter, and closures over a constant-bound let.
const dir = mkdtempSync(join(tmpdir(), 'ruu-d1021-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const node = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });

let n = 0;
function both(src, expectOut) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = node([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = node([RUU, 'build', p, `--out=${out}`]);
  assert.equal(b.status, 0, `js builds: ${b.stderr}`);
  const js = node([join(out, 'program.mjs')]);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.stdout, interp.stdout, 'js matches the interpreter');
  if (expectOut !== undefined) assert.equal(interp.stdout, expectOut);
  return { interp, js };
}

// ---- 1. one-arm match ----
test('a one-arm wildcard match compiles to valid js', () => {
  both('fn main() { match 3 { _ => { print("x"); } } }', 'x\n');
});
test('a one-arm binding match, as statement and as a returning body', () => {
  both('fn f(n: int32) -> int32 { match n { v => { return v + 1; } } }\nfn main() { print(to_string(f(4))); }', '5\n');
});
test('a one-arm variant match still compiles with a fall-through trap guard', () => {
  both('enum E { A }\nfn main() { match E::A { E::A => { print("a"); } } }', 'a\n');
});
test('a wildcard after other arms is still an else branch', () => {
  both('fn main() { match 2 { 1 => { print("one"); } _ => { print("other"); } } }', 'other\n');
});

// ---- 2. build honours --fs-root / --fs-open ----
const fsSrc = `fn main() {
  match fs::read_text("data.txt") {
    Result::Ok(t) => { print(t); }
    Result::Err(e) => { print("err"); }
  }
}`;
function fsCase() {
  const d = mkdtempSync(join(dir, 'fs-'));
  mkdirSync(join(d, 'data'));
  writeFileSync(join(d, 'data', 'data.txt'), 'inside-root');
  writeFileSync(join(d, 'fr.ruu'), fsSrc);
  return d;
}
test('build --fs-root bakes the requested root into the artifact', () => {
  const d = fsCase();
  const run = node([RUU, 'run', `--fs-root=${join(d, 'data')}`, join(d, 'fr.ruu')]);
  assert.equal(run.stdout.trim(), 'inside-root');
  const b = node([RUU, 'build', '--backend=js', `--fs-root=${join(d, 'data')}`, `--out=${join(d, 'out')}`, join(d, 'fr.ruu')]);
  assert.equal(b.status, 0, b.stderr);
  const js = node([join(d, 'out', 'program.mjs')], { cwd: tmpdir() });
  assert.equal(js.stdout.trim(), 'inside-root', js.stderr);
});
test('build with a relative --fs-root resolves it against the working directory, as run does', () => {
  const d = fsCase();
  const b = node([RUU, 'build', '--fs-root=data', `--out=${join(d, 'out')}`, join(d, 'fr.ruu')], { cwd: d });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(node([join(d, 'out', 'program.mjs')], { cwd: tmpdir() }).stdout.trim(), 'inside-root');
});
test('build without --fs-root confines to the runtime working directory', () => {
  const d = fsCase();
  const b = node([RUU, 'build', `--out=${join(d, 'out')}`, join(d, 'fr.ruu')]);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(node([join(d, 'out', 'program.mjs')], {cwd: join(d, 'data')}).stdout.trim(), 'inside-root');
});
test('build --fs-open lifts the confinement the way run --fs-open does', () => {
  const d = fsCase();
  const abs = join(d, 'data', 'data.txt');
  const p = join(d, 'open.ruu');
  writeFileSync(p, fsSrc.replace('"data.txt"', JSON.stringify(abs)));
  const run = node([RUU, 'run', '--fs-open', p]);
  const b = node([RUU, 'build', '--fs-open', `--out=${join(d, 'oout')}`, p]);
  assert.equal(b.status, 0, b.stderr);
  const js = node([join(d, 'oout', 'program.mjs')], { cwd: tmpdir() });
  assert.equal(run.stdout.trim(), 'inside-root');
  assert.equal(js.stdout.trim(), 'inside-root', js.stderr);
  // and without the flag, an absolute path outside the program directory is refused
  const e = mkdtempSync(join(tmpdir(), 'ruu-other-'));
  const q = join(e, 'q.ruu');
  writeFileSync(q, fsSrc.replace('"data.txt"', JSON.stringify(abs)));
  assert.equal(node([RUU, 'build', `--out=${join(e, 'o')}`, q]).status, 0);
  assert.equal(node([join(e, 'o', 'program.mjs')]).stdout.trim(), 'err');
  rmSync(e, { recursive: true, force: true });
});

// ---- 3. `?.` method calls ----
const optSrc = `trait Named { fn name(&self) -> string; }
struct P { x: int32 }
impl P {
  fn get(&self) -> int32 { return self.x; }
  fn bump(&mut self) { self.x = self.x + 1; }
  fn add(&self, n: int32) -> int32 { return self.x + n; }
  fn me(&self) -> ?int32 { return self.x; }
  fn show(&self) { print("show"); }
}
impl Named for P { fn name(&self) -> string { return "pee"; } }
fn side() -> int32 { print("side"); return 1; }
fn main() {
  var p: ?P = P { x: 7 };
  var q: ?P = none;
  p?.bump();
  q?.bump();
  print(to_string(p?.get() ?? -1));
  print(to_string(q?.get() ?? -1));
  print(to_string(p?.add(side()) ?? -1));
  print(to_string(q?.add(side()) ?? -1));
  print(to_string(p?.me() ?? -1));
  print(to_string(core::is_none(q?.get())));
  p?.show();
  q?.show();
  let r: P = P { x: 3 };
  print(to_string(r?.get()));
  let o: ?&dyn Named = &r;
  print(o?.name() ?? "none");
}`;
test('?. calls methods: none skips the call and its arguments, on both backends', () => {
  both(optSrc, '8\n-1\nside\n9\n-1\n8\ntrue\nshow\n3\npee\n');
});
test('?. on a mutating method through a non-var is still E0300', () => {
  const p = join(dir, 'e300.ruu');
  writeFileSync(p, 'struct P { x: int32 }\nimpl P { fn bump(&mut self) { self.x = self.x + 1; } }\nfn main() { let p: ?P = P { x: 1 }; p?.bump(); }');
  const r = node([RUU, 'check', p]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0300/);
});
test('?. on an unknown method is a located error, not a crash', () => {
  const p = join(dir, 'e225.ruu');
  writeFileSync(p, 'struct P { x: int32 }\nfn main() { let p: ?P = P { x: 1 }; p?.nope(); }');
  const r = node([RUU, 'check', p]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0225/);
});
test('?. chains: a method result that is an optional is not wrapped twice', () => {
  both(`struct P { x: int32 }
impl P { fn me(&self) -> ?int32 { return self.x; } fn none_(&self) -> ?int32 { return none; } }
fn main() { let p: ?P = P { x: 2 }; print(to_string(p?.me() ?? 0)); print(to_string(p?.none_() ?? 0)); }`, '2\n0\n');
});

// ---- 4. collections::map / filter ----
test('collections::map and filter agree on both backends', () => {
  both(`struct P { x: int64 }
fn dbl(n: int64) -> int64 { return n * 2; }
fn main() {
  let v: Vec<int64> = Vec::from([1, 2, 3, 4]);
  let k: int64 = 10;
  print(to_string(collections::map(&v, |x| x * 2 + k)));
  print(to_string(collections::filter(&v, |x| x % 2 == 0)));
  print(to_string(collections::map(&v, dbl)));
  print(to_string(collections::map(&v, |x| to_string(x) + "!")));
  print(to_string(len(&collections::map(&v, |x| P { x: x }))));
  print(to_string(collections::map(&collections::filter(&v, |x| x > 1), |x| x > 2)));
  print(to_string(len(&v)));
}`, '[12, 14, 16, 18]\n[2, 4]\n[2, 4, 6, 8]\n[1!, 2!, 3!, 4!]\n4\n[false, true, true]\n4\n');
});
test('collections::filter with a non-bool closure is a type error', () => {
  const p = join(dir, 'f.ruu');
  writeFileSync(p, 'fn main() { let v: Vec<int64> = Vec::from([1]); print(to_string(collections::filter(&v, |x| x + 1))); }');
  const r = node([RUU, 'check', p]);
  assert.notEqual(r.status, 0);
});
test('collections::map on an empty Vec, and a trap inside the closure propagates', () => {
  both('fn main() { let v: Vec<int64> = Vec::new(); print(to_string(len(&collections::map(&v, |x| x + 1)))); }', '0\n');
  const p = join(dir, 'trap.ruu');
  writeFileSync(p, 'fn main() { let v: Vec<int64> = Vec::from([1, 0]); print(to_string(collections::map(&v, |x| 10 / x))); }');
  const r = node([RUU, 'run', p]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /division by zero/);
});

// ---- 5. closure over a literal-bound let on js ----
test('a closure reading a literal-bound let compiles on js', () => {
  both('fn main() { let k: int64 = 10; let f = |x: int64| x + k; print(to_string(f(1))); print(to_string(k)); }', '11\n10\n');
});

// ---- 6. float32 literals round to single precision on js ----
test('float32 literals, parameters, struct fields and array elements round like the interpreter', () => {
  both(`struct S { v: float32 }
fn id(x: float32) -> float32 { return x; }
fn main() {
  let g: float32 = 16777217.0;
  print(to_string(g));
  let d: float32 = 0.1;
  print(to_string(d));
  print(to_string(id(0.1)));
  let s = S { v: 0.1 };
  print(to_string(s.v));
  print(to_string(d + 0.2));
  let e: float64 = 0.1;
  print(to_string(e));
}`, '16777216.0\n0.10000000149011612\n0.10000000149011612\n0.10000000149011612\n0.30000001192092896\n0.1\n');
});
