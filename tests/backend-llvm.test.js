import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend, UnsupportedByBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { fdPow } from '../std/fdpow.js';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-llvm-test-'));
  dirs.push(d);
  return d;
}
function tempProgram(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const llvm = getBackend('llvm');
const toolchain = llvm.available();
// Without zig cc there is nothing to run; the suite still checks the honest refusal path.
const opts = toolchain.ok ? {} : { skip: `llvm backend unavailable: ${toolchain.reason}` };

// Compiles a source string with the llvm backend and runs the native result.
function compiled(src) {
  const path = tempProgram(src);
  const { optimized } = compileFileToIr(path);
  const artifact = llvm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) {
    const p = join(dir, f.path);
    writeFileSync(p, f.contents);
    if (f.mode) chmodSync(p, f.mode);
  }
  const run = spawnSync(join(dir, artifact.entry), [], { encoding: 'utf8' });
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
const vendorDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'compiler', 'backend', 'vendor');

// CI builds host archives only (RUU_VENDOR_HOST_ONLY=1) because these jobs build and test for
// the host; the device archives need a freestanding target nothing here links, and the emulator
// workflows build those. A test that needs a device archive therefore skips with the reason
// stated, never passes silently and never fails for a missing toolchain step.
// One entry per archive, with every name the compiler accepts for it: the arm64 BearSSL archive is
// libbearssl-android-arm64.a in a tree that built it with today's build.sh and libbearssl-android.a
// in one built before the ABI went in the name, and the compiler looks for both, so this does too.
function missingCrossArchives() {
  const need = [
    ['bearssl/libbearssl-x86_64-windows.a'],
    ['bearssl/libbearssl-android-arm64.a', 'bearssl/libbearssl-android.a'],
    ['stb/libstb-x86_64-windows.a'],
    ['stb/libstb-android.a'],
  ];
  const missing = need.filter((names) => !names.some((f) => existsSync(join(vendorDir, f)))).map((names) => names[0]);
  return missing.length > 0 ? missing.join(' ') : null;
}

test('the llvm backend reports itself and the artifact is ll + object + native binary', () => {
  assert.equal(llvm.id, 'llvm');
  assert.equal(llvm.status, 'works');
  assert.ok(llvm.coverage.length > 0);
  assert.ok(llvm.rejects.length > 0);
  if (!toolchain.ok) return; // honest report when the toolchain is absent
  const b = compiled('fn main() { print("hi"); }');
  assert.deepEqual(b.artifact.files.map((f) => f.path), ['program.ll', 'program.o', 'program']);
  assert.equal(b.artifact.entry, 'program');
  assert.equal(b.artifact.native, true);
  assert.match(b.artifact.files[0].contents, /define i32 @main\(i32 %argc, ptr %argv\)/);
  assert.equal(b.stdout, 'hi\n');
});

test('fib.ruu: the native binary prints what ruu run prints', opts, () => {
  const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', 'examples/fib.ruu'], { encoding: 'utf8' });
  const { optimized } = compileFileToIr('examples/fib.ruu');
  const artifact = llvm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) {
    const p = join(dir, f.path);
    writeFileSync(p, f.contents);
    if (f.mode) chmodSync(p, f.mode);
  }
  const b = spawnSync(join(dir, artifact.entry), [], { encoding: 'utf8' });
  assert.equal(b.stdout, a.stdout);
  assert.equal(b.status, 0);
  assert.match(b.stdout, /55\n2880067194370816120\n/);
});

test('arithmetic keeps its checked semantics, traps included', opts, () => {
  same('fn main() { print(to_string(2 + 3 * 4)); print(to_string(7 / 2)); print(to_string(7 % 3)); }');
  const over = compiled('fn main() { let big: int64 = 9223372036854775807; print(to_string(big + 1)); }');
  assert.equal(over.status, 1, 'an overflowing add traps in native code too');
  assert.match(over.stderr, /does not fit in int64/);
  assert.match(over.stderr, /main\.ruu:1:\d+: runtime error \[overflow\]/, 'the trap carries file:line:col');
  const zero = compiled('fn main() { let a: int32 = 1; let b: int32 = 0; print(to_string(a / b)); }');
  assert.equal(zero.status, 1);
  assert.match(zero.stderr, /division by zero/);
  const rem = compiled('fn main() { let a: int32 = 1; let b: int32 = 0; print(to_string(a % b)); }');
  assert.equal(rem.status, 1);
  assert.match(rem.stderr, /remainder by zero/);
});

test('the narrow and unsigned integer types keep their own ranges', opts, () => {
  same('fn main() { let a: int8 = 100; let b: int8 = 27; print(to_string(a + b)); }');
  const over = compiled('fn main() { let a: int8 = 100; let b: int8 = 28; print(to_string(a + b)); }');
  assert.equal(over.status, 1);
  assert.match(over.stderr, /does not fit in int8/);
  // uint64 max: prints as an unsigned value, and comparing against zero is unsigned.
  same('fn main() { let big: uint64 = 18446744073709551615; print(to_string(big)); print(to_string(big > 0)); }');
  // int64 min / -1 overflows, as in the interpreter.
  const divOver = compiled('fn main() { let a: int64 = -9223372036854775808; let b: int64 = 0 - 1; print(to_string(a / b)); }');
  assert.equal(divOver.status, 1);
  assert.match(divOver.stderr, /does not fit in int64/);
});

test('negating int64 min traps instead of wrapping', opts, () => {
  const neg = compiled('fn main() { let a: int64 = -9223372036854775808; print(to_string(0 - a)); }');
  assert.equal(neg.status, 1);
  assert.match(neg.stderr, /does not fit in int64/);
});

test('an unsigned underflow names the mathematical value, not the wrapped pattern', opts, () => {
  // The fuzzer found 2 - 14 in uint64 reported as 2^128-12: the runtime computed in
  // unsigned 128 bits and formatted the wrapped pattern. The interpreter names -12.
  for (const [ty, a, b, want] of [
    ['uint8', 2, 14, '-12'],
    ['uint16', 2, 300, '-298'],
    ['uint32', 7, 100000, '-99993'],
    ['uint64', 2, 14, '-12'],
  ]) {
    const run = compiled(`fn sub(x: ${ty}, y: ${ty}) -> ${ty} { return x - y; }\nfn main() { print(to_string(sub(${a}, ${b}))); }`);
    assert.equal(run.status, 1, `${ty} underflow traps`);
    assert.match(run.stderr, new RegExp(`integer overflow: ${want} does not fit in ${ty}`), `${ty} names the mathematical value`);
  }
  // Over the top stays positive, and a uint64 product names the full mathematical value.
  const add = compiled('fn add(x: uint8, y: uint8) -> uint8 { return x + y; }\nfn main() { print(to_string(add(200, 200))); }');
  assert.equal(add.status, 1);
  assert.match(add.stderr, /integer overflow: 400 does not fit in uint8/);
  const mul = compiled('fn mul(x: uint64, y: uint64) -> uint64 { return x * y; }\nfn main() { print(to_string(mul(18446744073709551615, 18446744073709551615))); }');
  assert.equal(mul.status, 1);
  assert.match(mul.stderr, /integer overflow: 340282366920938463426481119284349108225 does not fit in uint64/);
});

test('casts range-check against the target type', opts, () => {
  same('fn main() { let n: uint32 = 42; print(to_string(n as uint64)); }');
  const bad = compiled('fn main() { let big: uint64 = 18446744073709551615; print(to_string(big as int64)); }');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /does not fit in int64/);
  const neg = compiled('fn main() { let x: int32 = 0 - 5; print(to_string(x as uint32)); }');
  assert.equal(neg.status, 1);
  assert.match(neg.stderr, /does not fit in uint32/);
});

test('shifts and bit operators match the interpreter', opts, () => {
  same('fn main() { let a: int32 = 5; print(to_string(a << 2)); print(to_string(a >> 1)); print(to_string(a & 3)); print(to_string(a | 8)); print(to_string(a ^ 1)); }');
  const bad = compiled('fn main() { let a: int32 = 5; print(to_string(a << 40)); }');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /out of range for int32/);
});

test('strings: concatenation, comparison, length in code points', opts, () => {
  same('fn main() { let s = "héllo" + " wörld"; print(s); print(to_string(len(s))); print(to_string(s == "héllo wörld")); print(to_string("a" != "b")); }');
});

test('control flow: while, loop with break and continue, inclusive ranges, if as a value', opts, () => {
  same(`
fn main() {
  var i: int32 = 0;
  while i < 3 { i += 1; }
  print(to_string(i));
  var n: int32 = 0;
  loop {
    n += 1;
    if n == 2 { continue; }
    if n > 4 { break; }
    print(to_string(n));
  }
  var total: int32 = 0;
  for k in 1..=4 { total += k; }
  print(to_string(total));
  let m = if total > 9 { "big" } else { "small" };
  print(m);
}`);
});

test('recursion and compound assignment', opts, () => {
  same(`
fn fact(n: int64) -> int64 {
  if n <= 1 { return 1; }
  return n * fact(n - 1);
}
fn main() {
  var acc: int64 = 1;
  for i in 1..5 { acc *= 2; }
  print(to_string(acc));
  print(to_string(fact(10)));
}`);
});

test('&& and || short-circuit in native code', opts, () => {
  same(`
fn boom() -> bool { print("boom ran"); return true; }
fn main() {
  if false && boom() { print("no"); }
  if true || boom() { print("short"); }
}`);
});

test('assert traps with the interpreter\'s message', opts, () => {
  const a = interpreted('fn main() { let x: int32 = 3; assert x > 5; print("unreachable"); }');
  const b = compiled('fn main() { let x: int32 = 3; assert x > 5; print("unreachable"); }');
  assert.equal(b.stdout, a.stdout);
  assert.equal(b.status, 1);
  assert.equal(a.status, 1);
  assert.match(b.stderr, /\[contract\] assert failed: condition is false/);
});

test('a variable shadowed in a branch keeps its outer value after the branch', opts, () => {
  same(`
fn main() {
  let x = "outer";
  if true { let x = "inner"; print(x); }
  print(x);
  var i: int32 = 0;
  while i < 1 { let x = "loop"; print(x); i += 1; }
  print(x);
}`);
});

