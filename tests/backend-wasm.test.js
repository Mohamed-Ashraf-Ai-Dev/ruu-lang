import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { fdPow } from '../std/fdpow.js';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-wasm-test-'));
  dirs.push(d);
  return d;
}
// A run that is killed never reaches the after hook, and this file used to leave every directory it
// had made - 2,977 of them on one machine. Directories are now released as soon as the work that
// needs them is done: each test's directories go when that test ends, the sweep releases each
// program's directory before starting the next, and process exit sweeps whatever is left.
function dropTempDir(d) {
  const i = dirs.indexOf(d);
  if (i !== -1) dirs.splice(i, 1);
  rmSync(d, { recursive: true, force: true });
}
let dirMark = 0;
function tempProgram(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}
// node's TAP reporter writes results through a stream that only flushes when the event loop turns.
// Almost every test in this file is synchronous (spawnSync loops), so with no turn between tests the
// whole run's results are held back: the file printed ok 1-3 and then nothing for 14 minutes, and a
// run killed part-way read as three passes. One macrotask between tests lets each line out.
test.beforeEach(async () => {
  await new Promise((r) => setImmediate(r));
  dirMark = dirs.length;
});
test.afterEach(() => { while (dirs.length > dirMark) dropTempDir(dirs[dirs.length - 1]); });
test.after(() => {
  for (const d of [...dirs]) dropTempDir(d);
  // Written straight to fd 1, bypassing the reporter's queue: a run whose output lacks this line did
  // not reach the end of the file, whatever its pass lines say.
  writeFileSync(1, '# RUU-RUN-COMPLETE backend-wasm.test.js\n');
});
process.on('exit', () => { for (const d of [...dirs]) { try { rmSync(d, { recursive: true, force: true }); } catch {} } });

const wasm = getBackend('wasm');
const toolchain = wasm.available();
const opts = toolchain.ok ? {} : { skip: `wasm backend unavailable: ${toolchain.reason}` };

test('the wasm backend reports itself and the artifact is ll + wasm + harness', () => {
  assert.equal(wasm.id, 'wasm');
  assert.equal(wasm.status, 'works');
  if (!toolchain.ok) return;
  const path = tempProgram('fn main() { print("hi"); }');
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized);
  assert.deepEqual(artifact.files.map((f) => f.path), ['program.ll', 'program.wasm', 'program.mjs']);
  assert.equal(artifact.entry, 'program.mjs');
});

test('export fn builds a reactor: exports stay callable after main, scalars convert, state persists', opts, async () => {
  const path = tempProgram(`export fn add(a: int32, b: int32) -> int32 { return a + b; }
export fn scale(x: float64, k: uint32) -> float64 { return x * (k as float64); }
export fn inc() { wasm::state_set_i(0, wasm::state_i(0) + 1); }
export fn count() -> int64 { return wasm::state_i(0); }
export fn neg(b: bool) -> bool { return !b; }
fn main() { print("init"); wasm::fb_init(4, 4); }
`);
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized);
  const bytes = artifact.files.find((f) => f.path === 'program.wasm').contents;
  const { WASI } = await import('node:wasi');
  const wasi = new WASI({ version: 'preview1', args: [], env: {}, returnOnExit: true });
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi.wasiImport });
  assert.ok(!instance.exports._start, 'a reactor has no _start');
  wasi.initialize(instance);
  const e = instance.exports;
  for (const n of ['memory', 'add', 'scale', 'inc', 'count', 'neg', 'ruu_main', 'ruu_fb_ptr', 'ruu_fb_width', 'ruu_fb_height']) assert.ok(n in e, n);
  assert.equal(e.ruu_main(), 0);
  assert.equal(e.ruu_fb_width(), 4);
  assert.equal(e.ruu_fb_height(), 4);
  assert.equal(e.add(-5, 2), -3);
  assert.equal(e.scale(1.5, 4), 6);
  assert.equal(e.neg(0), 1);
  assert.equal(e.neg(1), 0);
  e.inc(); e.inc();
  assert.equal(e.count(), 2n);
  // The page needs the framebuffer to lie inside linear memory.
  assert.ok(e.ruu_fb_ptr() + 4 * 4 * 4 <= e.memory.buffer.byteLength);
});

