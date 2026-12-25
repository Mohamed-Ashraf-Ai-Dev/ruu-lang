// THE LLVM BACKEND, END TO END: THE STANDARD LIBRARY AND RUNTIME-NATIVE HALF.
//
// This file and tests/backend-llvm.test.js are one suite split in two. A single file that takes long
// enough to hit a timeout returns no verdict, and no verdict cannot be told apart from a hang; the
// split is by what the rows are about, not by line count. This half holds the rows whose subject is a
// std module or a runtime native: crypto::, math::pow_float, the wasm:: framebuffer, the per-target
// img::/text:: archives, shield let, len of a bytes value, and a Map. The other half holds the
// language's own codegen. Together they are the 80 tests the one file had, with the same names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripWarnings } from './strip_warnings.mjs';
import { mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync, readdirSync } from 'node:fs';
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
  // A built artifact cannot carry a compile-time warning and the interpreter now prints one, so
  // the warning blocks come out of both sides. tests/warnings_stripped.test.js is the control for
  // that drop: the reason is still compared, and two different reasons still differ.
  assert.equal(stripWarnings(b.stderr), stripWarnings(a.stderr), `${why ?? ''}: stderr (trap message and position)`);
  assert.equal(b.status, a.status, `${why ?? ''}: exit status`);
}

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
test('a Map, StrMap or StrSet prints and compares like the interpreter, alone and inside aggregates', opts, () => {
  // tests/fixtures/std_llvm/map_strset_print.ruu is compared four ways by the std_llvm test; this one checks the IR is emitted.
  const src = 'struct H { m: Map, n: int64 }\nfn main() { let h = H { m: collections::map_new(), n: 1 }; print(to_string(h)); let a = collections::set_new(); print(to_string(a == a)); }';
  const { optimized } = compileFileToIr(tempProgram(src));
  const ir = llvm.emit(optimized).files.find((f) => f.path === 'program.ll').contents;
  assert.match(ir, /@ruu_std_blk_tos/);
  assert.match(ir, /@ruu_std_blk_eq/);
});