test('every example the backend accepts matches ruu run; the rest refuse with a located error', opts, () => {
  for (const name of readdirSync('examples').filter((f) => f.endsWith('.ruu'))) {
    const file = `examples/${name}`;
    const { optimized } = compileFileToIr(file);
    let artifact = null;
    try {
      artifact = llvm.emit(optimized);
    } catch (e) {
      assert.ok(e instanceof UnsupportedByBackend, `${name}: refusal is a located UnsupportedByBackend, got ${e}`);
      continue;
    }
    const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8' });
    const dir = tempDir();
    for (const f of artifact.files) {
      const p = join(dir, f.path);
      writeFileSync(p, f.contents);
      if (f.mode) chmodSync(p, f.mode);
    }
    const b = spawnSync(join(dir, artifact.entry), [], { encoding: 'utf8' });
    assert.equal(b.stdout, a.stdout, `${name}: same output`);
    assert.equal(b.status, a.status, `${name}: same exit status`);
  }
});

test('constructs outside the subset are refused, not approximated', opts, () => {
  const cases = [
    ['shield with destructuring', 'fn main() { shield let (a, b) = (crypto::secret_from_bytes(crypto::utf8("x")), crypto::secret_from_bytes(crypto::utf8("y"))); }', /shield.*destructur/i],
    ['an array of 128-bit integers', 'fn main() { let t: [int128; 2] = [1, 2]; print(to_string(t[1])); }', /array of 128-bit/i],
    ['a Vec of 128-bit integers', 'fn main() { var v: Vec<int128> = Vec::new(); v.push(1 as int128); }', /Vec of 128-bit/i],
    ['a type parameter that never reaches the signature', 'fn f<T>(x: int64) -> int64 { var v: Vec<T>; return x; } fn main() { print(to_string(f::<string>(1))); }', /cannot represent|not in the llvm backend/i],
  ];
  for (const [why, src, pattern] of cases) {
    assert.throws(() => {
      const { optimized } = compileFileToIr(tempProgram(src));
      llvm.emit(optimized);
    }, (e) => e instanceof UnsupportedByBackend && pattern.test(e.message), why);
  }
});

test('ruu build --backend=llvm refuses a program outside the subset with a located diagnostic', opts, () => {
  const path = tempProgram('fn main() { let t: [int128; 2] = [1, 2]; print(to_string(t[1])); }');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, '--backend=llvm', '--out=' + tempDir()], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E-BACKEND/);
  assert.match(r.stderr, /main\.ruu:1:\d+/);
});

test('ruu build --backend=llvm writes an executable that runs without the toolchain in sight', opts, () => {
  const path = tempProgram('fn main() { print(to_string(6 * 7)); }');
  const out = tempDir();
  const log = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(log.status, 0, log.stderr);
  assert.match(log.stdout, /wrote /);
  assert.ok(existsSync(join(out, 'program')));
  const b = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(b.stdout, '42\n');
  assert.equal(b.status, 0);
});

// Like same(), but the whole conversation is compared: stdout, stderr (trap message and
// file:line:col) and exit status. Both sides see the same absolute path, so the bytes
// must be identical.
function sameAll(src, why) {
  const path = tempProgram(src);
  const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
  const { optimized } = compileFileToIr(path);
  const artifact = llvm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) {
    const p = join(dir, f.path);
    writeFileSync(p, f.contents);
    if (f.mode) chmodSync(p, f.mode);
  }
  const b = spawnSync(join(dir, artifact.entry), [], { encoding: 'utf8' });
  assert.equal(b.stdout, a.stdout, `${why ?? ''}: stdout`);
  assert.equal(b.stderr, a.stderr, `${why ?? ''}: stderr (trap message and position)`);
  assert.equal(b.status, a.status, `${why ?? ''}: exit status`);
}

test('structs by value: copies do not alias, field writes check invariants', opts, () => {
  sameAll(`
struct Point { x: int32, y: int32 }
fn move_it(p: Point, dx: int32) -> Point {
  var q = p;
  q.x = q.x + dx;
  return q;
}
fn main() {
  let p = Point { x: 1, y: 2 };
  let r = move_it(p, 10);
  print(to_string(p));
  print(to_string(r));
  print(to_string(r.x + r.y));
  print(to_string(p == Point { x: 1, y: 2 }));
  print(to_string(p == r));
}`, 'structs');
});

test('a struct built against its invariant traps exactly where ruu run traps', opts, () => {
  sameAll(`
struct Positive { v: int32, invariant v > 0 }
fn mk(v: int32) -> Positive {
  return Positive { v: v };
}
fn main() {
  print(to_string(mk(3)));
  print(to_string(mk(0)));
}`, 'invariant on build');
});

test('a field write that breaks an invariant traps exactly where ruu run traps', opts, () => {
  sameAll(`
struct Positive { v: int32, invariant v > 0 }
fn clear(s: Positive, v: int32) -> Positive {
  var q = s;
  q.v = v;
  return q;
}
fn main() {
  print(to_string(clear(Positive { v: 9 }, 4)));
  print(to_string(clear(Positive { v: 9 }, -1)));
}`, 'invariant on write');
});

test('atomic blocks: commit, ? early return, and trap parity with ruu run', opts, () => {
  sameAll(`
fn g(x: int32) -> ?int32 { if x > 0 { return x; } return none; }
fn f(v: &mut Vec<int32>, x: int32) -> ?int32 {
  atomic {
    v.push(1);
    let y = g(x)?;
    v.push(y);
  }
  return v.len() as int32;
}
fn main() {
  var a: int64 = 1;
  var v: Vec<int32> = Vec::new();
  atomic {
    a += 41;
    v.push(a as int32);
  }
  print(to_string(a));
  print(to_string(f(&mut v, 5) ?? -1));
  print(to_string(f(&mut v, 0) ?? -1));
  print(to_string(v));
}`, 'atomic commit and early return');
});

test('a trap inside an atomic block traps exactly where ruu run traps', opts, () => {
  sameAll(`
fn main() {
  var a: int64 = 1;
  print("start");
  atomic {
    a += 10;
    let z: int64 = a - 11;
    print(to_string(a / z));
  }
  print("unreachable");
}`, 'atomic trap');
});

test('a branch whose block ends in a nested block still runs its effects', opts, () => {
  sameAll(`
fn main() {
  var total: int64 = 0;
  for i in 0..5 {
    if i % 2 == 0 {
      atomic {
        total += 10;
      }
    }
    if i > 3 {
      {
        total += 1;
      }
    }
  }
  print(to_string(total));
}`, 'branch tail effects');
});

test('? on a Result propagates Err unchanged and unwraps Ok, exactly as ruu run', opts, () => {
  sameAll(`
fn parse2(a: string, b: string) -> Result<int64> {
  let x = string::parse_int(a)?;
  let y = string::parse_int(b)?;
  return Result::Ok(x + y);
}
fn outer(s: string) -> Result<int64> {
  let r = parse2(s, "3");
  let n = r?;
  return Result::Ok(n * 10);
}
fn main() {
  match outer("7") { Ok(n) => { print(to_string(n)); } Err(e) => { print("err " + e.code); } }
  match outer("xx") { Ok(n) => { print(to_string(n)); } Err(e) => { print("err " + e.code); } }
  match parse2("20", "22") { Ok(n) => { print(to_string(n)); } Err(e) => { print(e.code); } }
}`, '? on Result');
});

test('shield let: wiped at every scope exit, kept when returned, parity with ruu run', opts, () => {
  sameAll(`
fn make() -> secret {
  shield let k = crypto::secret_from_bytes(crypto::utf8("abc"));
  return k;
}
fn main() {
  shield let key = crypto::secret_from_bytes(crypto::utf8("fixed key"));
  var digest = crypto::utf8("");
  unsafe {
    digest = crypto::sha256(crypto::reveal(key));
  }
  print(crypto::to_hex(digest));
  print(to_string(crypto::secret_len(key)));
  var i = 0;
  while true {
    shield let lk = crypto::secret_from_bytes(crypto::utf8("loop"));
    i = i + 1;
    if i == 2 { break; }
  }
  for j in 0..4 {
    if j % 2 == 0 {
      shield let ck = crypto::secret_from_bytes(crypto::utf8("c"));
      continue;
    }
  }
  let s = make();
  unsafe { print(crypto::to_hex(crypto::reveal(s))); }
  print(to_string(i));
}`, 'shield wipe and keep');
});

test('crypto::sha512: empty, single-block, padding-boundary and multi-block inputs match ruu run', opts, () => {
  sameAll(`fn main() {
  print(crypto::to_hex(crypto::sha512(crypto::utf8(""))));
  print(crypto::to_hex(crypto::sha512(crypto::utf8("ruu hashes its own messages"))));
  var s111 = "";
  var s112 = "";
  var s113 = "";
  var long = "";
  for i in 0..111 { s111 = s111 + "x"; }
  for i in 0..112 { s112 = s112 + "y"; }
  for i in 0..113 { s113 = s113 + "z"; }
  for i in 0..1000 { long = long + "blocks"; }
  print(crypto::to_hex(crypto::sha512(crypto::utf8(s111))));
  print(crypto::to_hex(crypto::sha512(crypto::utf8(s112))));
  print(crypto::to_hex(crypto::sha512(crypto::utf8(s113))));
  print(crypto::to_hex(crypto::sha512(crypto::utf8(long))));
}`, 'sha512 across the block boundary');
});

test('crypto::hmac_sha256: short/exact/long keys, empty inputs and secret keys match ruu run', opts, () => {
  sameAll(`fn h(k: &secret, m: string) -> string {
  return crypto::to_hex(crypto::hmac_sha256(*k, crypto::utf8(m)));
}
fn main() {
  var k64 = "";
  var k100 = "";
  for i in 0..64 { k64 = k64 + "k"; }
  for i in 0..100 { k100 = k100 + "K"; }
  let s1 = crypto::secret_from_bytes(crypto::utf8("seed"));
  let s2 = crypto::secret_from_bytes(crypto::utf8(k64));
  let s3 = crypto::secret_from_bytes(crypto::utf8(k100));
  let s4 = crypto::secret_from_bytes(crypto::utf8(""));
  let s5 = crypto::secret_from_bytes(crypto::utf8("key"));
  print(h(&s1, "one"));
  print(h(&s2, "block-size key"));
  print(h(&s3, "hashed-down key"));
  print(h(&s4, ""));
  print(h(&s5, ""));
  shield let sk = crypto::secret_from_bytes(crypto::utf8("seed"));
  print(h(&sk, "one"));
}`, 'hmac key-length paths and secret keys');
});