test('export fn: only scalar signatures, only on the wasm backend, with a located refusal otherwise', opts, () => {
  const bad = tempProgram('export fn bad(s: string) -> int32 { return 1; }\nfn main() {}\n');
  assert.throws(() => wasm.emit(compileFileToIr(bad).optimized), /export fn 'bad': parameter 's' must be int32, uint32, bool, int64 or float64/);
  const ok = tempProgram('export fn f(a: int32) -> int32 { return a; }\nfn main() {}\n');
  const llvm = getBackend('llvm');
  if (llvm.available().ok) assert.throws(() => llvm.emit(compileFileToIr(ok).optimized), /export fn 'f' is for the wasm backend/);
});

test('--target=html: one self-contained page whose shim runs the embedded wasm (stdin, stderr, exit code, fresh instance)', opts, async () => {
  const path = tempProgram('fn main() {\n  match io::read_all() {\n    Ok(t) => { print("got:" + t); }\n    Err(e) => { io::eprint_line("bad"); }\n  }\n  io::eprint_line("oops");\n  let x: int64 = 5;\n  let z: int64 = x - 5;\n  print(to_string(10 / z));\n}\n');
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized, { target: 'html' });
  assert.deepEqual(artifact.files.map((f) => f.path), ['program.html']);
  const html = artifact.files[0].contents;
  const m = /const WASM_B64 = "([A-Za-z0-9+\/=]+)";/.exec(html);
  assert.ok(m, 'the page embeds the module as base64');
  assert.equal(Buffer.from(m[1], 'base64').subarray(0, 4).toString('latin1'), '\0asm');
  // Run the page script against a stub DOM: a fresh instance per click.
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  const els = {};
  const mk = (id) => (els[id] ??= { id, value: '', textContent: '', disabled: false, className: '', children: [], appendChild(c) { this.children.push(c); }, set _t(v) {}, addEventListener(ev, fn) { this.onclick = fn; } });
  // The page reports readiness on document.body.dataset, so the stub document needs a body with a
  // dataset. Without one the shim throws on its first statement and the run never appends anything.
  const doc = { body: { dataset: {} }, getElementById: mk, createElement: () => ({ className: '', textContent: '' }), createTextNode: (t) => ({ className: '', textContent: t }) };
  const ctx = vm.createContext({ document: doc, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), TextEncoder, TextDecoder, WebAssembly, crypto: globalThis.crypto, performance, console });
  vm.runInContext(script, ctx);
  for (const id of ['out', 'status', 'run', 'args', 'input']) mk(id);
  const runClick = async () => {
    els.out.children = [];
    els.input.value = 'hello';
    els.args.value = '';
    els.run.onclick();
    // The marker is cleared before the first await, so this reads the page's own in-flight state.
    const readyWhileStarting = doc.body.dataset.ready;
    for (let i = 0; i < 200 && els.run.disabled; i++) await new Promise((r) => setTimeout(r, 25));
    return { out: els.out.children.map((c) => (c.className === 'err' ? '[e]' : '') + c.textContent).join(''), status: els.status.textContent, readyWhileStarting, ready: doc.body.dataset.ready };
  };
  const r1 = await runClick();
  const r2 = await runClick();
  assert.ok(r1.out.startsWith('got:hello\n[e]oops[e]\n[e]'), r1.out);
  assert.match(r1.out.replaceAll('[e]', ''), /runtime error \[divzero\] division by zero/);
  assert.equal(r1.status, 'exit code 1');
  // The page's readiness contract, checked rather than tolerated: cleared while the run is in
  // flight and set once the program has run and its page is in the document.
  assert.equal(r1.readyWhileStarting, undefined, 'the ready marker is cleared while the run is in flight');
  assert.equal(r1.ready, '1', 'the page reports when the app has run');
  assert.deepEqual(r2, r1);
  // The llvm-only targets stay with the llvm backend.
  assert.throws(() => wasm.emit(optimized, { target: 'x86_64-windows' }), /belongs to --backend=llvm/);
});

