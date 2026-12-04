import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { getBackend, UnsupportedByBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-js-'));
  dirs.push(d);
  return d;
}
function tempProgram(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// Compiles a source string with the js backend and runs the result on node.
function compiled(src) {
  const path = tempProgram(src);
  const { optimized } = compileFileToIr(path);
  const artifact = getBackend('js').emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const run = spawnSync(process.execPath, [join(dir, artifact.entry)], { encoding: 'utf8' });
  return { stdout: run.stdout, stderr: run.stderr, status: run.status, artifact, dir };
}

// The same source run by the interpreter, which is what the backend must match.
function interpreted(src) {
  const path = tempProgram(src);
  const run = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
  return { stdout: run.stdout, status: run.status };
}

function same(src, why) {
  const a = interpreted(src);
  const b = compiled(src);
  assert.equal(b.stdout, a.stdout, why ?? 'compiled output matches the interpreter');
  assert.equal(b.status, a.status, why ?? 'exit status matches the interpreter');
  return b;
}

// Lines that are a function of constant input, per example. hash_tool.ruu draws a random secret
// but never prints it - the HMAC key is a published test vector and the random one is shown only
// through the length of its tag - so every line of it must match byte for byte.
const DETERMINISTIC_LINES = { 'hash_tool.ruu': /./ };

test('the artifact is a program plus the runtime it imports', () => {
  const b = compiled('fn main() { print("hi"); }');
  assert.equal(b.artifact.entry, 'program.mjs');
  assert.deepEqual(b.artifact.files.map((f) => f.path).sort(), ['program.mjs', 'ruu-runtime.mjs']);
  assert.match(b.artifact.files[0].contents, /import \* as R from '\.\/ruu-runtime\.mjs'/);
  assert.equal(b.stdout, 'hi\n');
});

test('arithmetic keeps its checked semantics', () => {
  same('fn main() { print(to_string(2 + 3 * 4)); print(to_string(7 / 2)); }');
  const over = compiled('fn main() { let big: int64 = 9223372036854775807; print(to_string(big + 1)); }');
  assert.equal(over.status, 1, 'an overflowing add traps in compiled code too');
  assert.match(over.stderr, /does not fit in int64/);
  const zero = compiled('fn main() { let a: int32 = 1; let b: int32 = 0; print(to_string(a / b)); }');
  assert.equal(zero.status, 1);
  assert.match(zero.stderr, /division by zero/);
});

test('decimals stay exact', () => {
  same('fn main() { let a = 0.10; let b = 0.20; print(to_string(a + b)); }');
  same('fn main() { let a = 1.00; let b = 3.00; print(to_string(a / b)); }');
});

test('structs, enums, match and methods agree with the interpreter', () => {
  same(`
enum Shape { Circle(float64), Square(float64), Dot }
impl Shape {
  fn area(&self) -> float64 {
    match *self {
      Shape::Circle(r) => { return 3.0 * r * r; }
      Shape::Square(s) => { return s * s; }
      Shape::Dot => { return 0.0; }
    }
  }
}
struct Point { x: int32, y: int32 }
impl Point {
  fn shifted(&self, dx: int32) -> Point { return Point { x: self.x + dx, y: self.y }; }
}
fn main() {
  print(to_string(Shape::Circle(2.0).area()));
  print(to_string(Shape::Dot.area()));
  let p = Point { x: 1, y: 2 };
  print(to_string(p.shifted(3).x));
}`);
});

test('a &mut self method writes through to the caller', () => {
  same(`
struct Counter { n: int32 }
impl Counter {
  fn bump(&mut self) { self.n = self.n + 1; }
  fn value(&self) -> int32 { return self.n; }
}
fn main() {
  var c = Counter { n: 0 };
  c.bump();
  c.bump();
  print(to_string(c.value()));
}`);
});

test('a struct invariant traps where the interpreter traps', () => {
  same(`
struct Rect { w: float64, h: float64, invariant w >= 0.0 && h >= 0.0 }
impl Rect { fn scale(&mut self, k: float64) { self.w = self.w * k; self.h = self.h * k; } }
fn main() {
  var r = Rect { w: 2.0, h: 3.0 };
  print(to_string(r.w));
  r.scale(-1.0);
  print("unreachable");
}`);
});

test('Vec goes through the native methods', () => {
  same(`
fn main() {
  var v: Vec<int32> = Vec::new();
  v.push(3); v.push(1); v.push(2);
  print(to_string(v.len()));
  print(to_string(v.get(0)));
  print(to_string(v.is_empty()));
  var w: Vec<int32> = Vec::from([7, 8]);
  print(to_string(w.len()));
}`);
});

test('a reference to a temporary is allowed', () => {
  same('fn take(r: &int32) -> int32 { return *r; } fn main() { print(to_string(take(&7))); }');
});

test('generics are monomorphised before the backend sees them', () => {
  same(`
struct Box<T> { value: T }
impl<T> Box<T> { fn get(&self) -> T { return self.value; } }
fn main() {
  let a = Box { value: 4 };
  let b = Box { value: "text" };
  print(to_string(a.get()));
  print(b.get());
}`);
});

test('every example that compiles produces the same output as ruu run', () => {
  const compiledOnes = ['fib', 'interest', 'shapes', 'shapes2', 'vec', 'generics'];
  for (const name of compiledOnes) {
    const file = `examples/${name}.ruu`;
    const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8' });
    const { optimized } = compileFileToIr(file);
    const artifact = getBackend('js').emit(optimized);
    const dir = tempDir();
    for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
    const b = spawnSync(process.execPath, [join(dir, artifact.entry)], { encoding: 'utf8' });
    assert.equal(b.stdout, a.stdout, `${name}: same output`);
    assert.equal(b.status, a.status, `${name}: same exit status`);
  }
});

test('Argon2id compiles to its exact reference, not a replacement digest', () => {
  const b = same(`fn main() {
    let pw = crypto::secret_from_bytes(crypto::utf8("password"));
    let salt = crypto::utf8("somesalt");
    let k = crypto::argon2id(pw, salt, 2, 64, 2, 48);
    unsafe { print(crypto::to_hex(crypto::reveal(k))); }
  }`);
  assert.equal(b.stdout, 'b8f0ac98dba9f4c77759df0a2e71f87a992ca843c637ad87047adcf1f5384edd03f69850bb43812cbb76382412b2d61e\n');
});

// The worst kind of backend bug: the program runs and prints the wrong answer.
test('a write through a &mut parameter reaches the caller', () => {
  same(`fn bump(x: &mut int64) { *x += 1; }
fn twice(x: &mut int64) { *x = *x * 2; }
struct Counter { n: int64 }
fn add_to(c: &mut Counter, k: int64) { c.n += k; }
fn set_at(v: &mut Vec<int64>, i: uint64, x: int64) { v[i] = x; }
fn push_to(v: &mut Vec<int64>, x: int64) { v.push(x); }
fn main() {
  var c: int64 = 10;
  bump(&mut c);
  print(to_string(c));
  twice(&mut c);
  print(to_string(c));
  var k = Counter { n: 1 };
  add_to(&mut k, 5);
  print(to_string(k.n));
  var v: Vec<int64> = Vec::new();
  push_to(&mut v, 1);
  push_to(&mut v, 2);
  set_at(&mut v, 0, 9);
  print(to_string(v));
}`, 'mutation through &mut matches the interpreter');
});

test('closures: a lambda, a captured variable, and a closure passed to a function', () => {
  same(`fn apply(f: fn(int64) -> int64, v: int64) -> int64 { return f(v); }
fn make_adder(n: int64) -> fn(int64) -> int64 { return |x: int64| x + n; }
fn double(x: int64) -> int64 { return x * 2; }
fn main() {
  let f = |x: int64| x * 2;
  print(to_string(f(21)));
  print(to_string(apply(|x: int64| x + 1, 41)));
  print(to_string(apply(double, 21)));
  let add5 = make_adder(5);
  print(to_string(add5(10)));
  var count: int64 = 0;
  let hit = || { count += 1; };
  hit(); hit();
  print(to_string(count));
  let g = |x: int64| x + count;
  print(to_string(g(1)));
}`, 'closures match the interpreter');
});

test('a move closure keeps the value it captured', () => {
  same(`fn main() {
  var n: int64 = 1;
  let f = move |x: int64| x + n;
  n = 100;
  print(to_string(f(1)));
}`, 'move closure capture matches');
});

test('?. works in the js backend', () => {
  same(`struct Inner { v: int64 }
struct Outer { inner: Inner }
fn get(p: ?Outer) -> ?int64 { return p?.inner?.v; }
fn main() {
  let o = Outer { inner: Inner { v: 7 } };
  print(to_string(get(o) ?? 0));
  let n: ?Outer = none;
  print(to_string(get(n) ?? -1));
}`, '?. matches the interpreter');
});

test('an unsafe block compiles to its body', () => {
  same('fn main() { unsafe { print("inside"); } }', 'unsafe block matches');
});

test('contracts compile: require and ensure with old() trap like the interpreter', () => {
  const src = `
fn f(n: int32) -> int32 require n > 0 ensure result == old(n) + 1 { return n + 1; }
fn g(n: int32) -> int32 require n > 0 { return n; }
fn main() { print(to_string(f(1))); print(to_string(g(0))); }`;
  same(src, 'contract run matches');
  const b = compiled(src);
  assert.equal(b.status, 1);
  assert.match(b.stderr, /precondition failed in 'g'/);
});

test('an atomic block compiles and its writes stand', () => {
  same('fn main() { var a: int64 = 1; atomic { a += 1; } print(to_string(a)); }', 'atomic block matches');
});

test('the js backend reports itself as ready and says what it covers', () => {
  const b = getBackend('js');
  assert.equal(b.status, 'works');
  assert.equal(b.available().ok, true);
  assert.ok(b.coverage.length > 0);
  assert.ok(b.rejects.length > 0);
  assert.ok(existsSync(new URL('../compiler/backend/runtime.js', import.meta.url)));
});

test('an out-of-bounds index write traps exactly where ruu run traps', () => {
  // A Vec write past the end, a fixed-array write through a variable index, and a write
  // inside an atomic block all trap [bounds] with the interpreter's position; a raw JS
  // store would grow the collection silently instead.
  for (const body of [
    'var v: Vec<int64> = Vec::new();\n  v.push(1);\n  v[5] = 9;',
    'var a = [1, 2, 3];\n  var i: uint32 = 7;\n  a[i] = 9;',
    'var v: Vec<int64> = Vec::new();\n  v.push(1);\n  atomic {\n    v[3] = 9;\n  }',
  ]) {
    const src = `fn main() {\n  ${body}\n  print("unreached");\n}`;
    const path = tempProgram(src);
    const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
    const b = compiled(src);
    assert.equal(b.status, 1, 'compiled program traps');
    assert.equal(interp.status, 1, 'interpreter traps');
    assert.equal(b.stdout, '', 'nothing prints before the trap');
    const pos = (interp.stderr.match(/^main\.ruu:\d+:\d+/) ?? [''])[0];
    assert.ok(pos, 'interpreter reports a position');
    assert.ok(b.stderr.includes(pos), `compiled trap names the interpreter's position ${pos}`);
    assert.ok(b.stderr.includes('[bounds]'), 'compiled trap is a bounds trap');
  }
  same(`fn main() {
  var a = [1, 2, 3];
  var i: uint32 = 1;
  a[i] = 9;
  a[0] += 10;
  var v: Vec<int64> = Vec::new();
  v.push(5);
  v[0] = 7;
  atomic {
    v[0] = 8;
  }
  print(to_string(a[0]));
  print(to_string(a[1]));
  print(to_string(v[0]));
}`, 'in-bounds index writes still land');
});

test('the emitted program does not depend on the ruu compiler at run time', () => {
  const b = compiled('fn main() { print(to_string(1 + 1)); }');
  const program = readFileSync(join(b.dir, 'program.mjs'), 'utf8');
  const runtime = readFileSync(join(b.dir, 'ruu-runtime.mjs'), 'utf8');
  for (const text of [program, runtime]) {
    assert.doesNotMatch(text, /from '\.\.\//, 'no import reaches back into the compiler');
    // The runtime may use node's own modules (crypto), but never the compiler's.
    assert.doesNotMatch(text, /from '\.\.\//, 'no import reaches back into the compiler');
    assert.doesNotMatch(text, /from '\.\/compiler/, 'no import of compiler internals');
  }
  assert.equal(b.stdout, '2\n');
});

// Every example the js backend accepts has to produce the same output as the
// interpreter. One example picked by hand hides divergence in the rest, which is
// how the vec pop off-by-one survived this long.
test('every example the js backend accepts matches the interpreter', () => {
  const exDir = join(process.cwd(), 'examples');
  const examples = readdirSync(exDir).filter((f) => f.endsWith('.ruu')).sort();
  assert.ok(examples.length >= 12, 'examples are present');

  const refused = [];
  const compared = [];
  for (const name of examples) {
    const path = join(exDir, name);
    const { optimized } = compileFileToIr(path);
    let artifact;
    try {
      artifact = getBackend('js').emit(optimized);
    } catch (e) {
      if (e instanceof UnsupportedByBackend) { refused.push(name); continue; }
      throw e;
    }
    const dir = tempDir();
    for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
    const compiledRun = spawnSync(process.execPath, [join(dir, artifact.entry)], { encoding: 'utf8' });
    const interpRun = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
    // A program that draws random bytes prints different hex on every run, so those runs are
    // compared with the random material masked out.
    const random = /random_secret|random_bytes|ed25519_generate/.test(readFileSync(path, 'utf8'));
    // Only the lines that really are random are masked. A line a program computes from fixed
    // input (a digest of a constant message) must match byte for byte, so an example can name
    // the prefixes of its deterministic lines here.
    const fixed = DETERMINISTIC_LINES[name] ?? null;
    const mask = (t) => (random
      ? String(t).split('\n').map((l) => (fixed && fixed.test(l) ? l : l.replace(/[0-9a-f]{32,}/g, '<hex>'))).join('\n')
      : t);
    assert.equal(mask(compiledRun.stdout), mask(interpRun.stdout), `${name}: compiled stdout matches the interpreter`);
    assert.equal(compiledRun.status === 0, interpRun.status === 0, `${name}: same success/failure`);
    // A trap has to land on the same position in both backends, not just produce the same exit.
    const at = (text) => (String(text).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
    assert.equal(at(compiledRun.stderr), at(interpRun.stderr), `${name}: the trap position matches`);
    compared.push(name);
  }
  assert.ok(compared.length >= 10, `compared ${compared.length} examples: ${compared.join(', ')}; refused: ${refused.join(', ')}`);
});

// The build output is meant to be copied somewhere and run on its own, so it may not need
// the repository, and the runtime may only use what node itself ships.
test('the build output runs on its own when it is copied elsewhere', () => {
  const src = `fn main() {
  let k = crypto::secret_from_bytes(crypto::utf8("0123456789abcdef0123456789abcdef"));
  print(crypto::to_hex(crypto::sha256(crypto::utf8("abc"))));
  let nonce = crypto::from_hex("000102030405060708090a0b");
  print(to_string(crypto::secret_len(k)));
  let sealed = crypto::aead_seal(k, nonce, crypto::utf8("x"), crypto::utf8("a"));
  let back = crypto::aead_open(k, nonce, sealed, crypto::utf8("a")) ?? crypto::utf8("REJECTED");
  print(to_string(back == crypto::utf8("x")));
}`;
  const path = tempProgram(src);
  const out = tempDir();
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const away = tempDir();
  for (const f of readdirSync(out)) writeFileSync(join(away, f), readFileSync(join(out, f)));
  const run = spawnSync(process.execPath, [join(away, 'program.mjs')], { encoding: 'utf8', cwd: away });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\n32\ntrue\n');
});

// The deterministic digests in examples/hash_tool.ruu are checked against node's own
// implementations, on the compiled program as well as the interpreter, so a wrong digest on js
// cannot hide behind the hex mask above.
test('hash_tool prints the exact sha256, sha512, sha3-256 and blake2b digests on both backends', () => {
  const path = join(process.cwd(), 'examples', 'hash_tool.ruu');
  const { optimized } = compileFileToIr(path);
  const artifact = getBackend('js').emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const js = spawnSync(process.execPath, [join(dir, artifact.entry)], { encoding: 'utf8' });
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
  const msg = 'ruu hashes its own messages';
  const want = (alg) => createHash(alg).update(msg).digest('hex');
  for (const [label, run] of [['js', js], ['interpreter', interp]]) {
    const lines = run.stdout.split('\n');
    const get = (p) => (lines.find((l) => l.startsWith(p)) ?? '').split(' ').pop();
    assert.equal(get('sha256'), want('sha256'), `${label} sha256`);
    assert.equal(get('sha512'), want('sha512'), `${label} sha512`);
    assert.equal(get('sha3'), want('sha3-256'), `${label} sha3-256`);
    assert.equal(get('blake2'), want('blake2b512'), `${label} blake2b`);
    assert.match(get('hmac'), /^[0-9a-f]{64}$/, `${label} hmac is a 32-byte tag`);
  }
});