test('crypto::argon2id: the reference vectors, extra lanes and a 1024-byte tag match ruu run', opts, () => {
  sameAll(`fn kdf(pw_hex: string, salt_hex: string, t: uint32, m: uint32, p: uint32, n: uint32) -> string {
  let pw = crypto::secret_from_bytes(crypto::from_hex(pw_hex));
  let k = crypto::argon2id(pw, crypto::from_hex(salt_hex), t, m, p, n);
  var out = crypto::utf8("");
  unsafe { out = crypto::reveal(k); }
  return crypto::to_hex(out);
}
fn main() {
  print(kdf("70617373776f7264", "736f6d6573616c743030303030303030", 2, 64, 1, 32));
  print(kdf("0101010101010101010101010101010101010101010101010101010101010101", "02020202020202020202020202020202", 3, 32, 4, 32));
  print(kdf("7077", "73616c7473616c74", 1, 8, 1, 16));
  print(kdf("", "7373737373737373", 1, 8, 1, 4));
  print(kdf("6c6f6e672070617373776f72642068657265", "30313233343536373839616263646566", 2, 24, 2, 100));
  print(kdf("78", "79797979797979797979797979797979", 4, 16, 2, 65));
  print(kdf("7077", "73616c743030303030303030", 2, 256, 3, 32));
  print(kdf("7077", "73616c743030303030303030", 1, 8, 1, 1024));
}`, 'argon2id reference vectors, lanes and tag lengths');
});

test('crypto::argon2id parameter checks trap exactly where ruu run traps', opts, () => {
  const bad = (salt, t, m, p, n) => `fn main() {
  let pw = crypto::secret_from_bytes(crypto::utf8("pw"));
  let k = crypto::argon2id(pw, crypto::from_hex("${salt}"), ${t}, ${m}, ${p}, ${n});
  unsafe { print(crypto::to_hex(crypto::reveal(k))); }
}`;
  sameAll(bad('73616c74', 1, 8, 1, 32), 'salt shorter than 8 bytes');
  sameAll(bad('73616c743030303030303030', 0, 8, 1, 32), 'zero passes');
  sameAll(bad('73616c743030303030303030', 1, 8, 0, 32), 'zero lanes');
  sameAll(bad('73616c743030303030303030', 1, 4, 1, 32), 'memory below 8 * lanes');
  sameAll(bad('73616c743030303030303030', 1, 8, 1, 2), 'tag shorter than 4');
  sameAll(bad('73616c743030303030303030', 1, 8, 1, 2000), 'tag longer than 1024');
});


test('crypto::sha3_256: empty, rate-boundary (135/136/137) and multi-block inputs match ruu run', opts, () => {
  sameAll(`fn rep(c: string, n: int32) -> string {
  var s = "";
  for i in 0..n { s = s + c; }
  return s;
}
fn main() {
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8(""))));
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8("abc"))));
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8(rep("a", 135)))));
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8(rep("b", 136)))));
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8(rep("c", 137)))));
  print(crypto::to_hex(crypto::sha3_256(crypto::utf8(rep("0123456789", 100)))));
}`, 'sha3-256 across the rate boundary');
});

test('crypto::blake2b: empty, block-boundary (127/128/129) and multi-block inputs match ruu run', opts, () => {
  sameAll(`fn rep(c: string, n: int32) -> string {
  var s = "";
  for i in 0..n { s = s + c; }
  return s;
}
fn main() {
  print(crypto::to_hex(crypto::blake2b(crypto::utf8(""))));
  print(crypto::to_hex(crypto::blake2b(crypto::utf8("abc"))));
  print(crypto::to_hex(crypto::blake2b(crypto::utf8(rep("a", 127)))));
  print(crypto::to_hex(crypto::blake2b(crypto::utf8(rep("b", 128)))));
  print(crypto::to_hex(crypto::blake2b(crypto::utf8(rep("c", 129)))));
  print(crypto::to_hex(crypto::blake2b(crypto::utf8(rep("0123456789", 100)))));
}`, 'blake2b across the block boundary');
});

test('a unit-valued if as the tail of a branch (nested if/else chains) matches ruu run', opts, () => {
  sameAll(`fn main() {
  var out = "";
  for c in string::chars("ab") {
    if c == "a" {
      if c == "b" { out = out + "x"; }
      else { out = out + c; }
    } else if c == "z" {
      out = out + "!";
    } else {
      out = out + "?";
    }
  }
  print(out);
}
`, 'nested unit if chains');
});

test('native optional matching: some/none, guards, literal, range, or, tuple and enum payloads match ruu run', opts, () => {
  sameAll(`fn find(v: int64) -> ?int64 {
  if v > 0 { return v * 2; }
  return none;
}
fn name(i: int64) -> ?string {
  if i == 1 { return "one"; }
  return none;
}
fn main() {
  for i in 0..(3 as int64) {
    match find(i) {
      some(x) if x > 2 => { print("big " + to_string(x)); }
      some(x) => { print("small " + to_string(x)); }
      none => { print("nothing"); }
    }
    match name(i) {
      some(s) => { print("name " + s); }
      none => { print("noname"); }
    }
  }
}
`, 'some/none with a guard');
  sameAll(`enum Shape { Circle(int64), Rect(int64, int64), Dot }
fn num(i: int64) -> ?int64 {
  if i % 3 == 0 { return none; }
  return i;
}
fn text(i: int64) -> ?string {
  if i == 2 { return "two"; }
  if i == 4 { return "four"; }
  return none;
}
fn flag(i: int64) -> ?bool {
  if i == 1 { return true; }
  if i == 2 { return false; }
  return none;
}
fn pair(i: int64) -> ?(int32, string) {
  if i == 5 { return (5, "five"); }
  if i == 6 { return (0, "zero"); }
  return none;
}
fn shape(i: int64) -> ?Shape {
  if i == 1 { return Shape::Circle(3); }
  if i == 2 { return Shape::Rect(2, 4); }
  if i == 3 { return Shape::Dot; }
  return none;
}
fn describe(i: int64) -> string {
  return match num(i) {
    some(1) => "one",
    some(2) | some(4) => "two-or-four",
    some(5..9) => "five-to-eight",
    some(n) if n > 100 => "huge",
    some(_) => "other",
    none => "none",
  };
}
fn main() {
  for i in 0..(8 as int64) {
    print(to_string(i) + ": " + describe(i));
    match text(i) {
      some("two") => { print("  text two"); }
      some(t) => { print("  text " + t); }
      none => { print("  no text"); }
    }
    match flag(i) {
      some(true) => { print("  yes"); }
      some(_) => { print("  no"); }
      none => { print("  unset"); }
    }
    match pair(i) {
      some((0, s)) => { print("  zero pair " + s); }
      some((n, s)) => { print("  pair " + to_string(n) + s); }
      none => { print("  nopair"); }
    }
    match shape(i) {
      some(Shape::Circle(r)) => { print("  circle " + to_string(r)); }
      some(Shape::Rect(w, h)) => { print("  rect " + to_string(w * h)); }
      some(_) => { print("  dot"); }
      none => { print("  noshape"); }
    }
    let x = num(i);
    match x {
      some(v) => { print("  x " + to_string(v)); }
      other => { print("  x is none"); }
    }
  }
  print(describe(200 as int64 / 1));
}
`, 'optional payload patterns');
});

test('a compound assignment evaluates its right side once', opts, () => {
  sameAll(`fn check(name: string, ok: bool) -> int32 {
  if ok {
    print("ok {name}");
    return 0;
  }
  print("FAIL {name}");
  return 1;
}
fn next(c: &mut int32) -> int32 {
  *c += 1;
  print("next {*c}");
  return *c;
}
fn main() {
  var bad: int32 = 0;
  bad += check("a", true);
  bad += check("b", false);
  var calls: int32 = 0;
  var total: int32 = 10;
  total += next(&mut calls);
  total *= next(&mut calls);
  print("bad {bad} total {total} calls {calls}");
}
`, 'compound assignment runs its call once');
});

test('wasm:: framebuffer, blend, state slots and arrays match ruu run (pixels, hash, traps)', opts, () => {
  sameAll(`fn main() {
  wasm::fb_init(8, 4);
  wasm::fb_fill(0x112233ff);
  wasm::fb_rect(1, 1, 3, 2, 0xff0000ff);
  wasm::fb_blend(2, 1, 0x0000ff80);
  wasm::fb_set(7, 3, 0xabcdef12);
  wasm::fb_set(99, 3, 5);
  wasm::state_set_i(5, 1234567890123);
  wasm::state_set_f(5, 2.5);
  let h = wasm::arr_new(4);
  wasm::arr_set(h, 2, 77);
  print(to_string(wasm::fb_get(2, 1)) + " " + to_string(wasm::fb_get(7, 3)) + " " + to_string(wasm::fb_get(0, 0)));
  print(to_string(wasm::state_i(5)) + " " + to_string(wasm::state_f(5)) + " " + to_string(wasm::arr_get(h, 2)) + " " + to_string(wasm::arr_len(h)));
  print(to_string(wasm::fb_width()) + "x" + to_string(wasm::fb_height()));
  print(to_string(wasm::fb_hash()));
}
`, 'framebuffer and state');
  sameAll(`fn main() { wasm::fb_set(1, 1, 5); print("after"); }
`, 'fb_set before fb_init traps');
  sameAll(`fn main() {
  wasm::fb_init(2, 2);
  print("a");
  wasm::state_set_i(4096, 1);
}
`, 'state slot out of range traps');
});