test('--target=html: output that never reaches the box is reported as lost, not as a silent program', opts, async () => {
  // The page writes its boot record into an empty box only when the run did not finish cleanly or
  // when emit() delivered characters that the box never received. That second branch is the one
  // that only fires when something is actually broken, so it is exercised here by a stub box that
  // drops every appended node: the program prints, the box stays empty, and the page has to say so.
  const path = tempProgram('fn main() { print("hello"); }\n');
  const { optimized } = compileFileToIr(path);
  const html = wasm.emit(optimized, { target: 'html' }).files[0].contents;
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  const runPage = async (swallow) => {
    const els = {};
    // textContent has to behave like a real DOM's: it reads back the appended text nodes, and an
    // assignment replaces them. A stub that leaves it empty while children are present would make
    // every run look like lost output.
    const mk = (id) => (els[id] ??= {
      id, value: '', disabled: false, className: '', children: [],
      get textContent() { return this.children.map((c) => c.textContent).join(''); },
      // Assignment replaces the children, as it does in a real DOM, so a clear before a run does
      // not leave a stale value behind for the next read.
      set textContent(v) { this.children = v === '' ? [] : [{ className: '', textContent: v }]; },
      appendChild(c) { if (!swallow) this.children.push(c); },
      addEventListener(ev, fn) { this.onclick = fn; },
    });
    const doc = { body: { dataset: {} }, getElementById: mk, createElement: () => ({ className: '', textContent: '' }), createTextNode: (t) => ({ className: '', textContent: t }) };
    const ctx = vm.createContext({ document: doc, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), TextEncoder, TextDecoder, WebAssembly, crypto: globalThis.crypto, performance, console });
    vm.runInContext(script, ctx);
    for (const id of ['out', 'status', 'run', 'args', 'input']) mk(id);
    els.input.value = '';
    els.args.value = '';
    els.run.onclick();
    for (let i = 0; i < 200 && els.run.disabled; i++) await new Promise((r) => setTimeout(r, 25));
    const text = els.out.textContent || els.out.children.map((c) => c.textContent).join('');
    return { text, status: els.status.textContent };
  };
  const healthy = await runPage(false);
  assert.equal(healthy.text, 'hello\n', 'a run that printed keeps its output and gets no record written over it');
  assert.doesNotMatch(healthy.text, /output was lost/);
  const lost = await runPage(true);
  assert.match(lost.text, /^output was lost: (\d+) chars emitted, box empty; boot record: /, lost.text);
  const n = Number(/^output was lost: (\d+) chars emitted/.exec(lost.text)[1]);
  assert.ok(n > 0, 'the count is the characters the program emitted');
  assert.equal(n, healthy.text.length, 'the count matches what the same program put in the box when the box worked');
  assert.match(lost.text, /run-finished: exit 0/, 'the record still shows how far the run got');
});