test('Vec of tuples as a return type and a parameter, and a unit if ending a loop body in a value function', opts, () => {
  sameAll(`fn top(pairs_in: Vec<(string, int64)>, limit: uint64) -> Vec<(string, int64)> {
  var pairs = pairs_in;
  var out: Vec<(string, int64)> = Vec::new();
  var taken: uint64 = 0;
  while taken < limit && pairs.len() > 0 {
    var best: uint64 = 0;
    var i: uint64 = 1;
    while i < pairs.len() {
      let a = pairs[i];
      let b = pairs[best];
      if a.1 > b.1 || (a.1 == b.1 && string::compare(a.0, b.0) < 0) { best = i; }
      i += 1;
    }
    out.push(pairs[best]);
    var rest: Vec<(string, int64)> = Vec::new();
    var j: uint64 = 0;
    while j < pairs.len() {
      if j != best { rest.push(pairs[j]); }
      j += 1;
    }
    pairs = rest;
    taken += 1;
  }
  return out;
}
fn mk() -> Vec<(int64, string)> {
  var v: Vec<(int64, string)> = Vec::new();
  v.push((7, "seven"));
  return v;
}
fn show(v: Vec<(string, int64)>) -> string {
  var s = "";
  for t in v { s = s + t.0 + "=" + to_string(t.1) + ";"; }
  return s;
}
fn base() -> Vec<(string, int64)> {
  var v: Vec<(string, int64)> = Vec::new();
  v.push(("the", 5)); v.push(("cat", 2)); v.push(("a", 5)); v.push(("zebra", 1));
  return v;
}
fn main() {
  print(show(top(base(), 3)));
  print(show(top(base(), 10)));
  print(show(top(base(), 0)));
  let m = mk();
  print(to_string(m[0].0) + m[0].1);
}
`, 'vec of tuples return');
  sameAll(`fn count(text: string) -> uint64 {
  var n: uint64 = 0;
  var ins = false;
  for c in string::chars(text) {
    if c == "." {
      if ins { n += 1; }
      ins = false;
    } else if c != " " {
      ins = true;
    }
  }
  if ins { n += 1; }
  return n;
}
fn main() { print(to_string(count("ab. cd"))); }
`, 'unit if as loop body tail');
});

test('crypto::aead_seal/aead_open and random: partial blocks, tag failures, empty inputs match ruu run', opts, () => {
  sameAll(`fn show(k: &secret, n: bytes, pt: string, aad: string) {
  let sealed = crypto::aead_seal(*k, n, crypto::utf8(pt), crypto::utf8(aad));
  print(crypto::to_hex(sealed));
  let back = crypto::aead_open(*k, n, sealed, crypto::utf8(aad)) ?? crypto::utf8("REJECTED");
  print(to_string(back == crypto::utf8(pt)));
  let bad = crypto::aead_open(*k, n, sealed, crypto::utf8(aad + "x")) ?? crypto::utf8("REJECTED");
  print(to_string(back == bad));
}
fn main() {
  let k = crypto::secret_from_bytes(crypto::from_hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"));
  let n = crypto::from_hex("000000000000004a00000000");
  show(&k, n, "", "");
  show(&k, n, "a", "");
  show(&k, n, "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.", "PQRS");
  var l = "";
  for i in 0..200 { l = l + "0123456789abcdef"; }
  show(&k, n, l, "aad-longer-than-sixteen-bytes!");
  show(&k, n, "exactly16bytes!!", "exactly16bytes!!");
  let tiny = crypto::aead_open(k, n, crypto::utf8("short"), crypto::utf8("")) ?? crypto::utf8("NONE");
  print(crypto::to_hex(tiny));
  let r = crypto::random_bytes(24);
  print(to_string(len(r)));
  let rs = crypto::random_secret(5);
  print(to_string(crypto::secret_len(rs)));
}
`, 'chacha20-poly1305 seal/open');
});

test('crypto aead key/nonce checks and random length trap exactly where ruu run traps', opts, () => {
  const k = (kh, nh) => `fn main() {
  let k = crypto::secret_from_bytes(crypto::from_hex("${kh}"));
  let s = crypto::aead_seal(k, crypto::from_hex("${nh}"), crypto::utf8("x"), crypto::utf8(""));
  print(crypto::to_hex(s));
}`;
  const key32 = '00'.repeat(32);
  sameAll(k('0011', '00'.repeat(12)), 'short key');
  sameAll(k(key32, '0011'), 'short nonce');
  sameAll('fn main() { print(to_string(len(crypto::random_bytes(70000)))); }', 'random length');
});

test('crypto::aes_gcm_seal/aes_gcm_open: block boundaries, AAD, tag failures, short input, and key/nonce traps match ruu run', opts, () => {
  sameAll(`fn show(k: &secret, n: bytes, pt: string, aad: string) {
  let sealed = crypto::aes_gcm_seal(*k, n, crypto::utf8(pt), crypto::utf8(aad));
  print(crypto::to_hex(sealed));
  let back = crypto::aes_gcm_open(*k, n, sealed, crypto::utf8(aad)) ?? crypto::utf8("REJECTED");
  print(to_string(back == crypto::utf8(pt)));
  let bad = crypto::aes_gcm_open(*k, n, sealed, crypto::utf8(aad + "x")) ?? crypto::utf8("REJECTED");
  print(to_string(back == bad));
}
fn main() {
  let k = crypto::secret_from_bytes(crypto::from_hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"));
  let n = crypto::from_hex("000000000000004a00000000");
  show(&k, n, "", "");
  show(&k, n, "a", "");
  show(&k, n, "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.", "PQRS");
  var l = "";
  for i in 0..200 { l = l + "0123456789abcdef"; }
  show(&k, n, l, "aad-longer-than-sixteen-bytes!");
  show(&k, n, "exactly16bytes!!", "exactly16bytes!!");
  show(&k, n, "", "only aad here");
  let tiny = crypto::aes_gcm_open(k, n, crypto::utf8("short"), crypto::utf8("")) ?? crypto::utf8("NONE");
  print(crypto::to_hex(tiny));
}
`, 'aes-256-gcm seal/open');
  const t = (kh, nh) => `fn main() {
  let k = crypto::secret_from_bytes(crypto::from_hex("${kh}"));
  let s = crypto::aes_gcm_seal(k, crypto::from_hex("${nh}"), crypto::utf8("x"), crypto::utf8(""));
  print(crypto::to_hex(s));
}`;
  sameAll(t('0011', '00'.repeat(12)), 'aes short key');
  sameAll(t('00'.repeat(32), '0011'), 'aes short nonce');
});

test('math::pow_float: the fdlibm port gives the interpreter bytes on random inputs, subnormal results and every trap', opts, () => {
  let seed = 4242;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const cases = [[2, 0.5], [0.99990730175598619, 615843.14531525527], [-8, 3], [-8, -3], [0, 0], [-0, 3], [2, -1074], [2, -1075], [2, 1023], [5e-324, 0.5], [1, 1e300], [-1, 1e15], [1e-300, 0.999], [10, 308], [-2, 1e20], [0.5, 1074]];
  for (let i = 0; i < 400; i++) {
    const m = i % 5;
    if (m === 0) cases.push([rnd() * 100, rnd() * 20 - 10]);
    else if (m === 1) cases.push([Math.exp((rnd() - 0.5) * 1400), rnd() * 4 - 2]);
    else if (m === 2) cases.push([(rnd() - 0.5) * 20, Math.floor(rnd() * 60) - 30]);
    else if (m === 3) cases.push([1 + (rnd() - 0.5) * 1e-3, rnd() * 1e6]);
    else cases.push([Math.exp((rnd() - 0.5) * 1400), (rnd() - 0.5) * 600]);
  }
  const lit = (v) => { if (Object.is(v, -0)) return '-0.0'; const s = String(v); if (/^-?\d+$/.test(s)) return s + '.0'; if (/e/.test(s) && !/\./.test(s.split('e')[0])) return s.replace('e', '.0e'); return s; };
  const keep = cases.filter(([b, e]) => Number.isFinite(fdPow(b, e)));
  const body = keep.map(([b, e]) => `  print(to_string(math::pow_float(${lit(b)}, ${lit(e)})));`).join('\n');
  sameAll(`fn main() {\n${body}\n}\n`, 'pow_float random');
  const one = (b, e) => `fn main() { print(to_string(math::pow_float(${b}, ${e}))); }`;
  sameAll(one('1e300', '2.0'), 'pow overflow');
  sameAll(one('0.0', '-1.0'), 'pow zero negative');
  sameAll(one('-8.0', '0.5'), 'pow negative root');
  sameAll(one('2.0', '-1075.0'), 'pow tiny underflow to zero');
});

test('len of a bytes value', opts, () => {
  sameAll('fn main() { print(to_string(len(crypto::utf8("héllo")))); print(to_string(len(crypto::from_hex("")))); }', 'len bytes');
});

test('generic functions, bounded type parameters, generic methods and enums match ruu run', opts, () => {
  sameAll(`trait Describe { fn describe(&self) -> string; }
struct Cat { lives: int32 }
impl Describe for Cat { fn describe(&self) -> string { return "cat " + to_string(self.lives); } }
impl Describe for int32 { fn describe(&self) -> string { return "int " + to_string(*self); } }
fn show<T: Describe>(x: &T) -> string { return x.describe(); }
fn twice<T: Describe>(x: &T) -> string { return show(x) + "," + show(x); }
struct Box<T> { v: T }
impl<T> Box<T> { fn get(&self) -> T { return self.v; } }
struct Pair<A, B> { a: A, b: B }
impl<A, B> Pair<A, B> {
  fn new(a: A, b: B) -> Self { return Self { a, b }; }
  fn swap(self) -> Pair<B, A> { return Pair { a: self.b, b: self.a }; }
}
enum Opt<T> { Some(T), Nothing }
impl<T> Opt<T> {
  fn or(self, fallback: T) -> T {
    match self { Opt::Some(x) => x, Opt::Nothing => fallback }
  }
}
fn largest<T>(a: T, b: T) -> T { if a > b { return a; } return b; }
fn wrap<T>(x: T) -> Vec<Vec<T>> {
  var inner: Vec<T> = Vec::new();
  inner.push(x);
  var outer: Vec<Vec<T>> = Vec::new();
  outer.push(inner);
  return outer;
}
fn apply<T>(x: T) -> T {
  let f = |y: T| y;
  return f(x);
}
fn main() {
  print(show(&Cat { lives: 9 }));
  print(show(&5));
  print(twice(&7));
  let b: Box<int32> = Box { v: 21 };
  print(to_string(b.get() * 2));
  print(to_string(largest(1, 3)));
  print(largest("a", "b"));
  print(to_string(largest(1.5, 0.25)));
  let none_int: Opt<int32> = Opt::Nothing;
  print(to_string(none_int.or(2)));
  print(to_string(Opt::Some(4).or(2)));
  let p = Pair::new(1, "x").swap();
  print(p.a);
  print(to_string(p.b));
  let v = wrap(7);
  print(to_string((v.get(0) ?? Vec::new()).get(0) ?? 0));
  print(to_string(apply(6) * 7));
}`, 'generics');
});

test('128-bit integers: arithmetic, shifts, casts, comparisons, to_string, min literal', opts, () => {
  sameAll(`
fn main() {
  let a: int128 = 170141183460469231731687303715884105727;
  print(to_string(a));
  let b: uint128 = 340282366920938463463374607431768211455;
  print(to_string(b));
  let c: int128 = 9223372036854775807;
  print(to_string(c * c));
  print(to_string((c * 4) as int128 / 3));
  let d: uint16 = 65535;
  print(to_string(d as int128 + 1));
  let mn: int128 = -170141183460469231731687303715884105728;
  print(to_string(mn));
  print(to_string(mn % 7));
  let x: int128 = 1;
  print(to_string(x << 100));
  let y: int128 = 0 - 8;
  print(to_string(y >> 1));
  print(to_string(b >> 127));
  print(to_string(b > 340282366920938463463374607431768211454));
  print(to_string(a == a));
  print(to_string(y < a));
  print(to_string((1208925819614629174706176 as int128) % 97));
  print(to_string((1208925819614629174706176 as uint128) & 65535));
  print(to_string((1208925819614629174706176 as int128) ^ 12297829382473034410));
  var v: int128 = 1000000000000000000000000;
  v += 7;
  v *= 3;
  v -= 21;
  v /= 3;
  print(to_string(v));
  print(to_string(1.5e30 as int128));
  print(to_string(v as float64));
}`, 'int128 ops and casts');
});

test('128-bit overflow traps exactly where ruu run traps', opts, () => {
  sameAll('fn main() { let m: int128 = 170141183460469231731687303715884105727; print(to_string(m + 1)); }', 'int128 add overflow');
  sameAll('fn main() { let c: int128 = 18446744073709551616; print(to_string(c * c)); }', 'int128 mul overflow');
  sameAll('fn main() { let u: uint128 = 5; print(to_string(u - 12)); }', 'uint128 underflow');
  sameAll('fn main() { let mn: int128 = -170141183460469231731687303715884105728; print(to_string(-mn)); }', 'negate int128 min');
  sameAll('fn main() { let mn: int128 = -170141183460469231731687303715884105728; print(to_string(mn / (0 - 1))); }', 'int128 min / -1');
  sameAll('fn main() { let x: int128 = 1; print(to_string(x << 128)); }', 'shift out of range');
  sameAll('fn main() { let d: int128 = 70000; print(to_string(d as uint16)); }', 'narrowing cast overflow');
  sameAll('fn main() { let n: int128 = 0 - 5; print(to_string(n as uint64)); }', 'negative to unsigned cast');
});

test('enums with payloads, match with guards, or-patterns and ranges', opts, () => {
  sameAll(`
enum Shape { Circle(int32), Rect(int32, int32), Empty }
fn area(s: Shape) -> int32 {
  match s {
    Shape::Circle(r) if r > 2 => 3 * r * r,
    Shape::Circle(r) => r,
    Shape::Rect(w, h) => w * h,
    Shape::Empty => 0,
  }
}
fn bucket(n: int32) -> string {
  match n {
    0 => "zero",
    1 | 2 | 3 => "small",
    4..10 => "medium",
    _ => "large",
  }
}
fn main() {
  print(to_string(area(Shape::Circle(4))));
  print(to_string(area(Shape::Circle(1))));
  print(to_string(area(Shape::Rect(3, 4))));
  print(to_string(area(Shape::Empty)));
  print(to_string(Shape::Rect(2, 8)));
  print(to_string(Shape::Circle(9) == Shape::Circle(9)));
  print(to_string(Shape::Empty == Shape::Circle(9)));
  print(bucket(0) + " " + bucket(2) + " " + bucket(7) + " " + bucket(50));
}`, 'enums and match');
});

test('tuples, destructuring, fixed arrays, bounds trap position', opts, () => {
  sameAll(`
fn swap(t: (int32, string)) -> (string, int32) {
  let (a, b) = t;
  return (b, a);
}
fn get(a: [int32; 3], i: uint32) -> int32 { return a[i]; }
fn main() {
  print(to_string(swap((7, "seven"))));
  var m = [1, 2, 3];
  m[1] = 42;
  print(to_string(m));
  print(to_string(get([10, 20, 30], 5)));
}`, 'tuples and arrays');
});

test('Vec: new/from/push/pop/get/set/len, bounds traps, to_string, equality', opts, () => {
  sameAll(`
fn main() {
  var v: Vec<int32> = Vec::new();
  v.push(1);
  v.push(2);
  print(to_string(v));
  print(to_string(v.len()));
  print(to_string(v.is_empty()));
  print(to_string(v.get(1) == none));
  print(to_string(v.get(9) == none));
  let x = v[0];
  v[1] = 20;
  print(to_string(x));
  print(to_string(v));
  print(to_string(v.pop() == none));
  print(to_string(v));
  var w: Vec<int64> = Vec::from([1, 2, 3]);
  print(to_string(w.len()) + to_string(w[2]));
  print(to_string(w == Vec::from([1, 2, 3])));
  w.clear();
  print(to_string(w.is_empty()));
}`, 'vec');
  sameAll(`
struct P { x: int32 }
fn main() {
  var v: Vec<P> = Vec::new();
  v.push(P { x: 1 });
  v.push(P { x: 2 });
  print(to_string(v));
  print(to_string(v[1].x));
}`, 'vec of structs');
  sameAll(`
fn main() {
  var v: Vec<int32> = Vec::new();
  v.push(1);
  v.set(0, 7);
  print(to_string(v));
  v.set(3, 9);
  print("unreachable");
}`, 'vec set bounds trap');
  sameAll(`
fn main() {
  var v: Vec<int32> = Vec::new();
  print(to_string(v[0]));
}`, 'vec index bounds trap');
});

test('floats: arithmetic, comparisons, special values, float32 rounding, casts', opts, () => {
  sameAll(`
fn calc(a: float64, b: float64) {
  print(to_string(a + b));
  print(to_string(a - b));
  print(to_string(a * b));
  print(to_string(a / b));
  print(to_string(a < b));
  print(to_string(a == b));
}
fn show(v: float64) {
  print(to_string(v));
}
fn calc32(a: float32, b: float32) {
  print(to_string(a + b));
  print(to_string(a * b));
}
fn casti(v: float64) {
  print(to_string(v as int64));
  print(to_string(v as uint8));
}
fn main() {
  calc(0.1, 0.2);
  calc(1.0, 3.0);
  show(0.0 / 0.0);
  show(1.0 / 0.0);
  show(-1.0 / 0.0);
  show(-0.0);
  show(0.0000001);
  show(1e21);
  show(100000000000000000000.0);
  calc32(0.1, 0.2);
  casti(7.9);
  casti(-7.9);
  print(to_string(42 as float64));
  print(to_string(-3 as float32));
  print(to_string(12.345d as float64));
  print(to_string(0.1 + 0.2 == 0.3));
  print(to_string(-0.0 == 0.0));
}`, 'floats');
});

test('float to int casts trap with the interpreter\'s message and position', opts, () => {
  sameAll(`
fn casti(v: float64) {
  let a: int64 = v as int64;
  print(to_string(a));
}
fn main() {
  print("before");
  casti(0.0 / 0.0);
  print("after");
}`, 'float cast NaN trap');
  sameAll(`
fn casti(v: float64) {
  let a: int8 = v as int8;
  print(to_string(a));
}
fn main() {
  print("before");
  casti(300.0);
  print("after");
}`, 'float cast overflow trap');
});

test('decimals and money: arithmetic, comparison, casts, div_round modes', opts, () => {
  sameAll(`
fn calc(a: decimal, b: decimal) {
  print(to_string(a + b));
  print(to_string(a - b));
  print(to_string(a * b));
  print(to_string(a > b));
  print(to_string(a == a));
  print(to_string(-a));
}
fn dr(a: decimal, b: decimal, s: uint32, mo: string) -> decimal {
  return div_round(a, b, s, mo);
}
fn main() {
  calc(12.50d, 0.5d);
  let m: money = 100.00d;
  print(to_string(m * 0.035d));
  print(to_string(dr(10d, 3d, 2, "half_up")));
  print(to_string(dr(10d, 3d, 2, "down")));
  print(to_string(dr(-10d, 3d, 2, "floor")));
  print(to_string(dr(-10d, 3d, 2, "ceil")));
  print(to_string(dr(25d, 10d, 0, "half_even")));
  print(to_string(dr(35d, 10d, 0, "half_even")));
  print(to_string(dr(25d, 10d, 0, "half_down")));
  print(to_string(dr(21d, 10d, 0, "up")));
  print(to_string(0.1d + 0.2d == 0.3d));
  print(to_string(7 as decimal));
  print(to_string(12.99d as int64));
  print(to_string(div_round(1d, 0d, 2, "half_up")));
}`, 'decimals');
});

// ---- cross targets: real artifacts, checked by their own headers (no emulator needed) ----

function crossBuild(target, extra = {}) {
  const { optimized } = compileFileToIr(tempProgram('fn main() { print(to_string(6 * 7)); print(to_string(0.1 + 0.2)); }'));
  const artifact = llvm.emit(optimized, { target, ...extra });
  const bin = artifact.files.find((f) => f.path === artifact.entry);
  return { artifact, bytes: Buffer.from(bin.contents) };
}