// A program compiled to wasm and run under node:wasi must print, trap and exit exactly
// like ruu run: stdout, stderr (trap message and file:line:col) and exit status.
function sameAsRun(src, why) {
  const path = tempProgram(src);
  // The interpreter is asked for a quiet run. An unused-binding warning is a fact about the SOURCE,
  // and the compiled binary never carries it: comparing it here fails on the checker's message
  // rather than on the program's behaviour, which is the only thing this function is about. The
  // trap message, its file:line:col and the exit status are still compared byte for byte.
  const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', '--no-warn', path], { encoding: 'utf8' });
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const b = spawnSync(process.execPath, ['--no-warnings', join(dir, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(b.stdout, a.stdout, `${why}: stdout`);
  assert.equal(b.stderr, a.stderr, `${why}: stderr`);
  assert.equal(b.status, a.status, `${why}: exit status`);
}

test('fib.ruu: wasm matches ruu run', opts, () => {
  const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', 'examples/fib.ruu'], { encoding: 'utf8' });
  const { optimized } = compileFileToIr('examples/fib.ruu');
  const artifact = wasm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const b = spawnSync(process.execPath, ['--no-warnings', join(dir, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(b.stdout, a.stdout);
  assert.equal(b.status, a.status);
});

test('checked arithmetic traps identically on wasm', opts, () => {
  sameAsRun('fn main() { let big: int32 = 2147483647; print(to_string(big + 1)); }', 'overflow trap');
  // An unsigned underflow names the mathematical value (-12), not the wrapped 128-bit
  // pattern (2^128-12), on every unsigned width.
  for (const [ty, a, b] of [['uint8', 2, 14], ['uint16', 2, 300], ['uint32', 7, 100000], ['uint64', 2, 14]]) {
    sameAsRun(`fn sub(x: ${ty}, y: ${ty}) -> ${ty} { return x - y; }\nfn main() { print(to_string(sub(${a}, ${b}))); }`, `${ty} underflow`);
  }
  sameAsRun('fn add(x: uint8, y: uint8) -> uint8 { return x + y; }\nfn main() { print(to_string(add(200, 200))); }', 'uint8 over the top');
  sameAsRun('fn mul(x: uint64, y: uint64) -> uint64 { return x * y; }\nfn main() { print(to_string(mul(18446744073709551615, 18446744073709551615))); }', 'uint64 product names the mathematical value');
});

test('structs, enums and tuples survive the wasm target (32-bit malloc path)', opts, () => {
  sameAsRun(`
struct P { x: int32 }
enum E { A(int32), B }
fn main() {
  var p = P { x: 1 };
  let q = p;
  p.x = 10;
  print(to_string(q.x));
  var a = [1, 2, 3];
  let b = a;
  a[0] = 9;
  print(to_string(b));
  print(to_string(match E::A(41) { E::A(v) => v + 1, E::B => 0 }));
  print(to_string((3, "three")));
}`, 'aggregates on wasm');
});

test('decimals match on wasm, including div_round', opts, () => {
  sameAsRun(`
fn dr(a: decimal, b: decimal, s: uint32, mo: string) -> decimal {
  return div_round(a, b, s, mo);
}
fn main() {
  print(to_string(0.1d + 0.2d == 0.3d));
  print(to_string(12.50d * 0.5d));
  print(to_string(dr(10d, 3d, 2, "half_up")));
}`, 'decimals on wasm');
});

test('floats match on wasm, including special values and float32 rounding', opts, () => {
  sameAsRun(`
fn show(v: float64) {
  print(to_string(v));
}
fn main() {
  print(to_string(0.1 + 0.2));
  show(0.0 / 0.0);
  show(1.0 / 0.0);
  show(-0.0);
  show(1e21);
  let a: float32 = 0.1;
  print(to_string(a + 0.2));
  print(to_string(7.9 as int64));
}`, 'floats on wasm');
});

test('optionals match on wasm: ?? and ?T returns', opts, () => {
  sameAsRun(`fn f(x: int32) -> ?int32 { if x > 0 { return x; } return none; }
fn main() {
  print(to_string(f(5) ?? 99));
  print(to_string(f(0 - 3) ?? 99));
}`, 'optional return plus ??');
  sameAsRun(`fn main() {
  var xs: Vec<int32> = Vec::new();
  print(to_string(xs.get(0) ?? 41));
  xs.push(5);
  print(to_string(xs.get(3) ?? xs.get(0) ?? 77));
}`, '?? over Vec optionals, chained');
});

test('? and ?. match on wasm', opts, () => {
  sameAsRun(`fn half(x: int32) -> ?int32 { if x % 2 != 0 { return none; } return x / 2; }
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
  sameAsRun(`struct Rect { w: int32, h: int32, invariant w > 0 && h > 0 }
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

test('atomic blocks commit, roll back invisibly on trap, and run branch-tail effects', opts, () => {
  sameAsRun(`fn main() {
  var total: int64 = 0;
  for i in 0..5 {
    if i % 2 == 0 {
      atomic {
        total += 10;
      }
    }
  }
  print(to_string(total));
  atomic {
    total += 1;
    let z: int64 = total - 31;
    print(to_string(100 / z));
  }
  print("unreachable");
}`, 'atomic commits in the loop, then the trap lands where ruu run traps');
});

test('shield let: wiped at every scope exit, kept when returned, parity with ruu run', opts, () => {
  sameAsRun(`fn make() -> secret {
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

test('a refusal from the shared lowering names wasm, not llvm', opts, () => {
  const path = tempProgram('trait Shape { fn area(&self) -> int32; }\nstruct Sq { s: int32 }\nimpl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }\nfn mk() -> dyn Shape { return Sq { s: 2 }; }\nfn main() { let d = mk(); print(to_string(d.area())); }');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, '--backend=wasm', '--out=' + tempDir()], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /main\.ruu:4:12: error\[E-BACKEND\]: wasm cannot compile DynType at 4:12: return type this backend cannot represent \(dyn Shape\)/);
});

test('crypto::sha512: empty, single-block, padding-boundary and multi-block inputs match ruu run on wasm32', opts, () => {
  sameAsRun(`fn main() {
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

test('crypto::hmac_sha256: short/exact/long keys, empty inputs and secret keys match ruu run on wasm32', opts, () => {
  sameAsRun(`fn h(k: &secret, m: string) -> string {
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
  sameAsRun(`fn kdf(pw_hex: string, salt_hex: string, t: uint32, m: uint32, p: uint32, n: uint32) -> string {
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
  sameAsRun(bad('73616c74', 1, 8, 1, 32), 'salt shorter than 8 bytes');
  sameAsRun(bad('73616c743030303030303030', 0, 8, 1, 32), 'zero passes');
  sameAsRun(bad('73616c743030303030303030', 1, 8, 0, 32), 'zero lanes');
  sameAsRun(bad('73616c743030303030303030', 1, 4, 1, 32), 'memory below 8 * lanes');
  sameAsRun(bad('73616c743030303030303030', 1, 8, 1, 2), 'tag shorter than 4');
  sameAsRun(bad('73616c743030303030303030', 1, 8, 1, 2000), 'tag longer than 1024');
});


test('crypto::sha3_256: empty, rate-boundary (135/136/137) and multi-block inputs match ruu run', opts, () => {
  sameAsRun(`fn rep(c: string, n: int32) -> string {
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
  sameAsRun(`fn rep(c: string, n: int32) -> string {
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
  sameAsRun(`fn main() {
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
  sameAsRun(`fn find(v: int64) -> ?int64 {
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
  sameAsRun(`enum Shape { Circle(int64), Rect(int64, int64), Dot }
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
  sameAsRun(`fn check(name: string, ok: bool) -> int32 {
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
  sameAsRun(`fn main() {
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
  sameAsRun(`fn main() { wasm::fb_set(1, 1, 5); print("after"); }
`, 'fb_set before fb_init traps');
  sameAsRun(`fn main() {
  wasm::fb_init(2, 2);
  print("a");
  wasm::state_set_i(4096, 1);
}
`, 'state slot out of range traps');
});

test('wasm heap: many allocations, growth and reuse match ruu run (map, string append, vec growth, strings in a vec)', opts, () => {
  sameAsRun(`fn main() {
  var m = collections::map_new();
  var i: int64 = 0;
  while i < 30000 {
    m = collections::map_set(m, "key{i}", i * 3);
    i += 1;
  }
  var s = "";
  var j: int32 = 0;
  while j < 3000 {
    s += "x";
    j += 1;
  }
  var v: Vec<int64> = Vec::new();
  var k: int64 = 0;
  while k < 300000 {
    v.push(300000 - k);
    k += 1;
  }
  var words: Vec<string> = Vec::new();
  var w: int32 = 0;
  while w < 20000 {
    words.push("word{w}-" + to_string(w * 7));
    w += 1;
  }
  print("{collections::map_len(m)} {len(s)} {v.len()} {v[0]} {words.len()} {words[19999]}");
}
`, 'heap growth');
});

test('Vec of tuples as a return type and a parameter, and a unit if ending a loop body in a value function', opts, () => {
  sameAsRun(`fn top(pairs_in: Vec<(string, int64)>, limit: uint64) -> Vec<(string, int64)> {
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
  sameAsRun(`fn count(text: string) -> uint64 {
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
  sameAsRun(`fn show(k: &secret, n: bytes, pt: string, aad: string) {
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
  sameAsRun(k('0011', '00'.repeat(12)), 'short key');
  sameAsRun(k(key32, '0011'), 'short nonce');
  sameAsRun('fn main() { print(to_string(len(crypto::random_bytes(70000)))); }', 'random length');
});

test('crypto::aes_gcm_seal/aes_gcm_open: block boundaries, AAD, tag failures, short input, and key/nonce traps match ruu run', opts, () => {
  sameAsRun(`fn show(k: &secret, n: bytes, pt: string, aad: string) {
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
  sameAsRun(t('0011', '00'.repeat(12)), 'aes short key');
  sameAsRun(t('00'.repeat(32), '0011'), 'aes short nonce');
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
  sameAsRun(`fn main() {\n${body}\n}\n`, 'pow_float random');
  const one = (b, e) => `fn main() { print(to_string(math::pow_float(${b}, ${e}))); }`;
  sameAsRun(one('1e300', '2.0'), 'pow overflow');
  sameAsRun(one('0.0', '-1.0'), 'pow zero negative');
  sameAsRun(one('-8.0', '0.5'), 'pow negative root');
  sameAsRun(one('2.0', '-1075.0'), 'pow tiny underflow to zero');
});

test('len of a bytes value', opts, () => {
  sameAsRun('fn main() { print(to_string(len(crypto::utf8("héllo")))); print(to_string(len(crypto::from_hex("")))); }', 'len bytes');
});

test('generic functions, generic methods and generic enums match ruu run on wasm32', opts, () => {
  sameAsRun(`trait Describe { fn describe(&self) -> string; }
impl Describe for int32 { fn describe(&self) -> string { return "int " + to_string(*self); } }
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
fn show<T: Describe>(x: &T) -> string { return x.describe(); }
fn main() {
  print(to_string(largest(1, 3)));
  print(largest("a", "b"));
  let none_int: Opt<int32> = Opt::Nothing;
  print(to_string(none_int.or(2)));
  print(show(&7));
  let p = Pair::new(1, "x").swap();
  print(p.a);
  print(to_string(p.b));
}`, 'generics on wasm32');
});

test('128-bit integers: arithmetic, min literal, casts and traps on wasm32', opts, () => {
  sameAsRun(`fn main() {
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
  let x: int128 = 1;
  print(to_string(x << 100));
  var v: int128 = 1000000000000000000000000;
  v += 7;
  v *= 3;
  v -= 21;
  v /= 3;
  print(to_string(v));
  print(to_string(1.5e30 as int128));
}`, 'int128 on wasm32');
  sameAsRun('fn main() { let m: int128 = 170141183460469231731687303715884105727; print(to_string(m + 1)); }', 'int128 overflow trap');
  sameAsRun('fn main() { let u: uint128 = 5; print(to_string(u - 12)); }', 'uint128 underflow trap');
  sameAsRun('fn main() { let x: int128 = 1; print(to_string(x << 128)); }', 'shift out of range trap');
});

test('? on a Result propagates Err unchanged and unwraps Ok, exactly as ruu run', opts, () => {
  sameAsRun(`fn parse2(a: string, b: string) -> Result<int64> {
  let x = string::parse_int(a)?;
  let y = string::parse_int(b)?;
  return Result::Ok(x + y);
}
fn main() {
  match parse2("20", "22") { Ok(n) => { print(to_string(n)); } Err(e) => { print(e.code); } }
  match parse2("20", "zz") { Ok(n) => { print(to_string(n)); } Err(e) => { print("err " + e.code); } }
}`, '? on Result: Ok unwraps, Err propagates with its payload readable');
});

test('optional calls: ?. skips none and its arguments, re-boxes plain results', opts, () => {
  sameAsRun(`struct P { x: int32 }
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
  sameAsRun(`struct P { x: int32 }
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
  sameAsRun(`struct P { x: int32 }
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
  sameAsRun(`fn main() {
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
  sameAsRun(`fn main() {
  let e: ?int64 = 7;
  let t: (?int64, string) = (e, "x");
  print(to_string(t.0 ?? 3));
}`, 'folded optional into a tuple field');
  sameAsRun(`struct S { b: ?int64 }
fn main() {
  let e: ?int64 = 4;
  let s = S { b: e };
  print(to_string(s.b ?? 9));
  var q = S { b: none };
  q.b = 5;
  print(to_string(q.b ?? -1));
}`, 'folded optional into a struct field, and struct field assignment');
  sameAsRun(`fn main() {
  var xs: Vec<?(int32, string)> = Vec::new();
  xs.push((3, "a"));
  xs.push(none);
  print(to_string(xs[0]?.0 ?? 1));
  print(to_string(xs[1]?.0 ?? 2));
}`, 'Vec of optional tuples, field read through ?.');
  sameAsRun(`enum E { N(?int64), S(string) }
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
  sameAsRun(`fn inside(x: int32) -> ?int32 {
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
  sameAsRun(`enum E { A, B(int32) }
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
  sameAsRun(`fn first_pair(limit: int32) -> int32 {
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
  sameAsRun(`fn clamp(x: int32) -> int32 {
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
  sameAsRun(`fn main() {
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
  sameAsRun(`fn pick(b: bool) -> string { if b { return "y"; } return "n"; }
fn main() {
  print("picked {pick(true)} and {pick(false)}");
}`, 'interpolation around a function call');
});

test('closures: captures, returned closures, higher-order functions, fn-typed params', opts, () => {
  sameAsRun(`fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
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
  sameAsRun(`fn compose(f: fn(int32) -> int32, g: fn(int32) -> int32) -> fn(int32) -> int32 {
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
  sameAsRun(`fn main() {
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
  sameAsRun(`fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
fn main() {
  let d = 0;
  let g = |x: int32| x / d;
  print(to_string(apply(|x: int32| x + 1, 1)));
  print(to_string(apply(g, 5)));
}`, 'a trap inside a closure reports the operation position');
});

test('trait objects: &dyn and &mut dyn dispatch on wasm32 (pointer-sized vtable stride)', opts, () => {
  sameAsRun(`trait Shape {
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
}`, 'impl and default dispatch');
  sameAsRun(`trait Shape {
  fn area(&self) -> int32;
  fn describe(&self) -> string { return "area=" + to_string(self.area()); }
}
struct Sq { s: int32 }
impl Shape for Sq { fn area(&self) -> int32 { return self.s * self.s; } }
fn show(s: &dyn Shape) -> string { return s.describe(); }
fn main() {
  print(show(&Sq { s: 4 }));
}`, 'a default body dispatches back through the vtable');
});

test('trait objects by value survive the wasm target', opts, () => {
  sameAsRun(`trait Shape {
  fn area(&self) -> float64;
  fn name(&self) -> string { return "shape"; }
}
struct Sq { s: float64 }
struct Rc { w: float64, h: float64 }
impl Shape for Sq { fn area(&self) -> float64 { return self.s * self.s; } fn name(&self) -> string { return "sq"; } }
impl Shape for Rc { fn area(&self) -> float64 { return self.w * self.h; } }
fn describe(s: &Shape) -> string { return s.name() + " " + to_string(s.area()); }
fn main() {
  let a: Shape = Sq { s: 2.0 };
  let b: dyn Shape = Rc { w: 2.0, h: 3.0 };
  print(describe(&a));
  print(describe(&b));
  var shapes: Vec<Shape> = Vec::new();
  shapes.push(Sq { s: 3.0 });
  shapes.push(Rc { w: 1.0, h: 4.0 });
  var total = 0.0;
  for s in shapes { total += s.area(); }
  print(to_string(total));
}`, 'by-value trait objects, Vec<Shape>, dispatch on wasm32');
});

test('trait objects in aggregates survive the wasm target', opts, () => {
  sameAsRun(`trait Animal { fn noise(&self) -> string; }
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
  print(q.a.noise());
}`, 'dyn fields and replacement on wasm32');
  sameAsRun(`trait Named { fn name(&self) -> string; }
struct P { x: int32 }
impl Named for P { fn name(&self) -> string { return "pee"; } }
fn main() {
  let r: P = P { x: 3 };
  let o: ?&dyn Named = &r;
  print(o?.name() ?? "none");
  var m: ?&dyn Named = none;
  print(m?.name() ?? "none");
}`, '?. on an optional &dyn on wasm32');
});

test('match on a tuple: literals, wildcards, bindings, guards', opts, () => {
  sameAsRun(`fn classify(t: (int32, int32)) -> string {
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
  sameAsRun(`fn main() {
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

test('contracts: requires, ensures and old() snapshots run exactly as ruu run runs them', opts, () => {
  sameAsRun(`struct Counter { n: int64 }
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
{
  return balance - amount;
}
fn main() {
  print(to_string(withdraw(100, 30)));
  var c = Counter { n: 10 };
  c.bump();
  print(to_string(c.n));
  print(to_string(withdraw(100, 0)));
}`, 'contracts pass, then a broken require traps where ruu run traps');
});

test('wasm: a 20 MB stdin is read whole, and an oversize width is a clean trap, never a crash', opts, () => {
  const path = tempProgram('fn main() {\n  match io::read_all() {\n    Ok(s) => print(to_string(string::byte_len(s))),\n    Err(err) => print("err"),\n  }\n}\n');
  const { optimized } = compileFileToIr(path);
  const artifact = wasm.emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const input = Buffer.alloc(20000000, 97);
  // The child's own result goes into every message: an assertion on stdout first used to hide a
  // null status, a signal or a stderr line, which is the difference between "the program printed
  // the wrong thing" and "the program never ran".
  const describe = (r) => `status=${r.status} signal=${r.signal} error=${r.error ? r.error.code ?? r.error.message : 'none'}`
    + ` stdout_bytes=${Buffer.byteLength(r.stdout ?? '')} stdout_head=${JSON.stringify((r.stdout ?? '').slice(0, 40))}`
    + ` stderr=${JSON.stringify((r.stderr ?? '').slice(0, 400))}`;
  for (let i = 0; i < 3; i++) {
    const r = spawnSync(process.execPath, ['--no-warnings', join(dir, 'program.mjs')], { input, encoding: 'utf8', maxBuffer: 1 << 26 });
    // A second data point on the same runner, only when the first one is wrong: the same program
    // reading a 1 MB stdin. Working small and failing big points at the 20 MB read (memory or the
    // stdin pipe); failing at both points at stdin never reaching the child at all.
    const probe = r.stdout === '20000000\n' ? '' : ' | 1 MB stdin: ' + describe(spawnSync(process.execPath, ['--no-warnings', join(dir, 'program.mjs')], { input: Buffer.alloc(1 << 20, 97), encoding: 'utf8', maxBuffer: 1 << 26 }));
    assert.equal(r.status, 0, `run ${i}: the child must exit 0 - ${describe(r)}${probe}`);
    assert.equal(r.signal, null, `run ${i}: the child must not be killed by a signal - ${describe(r)}${probe}`);
    assert.equal(r.stdout, '20000000\n', `run ${i}: stdout must be the byte count - ${describe(r)}${probe}`);
  }
  sameAsRun('fn main() {\n  print("before");\n  print(string::pad_left("x", 30000000, "a"));\n}\n', 'pad_left past the cap');
  sameAsRun('fn main() {\n  print("before");\n  print(string::format_int(5, 20000000));\n}\n', 'format_int past the cap');
});

test('the generated wasm harnesses never print the WASI ExperimentalWarning', () => {
  // The harness is copied verbatim into the build output: it must not import node:wasi
  // statically (the warning fires on import), and it must filter the warning around the
  // dynamic import instead.
  const src = readFileSync(new URL('../compiler/backend/wasm.js', import.meta.url), 'utf8');
  assert.equal((src.match(/import \{ WASI \} from 'node:wasi';/g) ?? []).length, 0, 'no static node:wasi import may remain in a harness');
  assert.equal((src.match(/process\.emitWarning = \(warning, \.\.\.args\)/g) ?? []).length, 3, 'all three harnesses filter the warning');
});

test('the WASI warning filter itself works on this node', () => {
  const dir = tempDir();
  const p = join(dir, 'harness.mjs');
  writeFileSync(p, `const orig = process.emitWarning;
process.emitWarning = (warning, ...args) => { if (!String(warning).includes('WASI')) orig(warning, ...args); };
const { WASI } = await import('node:wasi');
process.emitWarning = orig;
console.log('loaded');
`);
  const r = spawnSync(process.execPath, [p], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /loaded/);
  assert.doesNotMatch(r.stderr, /ExperimentalWarning/);
});

// THE "NAMES THE BUILT BACKEND, NOT THE OTHER ONE" PROPERTY IS GONE WITH ITS LAST USER. It existed
// because the shared C runtime trapped with a message naming a backend, and the C runtime text is one
// file serving llvm and wasm (compiler/backend/llvm.js), so the name had to be passed in - the wasm
// backend prepended `#define RUU_BACKEND_NAME "wasm"` and the runtime defaulted it to "llvm". SPEC
// S2.7 moved the NUL refusal from a trap to an Err, and the message is the language's rule rather
// than the machine's, so nothing in the runtime names a backend any more: the macro had no user and
// both the default and the prepend are deleted. The test below is the claim that survived, and it is
// the stronger one - the message names NO backend, so it cannot name the wrong one.
test('fs::read_text refuses a NUL with an Err that names no backend, on wasm', opts, () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'nul.txt'), Buffer.from([0x61, 0x00, 0x62]));
  const path = join(dir, 'main.ruu');
  writeFileSync(path, 'fn main() {\n  match fs::read_text("nul.txt") {\n    Result::Ok(s) => print(to_string(string::byte_len(s))),\n    Result::Err(e) => print(core::error_message(e))\n  }\n}');
  const out = tempDir();
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', path, '--backend=wasm', '--out=' + out], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
  // THIS TEST USED TO REQUIRE A TRAP. It asserted that the shared C runtime's trap named wasm rather
  // than llvm, which was the right question while the door trapped. SPEC S2.7 moved the refusal to an
  // Err - data that arrived from outside is something a program handles, and every door at this
  // boundary already returns a Result - and the message is the language's rule rather than the
  // machine's, so it names no backend at all. That is the stronger claim and it is the one asserted
  // now: the program exits 0 with the Err, and neither backend is named anywhere in its output.
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fs::read_text: a string is UTF-8 text and holds no U\+0000; bytes is the type that can hold one - read the file with fs::read_bytes/);
  assert.doesNotMatch(r.stdout + r.stderr, /llvm backend|wasm backend/);
});