test('--target aarch64-linux-android builds an arm64 shared object with a JNI entry point', opts, () => {
  const { artifact, bytes } = crossBuild('aarch64-linux-android', { jniClass: 'dev.example.My_App' });
  assert.equal(artifact.entry, 'libprogram.so');
  assert.deepEqual([...bytes.subarray(0, 4)], [0x7f, 0x45, 0x4c, 0x46], 'ELF magic');
  assert.equal(bytes[4], 2, 'ELF64');
  assert.equal(bytes.readUInt16LE(16), 3, 'ET_DYN: a shared object');
  assert.equal(bytes.readUInt16LE(18), 0xb7, 'EM_AARCH64');
  const text = bytes.toString('latin1');
  assert.ok(text.includes('Java_dev_example_My_1App_run'), 'JNI symbol, with _ mangled to _1');
  assert.ok(text.includes('ruu_run'));
  assert.ok(text.includes('liblog.so') && text.includes('libc.so'), 'DT_NEEDED on the device libraries');
  assert.ok(!text.includes('ld-musl'), 'nothing from a host libc is bundled');
});

test('--target x86_64-windows builds a PE32+ executable', opts, () => {
  const { artifact, bytes } = crossBuild('x86_64-windows');
  assert.equal(artifact.entry, 'program.exe');
  assert.equal(bytes.toString('latin1', 0, 2), 'MZ');
  const pe = bytes.readUInt32LE(0x3c);
  assert.equal(bytes.toString('latin1', pe, pe + 4), 'PE\0\0');
  assert.equal(bytes.readUInt16LE(pe + 4), 0x8664, 'IMAGE_FILE_MACHINE_AMD64');
});

test('Windows and Android targets build fs::, net::, concurrent:: and crypto programs (never run here)', opts, (t) => {
  const miss = missingCrossArchives();
  if (miss) { t.skip(`device archives not built here (${miss}): run compiler/backend/vendor/*/build.sh without RUU_VENDOR_HOST_ONLY`); return; }
  const srcs = {
    fs: 'fn main() { match fs::write_text("t.txt", "hi") { Ok(_) => { print("w"); } Err(e) => { print(e.code); } } match fs::read_text("t.txt") { Ok(t) => { print(t); } Err(e) => { print(e.code); } } }',
    net: 'fn main() { let r = net::http_get("http://example.com/"); print("net"); }',
    threads: 'fn work(n: int64) -> int64 { return n + 1; }\nfn main() { let h = concurrent::spawn_int64(work, 3); print(to_string(concurrent::join_int64(h))); }',
    rand: 'fn main() { let b = crypto::random_bytes(8); print(to_string(binary::len(b))); }',
  };
  for (const target of ['x86_64-windows', 'aarch64-linux-android']) {
    for (const [name, src] of Object.entries(srcs)) {
      const { optimized } = compileFileToIr(tempProgram(src));
      const artifact = llvm.emit(optimized, { target, fsOpen: true, netAllow: ['example.com'] });
      assert.ok(artifact.files.some((f) => f.path === artifact.entry), `${target} ${name}: an artifact`);
    }
  }
});

test('--target aarch64-linux and armv7-linux build static ELF executables for their machines', opts, () => {
  const a = crossBuild('aarch64-linux').bytes;
  assert.equal(a.readUInt16LE(18), 0xb7);
  assert.equal(a[4], 2);
  const b = crossBuild('armv7-linux').bytes;
  assert.equal(b.readUInt16LE(18), 0x28, 'EM_ARM');
  assert.equal(b[4], 1, 'ELF32');
});

test('--target x86_64-macos and aarch64-macos build Mach-O executables for their machines', opts, () => {
  for (const [target, cpu] of [['x86_64-macos', 0x01000007], ['aarch64-macos', 0x0100000c]]) {
    const { artifact, bytes } = crossBuild(target);
    assert.equal(artifact.entry, 'program');
    assert.deepEqual([...bytes.subarray(0, 4)], [0xcf, 0xfa, 0xed, 0xfe], 'Mach-O 64-bit magic');
    assert.equal(bytes.readUInt32LE(4), cpu, 'cputype');
    assert.ok(bytes.toString('latin1').includes('/usr/lib/libSystem.B.dylib'), 'a load command for libSystem, the only dylib needed');
  }
  // lld's Mach-O link cannot do LTO through zig, so it is a located refusal, not a broken artifact.
  const { optimized } = compileFileToIr(tempProgram('fn main() { print("x"); }'));
  assert.throws(() => llvm.emit(optimized, { target: 'aarch64-macos', lto: true }), /--lto is not supported for the aarch64-macos target/);
});

test('img:: links the per-target stb archive; text:: without a per-target archive is a clear error', opts, (t) => {
  const miss = missingCrossArchives();
  if (miss) { t.skip(`device archives not built here (${miss}): run compiler/backend/vendor/*/build.sh without RUU_VENDOR_HOST_ONLY`); return; }
  // stb archives exist for every supported target, so an img:: program builds everywhere.
  const { optimized: imgIr } = compileFileToIr(tempProgram('fn main() { let b = crypto::random_bytes(8); print(to_string(img::decode(b))); }'));
  for (const target of ['x86_64-windows', 'aarch64-linux', 'armv7-linux', 'x86_64-macos', 'aarch64-macos']) {
    const artifact = llvm.emit(imgIr, { target });
    assert.ok(artifact.files.some((f) => f.path === artifact.entry), `${target}: img:: program builds`);
  }
  // The text stack has no per-target archives yet: a text:: program gets a clear error naming the
  // feature, never a wrong-architecture link failure, and a program that does not use text:: links none.
  const { optimized: textIr } = compileFileToIr(tempProgram('fn main() { let b = crypto::random_bytes(8); print(to_string(text::font_load(b))); }'));
  // The regex names the --target the user typed. It used to be checked against the zig triple, and
  // four of the five targets passed only because their triple starts with their name
  // (aarch64-linux-musl contains aarch64-linux); arm-linux-musleabihf does not contain armv7-linux,
  // so armv7 was the one that failed. A match that holds by a shared prefix is a match nobody chose.
  for (const target of ['x86_64-windows', 'aarch64-linux', 'armv7-linux', 'x86_64-macos', 'aarch64-macos']) {
    assert.throws(() => llvm.emit(textIr, { target }), new RegExp(`text:: .*not available for --target=${target}`), `${target}: clear text:: error`);
  }
  // The message names what to do about it: the archives that are missing and the script that builds
  // them, and for armv7-linux the zig triple it builds as, next to the --target name the user typed.
  let said = '';
  try { llvm.emit(textIr, { target: 'armv7-linux' }); } catch (e) { said = String(e.message); }
  assert.match(said, /--target=armv7-linux \(zig triple arm-linux-musleabihf\)/, said);
  assert.match(said, /missing: lib\w+\.a/, said);
  assert.match(said, /build\.sh/, said);
});

test('an unknown --target is refused, and wasm refuses a native target', opts, () => {
  const { optimized } = compileFileToIr(tempProgram('fn main() { print("x"); }'));
  assert.throws(() => llvm.emit(optimized, { target: 'riscv-plan9' }), /unknown --target/);
  assert.throws(() => getBackend('wasm').emit(optimized, { target: 'aarch64-linux' }), /only builds wasm32-wasi/);
});

test('every conformance program the llvm backend accepts matches ruu run', opts, () => {
  // The wasm sweep caught the &Vec deref miscompile that this file had no sweep to see.
  // RUU_SWEEP_SHARD="k/n" runs only the k-th of n shards (deterministic, sorted order) so the
  // full sweep can be split across wall-clock-limited shells; unset means the whole sweep.
  const [shardK, shardN] = (process.env.RUU_SWEEP_SHARD || '0/1').split('/').map(Number);
  const sweep = [];
  for (const dir of ['examples', 'conformance/programs']) {
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.ruu')).sort()) sweep.push(`${dir}/${name}`);
  }
  for (const file of sweep) {
      const name = file.split('/').pop();
      // fs programs write next to their source, so a second run in place differs; the conformance
      // runner and tests/std_llvm.test.js run them in a clean directory per backend.
      if (readFileSync(file, 'utf8').includes('fs::')) continue;
      if (shardN > 1 && sweep.indexOf(file) % shardN !== shardK) continue;
      let artifact = null;
      try {
        const { optimized } = compileFileToIr(file);
        artifact = llvm.emit(optimized);
      } catch (e) {
        continue; // refusal is a separate, honest outcome
      }
      const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', file], { encoding: 'utf8' });
      const d = tempDir();
      for (const f of artifact.files) {
        const p = join(d, f.path);
        writeFileSync(p, f.contents);
        if (f.mode) chmodSync(p, f.mode);
      }
      const b = spawnSync(join(d, artifact.entry), [], { encoding: 'utf8' });
      assert.equal(b.stdout, a.stdout, `${file}: stdout`);
      assert.equal(b.status, a.status, `${file}: exit status`);
  }
});

test('optionals: ?? unwraps or falls through, and ?T returns box some values', opts, () => {
  same(`fn f(x: int32) -> ?int32 { if x > 0 { return x; } return none; }
fn main() {
  let a = f(5) ?? 99;
  print(to_string(a));
  let b = f(0 - 3) ?? 99;
  print(to_string(b));
}`, 'optional return plus ??');
  same(`fn main() {
  var xs: Vec<int32> = Vec::new();
  print(to_string(xs.get(0) ?? 41));
  xs.push(5);
  print(to_string(xs.get(0) ?? 41));
  let chained = xs.get(3) ?? xs.get(0) ?? 77;
  print(to_string(chained));
}`, '?? over Vec optionals, chained');
});

test('? propagates none and ?. reads through an optional', opts, () => {
  same(`fn half(x: int32) -> ?int32 { if x % 2 != 0 { return none; } return x / 2; }
fn quarter(x: int32) -> ?int32 { return half(half(x)?)?; }
struct Inner { n: int32 }
fn geti(b: bool) -> ?Inner { if b { return Inner { n: 5 }; } return none; }
fn read(b: bool) -> ?int32 { return geti(b)?.n; }
fn main() {
  print(to_string(quarter(16) ?? -1));
  print(to_string(quarter(6) ?? -1));
  print(to_string(read(true) ?? -1));
  print(to_string(read(false) ?? -1));
}`, '? and ?. on optionals');
});

test('impl methods: &self, &mut self, by-value self and Self returns', opts, () => {
  same(`struct Rect { w: int32, h: int32, invariant w > 0 && h > 0 }
impl Rect {
  fn area(&self) -> int32 { return self.w * self.h; }
  fn scale(&mut self, k: int32) { self.w = self.w * k; self.h = self.h * k; }
  fn make(w: int32, h: int32) -> Self { return Rect { w: w, h: h }; }
  fn area_of(self) -> int32 { return self.w * self.h; }
}
fn main() {
  var r = Rect::make(3, 4);
  print(to_string(r.area()));
  r.scale(2);
  print(to_string(r.area()));
  let s = Rect { w: 5, h: 6 };
  print(to_string(s.area_of()));
  print(to_string(s.area()));
}`, 'instance and static methods, &self/&mut self/by-value self, Self return');
});

test('optional calls: ?. skips none and its arguments, re-boxes plain results', opts, () => {
  same(`struct P { x: int32 }
impl P {
  fn get(&self) -> int32 { return self.x; }
  fn bump(&mut self) { self.x = self.x + 1; }
  fn add(&self, n: int32) -> int32 { return self.x + n; }
  fn me(&self) -> ?int32 { return self.x; }
}
fn side() -> int32 { print("side"); return 1; }
fn main() {
  var p: ?P = P { x: 7 };
  var q: ?P = none;
  p?.bump();
  q?.bump();
  print(to_string(p?.get() ?? -1));
  print(to_string(p?.add(side()) ?? -1));
  print(to_string(q?.add(side()) ?? -1));
  print(to_string(p?.me() ?? -1));
  let r: P = P { x: 3 };
  print(to_string(r?.get()));
}`, '?. on some and none receivers, &self and &mut self through the box');
});

test('optional bindings box plain values on let and assignment', opts, () => {
  same(`struct P { x: int32 }
fn main() {
  var p: ?P = none;
  p = P { x: 4 };
  var n: ?int32 = none;
  n = 9;
  print(to_string(n ?? -1));
  print(to_string(p?.x ?? -1));
  n = none;
  print(to_string(n ?? -1));
}`, 'let and = wrap plain values as some');
  same(`struct P { x: int32 }
fn mk() -> ?P { return P { x: 8 }; }
fn val() -> int32 { return 11; }
fn take(a: ?int32) -> int32 { var b: ?int32 = a; return b ?? -2; }
fn main() {
  var m: ?P = mk();
  print(to_string(m?.x ?? -1));
  var w: ?int32 = val();
  print(to_string(w ?? -1));
  print(to_string(take(3)));
  print(to_string(take(none)));
}`, 'non-foldable initializers: function-returned values and parameters');
  same(`fn main() {
  var xs: Vec<?int64> = Vec::new();
  xs.push(5);
  xs.push(none);
  xs.set(0, 7);
  print(to_string(xs.len()));
  let v = xs.get(0);
  let w = xs.get(1);
  print(to_string(v == none));
  print(to_string(w == none));
}`, 'Vec of optionals: push and set wrap plain values as some');
});


test('a some value stored into an aggregate keeps its box on every path', opts, () => {
  same(`fn main() {
  let e: ?int64 = 7;
  let t: (?int64, string) = (e, "x");
  print(to_string(t.0 ?? 3));
}`, 'folded optional into a tuple field');
  same(`struct S { b: ?int64 }
fn main() {
  let e: ?int64 = 4;
  let s = S { b: e };
  print(to_string(s.b ?? 9));
  var q = S { b: none };
  q.b = 5;
  print(to_string(q.b ?? -1));
}`, 'folded optional into a struct field, and struct field assignment');
  same(`fn main() {
  var xs: Vec<?(int32, string)> = Vec::new();
  xs.push((3, "a"));
  xs.push(none);
  print(to_string(xs[0]?.0 ?? 1));
  print(to_string(xs[1]?.0 ?? 2));
}`, 'Vec of optional tuples, field read through ?.');
  same(`enum E { N(?int64), S(string) }
fn main() {
  let e: ?int64 = 8;
  let v = E::N(e);
  match v {
    E::N(x) => print(to_string(x ?? 1)),
    E::S(s) => print(s),
  }
}`, 'folded optional into an enum payload');
});


test('a match typed never lowers as control flow and ends the block', opts, () => {
  same(`fn inside(x: int32) -> ?int32 {
  match x {
    0 => { return 0; }
    _ => { let y = x * 2; return y + 100; }
  }
}
fn one(n: int32) -> int32 { match n { v => { return v + 1; } } }
fn main() {
  print(to_string(inside(0) ?? -1));
  print(to_string(inside(3) ?? -1));
  print(to_string(one(4)));
}`, 'tail matches whose arms all return');
  same(`enum E { A, B(int32) }
fn pick(e: E) -> int32 {
  match e {
    E::A => { return 1; }
    E::B(x) => { return x; }
  }
}
fn main() {
  match 3 { _ => { print("x"); } }
  print(to_string(pick(E::A)));
  print(to_string(pick(E::B(41)) + 1));
}`, 'single-arm statement match and divergent enum match');
});


test('a trailing if without else is control flow, even in a non-void function', opts, () => {
  same(`fn first_pair(limit: int32) -> int32 {
  for i in 1..limit {
    for j in 1..limit {
      if i * j == 24 && i < j { return i * 100 + j; }
    }
  }
  return -1;
}
fn main() {
  print(to_string(first_pair(10)));
  print(to_string(first_pair(3)));
}`, 'if without else at a loop-body tail');
  same(`fn clamp(x: int32) -> int32 {
  var r = x;
  if x > 10 { r = 10; }
  return r;
}
fn main() {
  print(to_string(clamp(4)));
  print(to_string(clamp(40)));
}`, 'if without else before a plain return');
});

test('string interpolation: expressions, escapes, adjacency, unicode', opts, () => {
  same(`fn main() {
  let a = 7;
  let name = "ruu";
  let d = 1.50d;
  print("a={a} name={name}");
  print("sum={a + 1} d={d}");
  print("lit \\{a} {{x}}");
  print("call {to_string(a * 2)} end");
  print("{name}{name}");
  print("é{a}ü");
  print("cmp={a > 3} neg={-a}");
  let s = "v={a}";
  print(s);
}`);
  same(`fn pick(b: bool) -> string { if b { return "y"; } return "n"; }
fn main() {
  print("picked {pick(true)} and {pick(false)}");
}`, 'interpolation around a function call');
});

test('closures: captures, returned closures, higher-order functions, fn-typed params', opts, () => {
  same(`fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
fn main() {
  let make = |base: int32| { return |x: int32| x + base; };
  let add10 = make(10);
  print(to_string(add10(5)));
  print(to_string(apply(|x: int32| x * x, 9)));
  var total: int32 = 0;
  let add = |n: int32| { total += n; };
  add(5);
  add(7);
  print(to_string(total));
}`);
  same(`fn compose(f: fn(int32) -> int32, g: fn(int32) -> int32) -> fn(int32) -> int32 {
  return |x: int32| g(f(x));
}
fn main() {
  var fs: Vec<fn(int32) -> int32> = Vec::new();
  fs.push(|x: int32| x + 1);
  fs.push(|x: int32| x * 3);
  var acc: int32 = 2;
  for f in &fs { acc = f(acc); }
  print(to_string(acc));
  let h = compose(|x: int32| x - 1, |x: int32| x * x);
  print(to_string(h(6)));
  let mk = |k: int32| { var t: int32 = 0; return |d: int32| { t += d * k; return t; }; };
  let ctr = mk(2);
  ctr(1);
  print(to_string(ctr(10)));
}`, 'closures in a Vec, composed closures, an escaped environment');
  same(`fn main() {
  var fs: Vec<fn(int32) -> int32> = Vec::new();
  for i in 1..=3 {
    let g = |x: int32| x + i;
    fs.push(g);
  }
  var acc = 0;
  for f in &fs { acc = f(acc) + 0; }
  print(to_string(acc));
  var n = 5;
  let g = move |x: int32| x + n;
  n = 100;
  print(to_string(g(1)));
}`, 'a captured loop variable is per-iteration, and move copies');
  same(`fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
fn main() {
  let d = 0;
  let g = |x: int32| x / d;
  print(to_string(apply(|x: int32| x + 1, 1)));
  print(to_string(apply(g, 5)));
}`, 'a trap inside a closure reports the operation position');
});

test('trait objects: &dyn and &mut dyn dispatch, default methods, late binding', opts, () => {
  sameAll(`trait Shape {
  fn area(&self) -> int32;
  fn name(&self) -> string { return "shape"; }
}
struct Sq { s: int32 }
struct Rc { w: int32, h: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } fn name(&self) -> string { return "sq"; } }
impl Shape for Rc { fn area(&self) -> int32 { return self.w * self.h; } }
trait Bump { fn bump(&mut self); fn value(&self) -> int32; }
struct A { n: int32 }
impl Bump for A { fn bump(&mut self) { self.n += 1; } fn value(&self) -> int32 { return self.n; } }
fn info(s: &dyn Shape) -> string { return s.name() + " " + to_string(s.area()); }
fn twice(b: &mut dyn Bump) { b.bump(); b.bump(); }
fn main() {
  print(info(&Sq { s: 3 }));
  print(info(&Rc { w: 2, h: 5 }));
  var a = A { n: 0 };
  twice(&mut a);
  print(to_string(a.value()));
}`, 'dispatch to impl and default methods; &mut dyn mutation visible after the call');
  sameAll(`trait Shape {
  fn area(&self) -> int32;
  fn describe(&self) -> string { return "area=" + to_string(self.area()); }
}
struct Sq { s: int32 }
struct Ci { r: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
impl Shape for Ci { fn area(&self) -> int32 { return 3 * self.r * self.r; } fn describe(&self) -> string { return "ci"; } }
fn show(s: &dyn Shape) -> string { return s.describe(); }
fn show2(s: &dyn Shape) -> string { return show(s); }
fn main() {
  print(show(&Sq { s: 4 }));
  print(show2(&Ci { r: 1 }));
}`, 'a default body dispatches back through the vtable (late binding); a fat reference passes call to call');
  sameAll(`trait Shape { fn area(&self) -> int32; }
struct Sq { s: int32 }
impl Shape for Sq {
  fn area(&self) -> int32 {
    return self.s / 0;
  }
}
fn f(s: &dyn Shape) -> int32 { return s.area(); }
fn main() {
  print(to_string(f(&Sq { s: 4 })));
}`, 'a trap inside a dispatched method keeps the interpreter position');
});

test('a by-value trait object is refused, not approximated', opts, () => {
  assert.throws(() => {
    const { optimized } = compileFileToIr(tempProgram(`trait Shape { fn area(&self) -> int32; }
struct Sq { s: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
fn f(s: dyn Shape) -> int32 { return s.area(); }
fn main() { print(to_string(f(Sq { s: 4 }))); }`));
    llvm.emit(optimized);
  }, (e) => e instanceof UnsupportedByBackend && /cannot represent|not in the llvm backend/i.test(e.message));
});

test('trait objects by value: bindings, moves, Vec elements and dispatch', opts, () => {
  sameAll(`trait Shape {
  fn area(&self) -> float64;
  fn name(&self) -> string { return "shape"; }
}
struct Sq { s: float64 }
struct Rc { w: float64, h: float64 }
impl Shape for Sq { fn area(&self) -> float64 { return self.s * self.s; } fn name(&self) -> string { return "sq"; } }
impl Shape for Rc { fn area(&self) -> float64 { return self.w * self.h; } }
fn describe(s: &Shape) -> string { return s.name() + " " + to_string(s.area()); }
fn build(n: float64) -> Shape { let q = Sq { s: n }; let s: Shape = q; return s; }
fn main() {
  let a: Shape = Sq { s: 2.0 };
  let b: dyn Shape = Rc { w: 2.0, h: 3.0 };
  print(describe(&a));
  print(describe(&b));
  var shapes: Vec<Shape> = Vec::new();
  shapes.push(Sq { s: 3.0 });
  shapes.push(Rc { w: 1.0, h: 4.0 });
  shapes.push(build(0.5));
  var total = 0.0;
  for s in shapes { total += s.area(); }
  print(to_string(total));
}`, 'dyn and trait-name annotations, Vec<Shape>, a trait-typed return, dispatch on values');
  sameAll(`trait Bump { fn bump(&mut self); fn value(&self) -> int32; }
struct A { n: int32 }
impl Bump for A { fn bump(&mut self) { self.n += 1; } fn value(&self) -> int32 { return self.n; } }
fn hit(b: &mut Bump) { b.bump(); }
fn take(b: Bump) -> int32 { return b.value(); }
fn main() {
  let a: Bump = A { n: 1 };
  var x = a;
  hit(&mut x);
  print(to_string(x.value()));
  let c: Bump = A { n: 7 };
  print(to_string(take(c)));
}`, 'a moved trait object mutates through &mut dyn; a by-value dyn parameter');
  sameAll(`trait Guard { fn check(&self) -> int32; }
struct G { n: int32 }
impl Guard for G {
  fn check(&self) -> int32 {
    assert self.n > 0, "n must be positive";
    return self.n;
  }
}
fn main() {
  let g: Guard = G { n: 0 };
  print(to_string(g.check()));
}`, 'a trap raised through by-value dispatch keeps the interpreter position');
});

test('comparing trait objects is refused, not approximated', opts, () => {
  assert.throws(() => {
    const { optimized } = compileFileToIr(tempProgram(`trait Animal { fn noise(&self) -> string; }
struct Dog { n: int32 }
impl Animal for Dog { fn noise(&self) -> string { return "woof"; } }
struct Pen { a: Animal }
fn main() { let p1 = Pen { a: Dog { n: 1 } }; let p2 = Pen { a: Dog { n: 1 } }; print(to_string(p1 == p2)); }`));
    llvm.emit(optimized);
  }, (e) => e instanceof UnsupportedByBackend && /comparing trait objects/i.test(e.message));
});

test('trait objects in aggregates: fields, optionals, in-place replacement, ?. dispatch', opts, () => {
  sameAll(`trait Animal { fn noise(&self) -> string; }
struct Dog { n: int32 }
struct Cat { n: int32 }
impl Animal for Dog { fn noise(&self) -> string { return "woof" + to_string(self.n); } }
impl Animal for Cat { fn noise(&self) -> string { return "meow" + to_string(self.n); } }
struct Pen { a: Animal, spare: ?Animal }
fn main() {
  var p = Pen { a: Dog { n: 1 }, spare: Cat { n: 2 } };
  print(p.a.noise());
  p.a = Cat { n: 3 };
  print(p.a.noise());
  if core::is_none(p.spare) { print("none"); } else { print("has spare"); }
  var q = Pen { a: Cat { n: 9 }, spare: none };
  if core::is_none(q.spare) { print("none"); } else { print("has spare"); }
  print(q.a.noise());
}`, 'dyn fields, ?Animal fields, field replacement with dispatch after the swap');
  sameAll(`trait Named { fn name(&self) -> string; }
struct P { x: int32 }
impl Named for P { fn name(&self) -> string { return "pee" + to_string(self.x); } }
fn main() {
  let r: P = P { x: 3 };
  let o: ?&dyn Named = &r;
  print(o?.name() ?? "none");
  var m: ?&dyn Named = none;
  print(m?.name() ?? "none");
}`, '?. on an optional &dyn: some dispatches, none short-circuits');
});

test('match on a tuple: literals, wildcards, bindings, guards', opts, () => {
  same(`fn classify(t: (int32, int32)) -> string {
  match t {
    (0, 0) => "origin",
    (0, _) => "y-axis",
    (_, 0) => "x-axis",
    _ => "plane",
  }
}
fn main() {
  print(classify((0, 0)) + classify((0, 5)) + classify((3, 0)) + classify((1, 1)));
}`);
  same(`fn main() {
  let t = (3, "hi", true);
  match t {
    (0, _, _) => print("zero"),
    (n, s, b) => print("got " + to_string(n) + s + to_string(b)),
  }
  let r = match (1, 2) {
    (1, x) if x > 5 => "big",
    (1, x) => "small " + to_string(x),
    _ => "other",
  };
  print(r);
  match (9, "x") {
    (9, "y") => print("b"),
    (9, "x") => print("c"),
    _ => print("d"),
  }
}`, 'tuple match with bindings, a guard, a value result and string elements');
});

test('a by-value trait object refusal names the type at the return annotation', opts, () => {
  const path = tempProgram('trait Shape { fn area(&self) -> int32; }\nstruct Sq { s: int32 }\nimpl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }\nfn mk() -> dyn Shape { return Sq { s: 2 }; }\nfn main() { let d = mk(); print(to_string(d.area())); }');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, '--backend=llvm', '--out=' + tempDir()], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  // The refusal is located at the return annotation and names the type, not "(unknown)".
  assert.match(r.stderr, /main\.ruu:4:12: error\[E-BACKEND\]: llvm cannot compile DynType at 4:12: return type this backend cannot represent \(dyn Shape\)/);
});

test('contracts: requires, ensures and old() snapshots run exactly as ruu run runs them', opts, () => {
  sameAll(`
struct Counter { n: int64 }
impl Counter {
  fn bump(&mut self)
    ensure self.n == old(self.n) + 2
  {
    self.n += 2;
  }
}
fn withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
  require amount <= balance
  ensure result == balance - amount
  ensure result >= 0
{
  return balance - amount;
}
fn clamp2(x: int64, lo: int64) -> int64
  require lo >= 0
  ensure result >= lo
{
  if x > 100 { return 100; }
  return x;
}
fn main() {
  print(to_string(withdraw(100, 30)));
  print(to_string(clamp2(5, 1)));
  print(to_string(clamp2(500, 1)));
  var c = Counter { n: 10 };
  c.bump();
  print(to_string(c.n));
}`, 'contracts pass');
});
test('? propagation runs the same exit path as return: ensures, shield wipes and exit frees', opts, () => {
  // An optional `?` propagating none must run the function's ensures (and wipe and free):
  // the ensure here fails on none, so this must trap, not print "survived".
  sameAll(`
fn maybe(fail: bool) -> ?int64 {
  if fail { return none; }
  return 7;
}
fn caller(fail: bool) -> ?int64
  ensure result != none
{
  return maybe(fail)?;
}
fn main() {
  var x = caller(true);
  print("survived");
}`, 'optional ? propagation runs ensures');
  // A Result `?` propagating an Err, same expectation.
  sameAll(`
fn maybe(fail: bool) -> Result<int64> {
  if fail { return Result::Err(StdError { code: "e", message: "boom" }); }
  return Result::Ok(7);
}
fn caller(fail: bool) -> Result<int64>
  ensure match result { Result::Ok(_) => true, Result::Err(_) => false }
{
  let v = maybe(fail)?;
  return Result::Ok(v);
}
fn main() {
  var x = caller(true);
  print("survived");
}`, 'Result ? propagation runs ensures');
});

test('a broken contract traps exactly where ruu run traps', opts, () => {
  sameAll(`
fn withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
  require amount <= balance
  ensure result >= 0
{
  return balance - amount;
}
fn main() {
  print(to_string(withdraw(100, 30)));
  print(to_string(withdraw(100, 0)));
}`, 'require trap');
});
test('a broken postcondition traps exactly where ruu run traps', opts, () => {
  sameAll(`
fn clamp_pos(x: int32) -> int32
  ensure result >= 0
{
  if x > 100 { return 100; }
  return x;
}
fn main() {
  print(to_string(clamp_pos(5)));
  print(to_string(clamp_pos(500)));
  print(to_string(clamp_pos(-3)));
}`, 'ensure trap');
});

test('a Map, StrMap or StrSet prints and compares like the interpreter, alone and inside aggregates', opts, () => {
  // tests/fixtures/std_llvm/map_strset_print.ruu is compared four ways by the std_llvm test; this one checks the IR is emitted.
  const src = 'struct H { m: Map, n: int64 }\nfn main() { let h = H { m: collections::map_new(), n: 1 }; print(to_string(h)); let a = collections::set_new(); print(to_string(a == a)); }';
  const { optimized } = compileFileToIr(tempProgram(src));
  const ir = llvm.emit(optimized).files.find((f) => f.path === 'program.ll').contents;
  assert.match(ir, /@ruu_std_blk_tos/);
  assert.match(ir, /@ruu_std_blk_eq/);
});
