import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const zigPath = llvmInternals.findZig();
const opts = { skip: !zigPath && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-cabi-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, ...o });
const ruu = (...args) => run(process.execPath, ['bin/ruu.js', ...args]);
function lib(name, target) {
  const o = join(dir, `${name}.o`), a = join(dir, `lib${name}.a`);
  // zig cc compiles C in Debug mode with UBSan, and there is no UBSan runtime for the Android
  // target, so the documented command in docs/C_ABI.md carries -fno-sanitize=undefined.
  const cc = run(zigPath, ['cc', ...(target ? ['-target', target] : []), '-fno-sanitize=undefined', '-c', 'examples/c_abi/mylib.c', '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  const ar = run(zigPath, ['ar', 'rcs', a, o]);
  assert.equal(ar.status, 0, ar.stderr);
  return a;
}
const DEMO = 'examples/c_abi/mylib_demo.ruu';
const EXPECT = ['42', '-3', '9000000000', '44', '300', '4294967295', '18446744073709551615', '25.0', '2.5', 'true false', '6795', '11', ''].join('\n');
test('extern "C": scalars, narrow ints, floats, bool, string (ptr,len) and unit match the C library', opts, () => {
  const out = join(dir, 'demo');
  const b = ruu('build', DEMO, '--backend=llvm', `--link=${lib('mylib')}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /linked C libraries .*libmylib\.a/);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECT);
});
test('extern "C": a bool that is not 0 or 1 traps at the call site', opts, () => {
  const f = join(dir, 'badbool.ruu');
  writeFileSync(f, 'extern "C" fn mylib_bad_bool() -> bool;\nfn main() { unsafe { print("{mylib_bad_bool()}"); } }\n');
  const out = join(dir, 'badbool');
  assert.equal(ruu('build', f, '--backend=llvm', `--link=${lib('mylib')}`, `--out=${out}`).status, 0);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /badbool\.ruu:2:\d+: runtime error \[extern\] a C function returned a bool that is neither 0 nor 1/);
});
test('extern "C": scalar structs cross by value in both size classes', opts, () => {
  const c = join(dir, 'stlib.c');
  writeFileSync(c, '#include <stdint.h>\n' +
    'struct Point { int64_t x; int64_t y; };\n' +
    'struct Mixed { int32_t a; int64_t b; uint8_t c; float d; double e; };\n' +
    'int64_t dot(struct Point p, struct Point q) { return p.x * q.x + p.y * q.y; }\n' +
    'struct Point pmake(int64_t x, int64_t y) { struct Point p = { x * 2, y + 1 }; return p; }\n' +
    'struct Mixed bump(struct Mixed m) { m.a += 1; m.b += 10; m.c += 1; m.d += 0.5f; m.e += 0.25; return m; }\n' +
    'double score(struct Mixed m) { return m.a + m.b + m.c + m.d + m.e; }\n');
  const o = join(dir, 'stlib.o'), a = join(dir, 'libstlib.a');
  assert.equal(run(zigPath, ['cc', '-c', c, '-o', o]).status, 0);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  const f = join(dir, 'structs.ruu');
  writeFileSync(f,
    'struct Point { x: int64, y: int64 }\n' +
    'struct Mixed { a: int32, b: int64, c: uint8, d: float32, e: float64 }\n' +
    'extern "C" fn dot(p: Point, q: Point) -> int64;\n' +
    'extern "C" fn pmake(x: int64, y: int64) -> Point;\n' +
    'extern "C" fn bump(m: Mixed) -> Mixed;\n' +
    'extern "C" fn score(m: Mixed) -> float64;\n' +
    'fn main() {\n' +
    '  unsafe {\n' +
    '    print("{dot(Point { x: 3, y: 4 }, Point { x: 5, y: 6 })}");\n' +
    '    let p = pmake(10, 20);\n' +
    '    print("{p.x}"); print("{p.y}");\n' +
    '    let m = Mixed { a: 1, b: 2, c: 3, d: 0.5, e: 0.25 };\n' +
    '    print("{score(m)}");\n' +
    '    let n = bump(m);\n' +
    '    print("{n.a}"); print("{n.b}"); print("{n.c}"); print("{n.d}"); print("{n.e}");\n' +
    '  }\n' +
    '}\n');
  const out = join(dir, 'structs');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, ['39', '20', '21', '6.75', '2', '12', '4', '1.0', '0.5'].join('\n') + '\n');
});
test('extern "C": bad values from C are located traps, and callback strings are owned copies', opts, () => {
  const c = join(dir, 'hostile.c');
  writeFileSync(c, '#include <stdint.h>\n' +
    'struct Flagged { uint8_t ok; int64_t v; };\n' +
    'struct FlaggedWide { uint8_t ok; double x, y, z; };\n' +
    'void cb_raw(int64_t (*cb)(const char*, int64_t)) { static const char raw[3] = {\'x\',\'y\',\'z\'}; cb(raw, 3); }\n' +
    'void cb_bool2(void (*cb)(uint8_t)) { cb(2); }\n' +
    'void cb_nul(void (*cb)(const char*, int64_t)) { static const char b[3] = {\'a\', 0, \'b\'}; cb(b, 3); }\n' +
    'void cb_nullp(void (*cb)(const char*, int64_t)) { cb((const char*)0, 3); }\n' +
    'struct Flagged flagged_ok(void) { struct Flagged f = { 1, 42 }; return f; }\n' +
    'struct Flagged flagged_bad(void) { struct Flagged f = { 2, 5 }; return f; }\n' +
    'struct FlaggedWide flaggedw_bad(void) { struct FlaggedWide f = { 3, 1, 2, 3 }; return f; }\n' +
    '#include <stdlib.h>\n' +
    'char* str_nocap(void) { char* b = malloc(64); for (int i = 0; i < 64; i++) b[i] = \'A\'; return b; }\n' +
    'char* str_fits(void) { char* b = malloc(8); for (int i = 0; i < 7; i++) b[i] = \'B\'; b[7] = 0; return b; }\n');
  const o = join(dir, 'hostile.o'), a = join(dir, 'libhostile.a');
  assert.equal(run(zigPath, ['cc', '-c', c, '-o', o]).status, 0);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  const prog = (name, src) => {
    const f = join(dir, name + '.ruu');
    writeFileSync(f, src);
    const out = join(dir, 'o-' + name);
    const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    return run(join(out, 'program'), []);
  };
  // A callback string arrives as (pointer, length): the buffer need not be NUL-terminated,
  // and the copy the callback gets stays valid after the C call returns.
  const kept = prog('cbstr',
    'var kept: string = "";\n' +
    'extern "C" fn cb_raw(cb: fn(string) -> int64) -> int64;\n' +
    'fn take(s: string) -> int64 { kept = s; print(s); return 99; }\n' +
    'fn main() { unsafe { print("{cb_raw(take)}"); print(kept); } }\n');
  assert.equal(kept.status, 0, kept.stderr);
  assert.equal(kept.stdout, 'xyz\n99\nxyz\n');
  const traps = [
    ['cbbool', 'extern "C" fn cb_bool2(cb: fn(bool));\nfn use(b: bool) { print("{b}") }\nfn main() { unsafe { cb_bool2(use); } }\n',
      /a C callback passed a bool that is neither 0 nor 1/],
    ['cbnul', 'extern "C" fn cb_nul(cb: fn(string));\nfn use(s: string) { print(s) }\nfn main() { unsafe { cb_nul(use); } }\n',
      /a C callback string contains a NUL byte/],
    ['cbnullp', 'extern "C" fn cb_nullp(cb: fn(string));\nfn use(s: string) { print(s) }\nfn main() { unsafe { cb_nullp(use); } }\n',
      /a C callback passed a bad string pointer or length/],
    ['stbool', 'struct Flagged { ok: bool, v: int64 }\nextern "C" fn flagged_ok() -> Flagged;\nextern "C" fn flagged_bad() -> Flagged;\nfn main() { unsafe { let f = flagged_ok(); print("{f.ok}"); print("{f.v}"); let b = flagged_bad(); print("{b.ok}"); } }\n',
      /a C function returned a struct with a bool field that is neither 0 nor 1/],
    ['stboolw', 'struct FlaggedWide { ok: bool, x: float64, y: float64, z: float64 }\nextern "C" fn flaggedw_bad() -> FlaggedWide;\nfn main() { unsafe { let w = flaggedw_bad(); print("{w.ok}"); } }\n',
      /a C function returned a struct with a bool field that is neither 0 nor 1/],
  ];
  for (const [name, src, re] of traps) {
    const r = prog(name, src);
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, re, name);
    assert.match(r.stderr, /runtime error \[extern\]/, name);
  }
  // The good struct still reads back normally before any trap.
  const ok = prog('stok', 'struct Flagged { ok: bool, v: int64 }\nextern "C" fn flagged_ok() -> Flagged;\nfn main() { unsafe { let f = flagged_ok(); print("{f.ok}"); print("{f.v}"); } }\n');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, 'true\n42\n');
  // A returned string is adopted only after its terminator is found within RUU_C_STRLEN_CAP
  // (default 64 MB): past the cap is a located trap, and the override is honored.
  const capf = join(dir, 'cap.ruu');
  // THE RETURN SAYS WHICH SIDE OWNS IT, and both of these are owned: the C side allocates with
  // malloc and Ruu frees. This fixture is written as a STRING inside a JS test, which is why the
  // migration sweep over .ruu and .md files did not see it.
  writeFileSync(capf, 'extern "C" fn str_nocap() -> owned string;\nextern "C" fn str_fits() -> owned string;\nfn main() { unsafe { print(str_fits()); print(str_nocap()); } }\n');
  const capOut = join(dir, 'o-cap');
  assert.equal(ruu('build', capf, '--backend=llvm', `--link=${a}`, `--out=${capOut}`).status, 0);
  const tight = run(join(capOut, 'program'), [], { env: { ...process.env, RUU_C_STRLEN_CAP: '16' } });
  assert.equal(tight.status, 1);
  assert.equal(tight.stdout, 'BBBBBBB\n');
  assert.match(tight.stderr, /no NUL terminator within the cap \(16 bytes; set RUU_C_STRLEN_CAP to raise it\)/);
  const loose = run(join(capOut, 'program'), [], { env: { ...process.env, RUU_C_STRLEN_CAP: '100' } });
  assert.equal(loose.status, 0, loose.stderr);
  assert.equal(loose.stdout, 'BBBBBBB\n' + 'A'.repeat(64) + '\n');
});
test('extern "C": a struct with a string field or a struct callback parameter is a located error', () => {
  const f = join(dir, 'badst.ruu');
  writeFileSync(f, 'struct S { name: string, x: int64 }\nextern "C" fn take(s: S) -> int64;\nfn main() { unsafe { let s = S { name: "hi", x: 1 }; print("{take(s)}"); } }\n');
  assert.match(ruu('check', f).stderr ?? '', /E0901.*struct with only scalar fields/s);
  const g = join(dir, 'badcb.ruu');
  writeFileSync(g, 'struct P { x: int64, y: int64 }\nextern "C" fn map(p: P, f: fn(P) -> int64) -> int64;\nfn use(p: P) -> int64 { p.x }\nfn main() { unsafe { print("{map(P { x: 1, y: 2 }, use)}"); } }\n');
  assert.match(ruu('check', g).stderr ?? '', /E0901/);
});
// The E0901 message used to list `unit` among the return types a C function may have, and `unit`
// written as a type is E0101 unknown type. The compiler was teaching a spelling it refuses, which
// is where the `-> unit` in docs/FFI.md came from, so the two messages are pinned together here.
test('extern "C": a `unit` return annotation is told to drop the annotation, not to try uint8', () => {
  const f = join(dir, 'unitret.ruu');
  // &mut int64 is the only borrow that crosses on this tree, so the return type is the only
  // thing this program gets wrong.
  writeFileSync(f, 'extern "C" fn split(q: &mut int64, r: &mut int64) -> unit;\n');
  const r = ruu('check', f);
  assert.equal(r.status, 1, 'a `unit` return annotation is refused');
  assert.match(r.stderr, /E0101.*there is no `unit` type/s);
  assert.doesNotMatch(r.stderr, /did you mean 'uint8'/, 'the refusal must not suggest uint8 for unit');
  assert.doesNotMatch(r.stderr, /return type must be unit/);
  assert.match(r.stderr, /no return annotation at all, so write `extern "C" fn f\(x: int32\);`/);
  const g = join(dir, 'voidret.ruu');
  writeFileSync(g, 'extern "C" fn split(q: &mut int64, r: &mut int64);\n');
  assert.equal(ruu('check', g).status, 0, 'the annotation-free form is the one that compiles');
});

test('extern "C": a call outside unsafe, a struct/Vec parameter and a Vec return are located errors', () => {
  const f = join(dir, 'bad.ruu');
  writeFileSync(f, 'extern "C" fn a(x: int32) -> int32;\nextern "C" fn b(v: Vec<int32>) -> int32;\nextern "C" fn c(x: int32) -> Vec<int32>;\nfn main() { print("{a(1)}"); }\n');
  const r = ruu('check', f);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /E0310.*foreign C function.*unsafe/);
  assert.match(r.stdout + r.stderr, /E0901.*parameter 'v'/);
  assert.match(r.stdout + r.stderr, /E0901.*return type/);
});
test('extern "C": ruu run, js and wasm refuse with a located error (four-way refusals)', opts, () => {
  const f = join(dir, 'refuse.ruu');
  writeFileSync(f, 'extern "C" fn mylib_add(a: int32, b: int32) -> int32;\nfn main() { unsafe { print("{mylib_add(1, 2)}"); } }\n');
  const i = ruu('run', f);
  assert.equal(i.status, 1);
  assert.match(i.stderr, /refuse\.ruu:2:\d+: runtime error \[extern\] extern "C" functions need the native llvm backend/);
  for (const [backend, re] of [['js', /js cannot compile Fn at 1:1: extern "C" function 'mylib_add' needs the native llvm backend/], ['wasm', /wasm cannot compile Fn at 1:1: extern "C" function 'mylib_add' cannot run in a wasm module/]]) {
    const b = ruu('build', f, `--backend=${backend}`, `--out=${join(dir, 'r-' + backend)}`);
    assert.notEqual(b.status, 0);
    assert.match(b.stderr, re);
  }
  assert.match(ruu('build', f, '--backend=js', `--link=${lib('mylib')}`, `--out=${join(dir, 'rj')}`).stderr, /--link applies to --backend=llvm only/);
});
test('extern "C": a missing library file and a missing symbol are located errors, not linker output', opts, () => {
  const f = join(dir, 'sym.ruu');
  writeFileSync(f, 'extern "C" fn no_such_function(a: int32) -> int32;\nfn main() { unsafe { print("{no_such_function(1)}"); } }\n');
  const miss = ruu('build', f, '--backend=llvm', `--link=${join(dir, 'absent.a')}`, `--out=${join(dir, 'm1')}`);
  assert.notEqual(miss.status, 0);
  assert.match(miss.stderr, /--link library not found: .*absent\.a/);
  const sym = ruu('build', f, '--backend=llvm', `--link=${lib('mylib')}`, `--out=${join(dir, 'm2')}`);
  assert.notEqual(sym.status, 0);
  assert.match(sym.stderr, /sym\.ruu:1:1: error\[E-BACKEND\].*the C symbol 'no_such_function' is not defined in .*libmylib\.a/);
  assert.doesNotMatch(sym.stderr, /ld\.lld|undefined symbol/);
});
test('extern "C": a C library with sanitizer instrumentation for android is a located error, not linker output', opts, () => {
  const o = join(dir, 'san.o'), a = join(dir, 'libsan.a');
  const cc = run(zigPath, ['cc', '-target', 'aarch64-linux-android', '-c', 'examples/c_abi/mylib.c', '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  const b = ruu('build', DEMO, '--backend=llvm', '--target=aarch64-linux-android', `--link=${a}`, `--out=${join(dir, 'x-san')}`);
  // Without an NDK sysroot the link is not strict, so the reference stays undefined and the build
  // succeeds (the phone's linker would reject it); with one it is a build error that says how out.
  if (!process.env.RUU_NDK) return;
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /carries sanitizer instrumentation \(__ubsan_handle_/);
  assert.match(b.stderr, /rebuild it with -fno-sanitize=undefined/);
  assert.doesNotMatch(b.stderr, /ld\.lld|undefined symbol:/);
});
for (const target of ['aarch64-linux-android', 'aarch64-linux']) {
  test(`extern "C": cross-build for ${target} links the C library`, opts, () => {
    const out = join(dir, `x-${target}`);
    const b = ruu('build', DEMO, '--backend=llvm', `--target=${target}`, `--link=${lib('mylib-' + target, target)}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    assert.match(b.stdout, /linked C libraries/);
  });
}

test('extern "C": a cstr parameter is ONE NUL-terminated pointer, and nothing else', opts, () => {
  // A C function whose string interface is a single `const char*`: sqlite3_complete, sqlite3_open,
  // strcmp, every "give me the text" API. A `string` parameter would push a pointer AND a byte
  // length, which shifts every argument after it; `cstr` pushes the one pointer the callee reads,
  // with no copy and no scan, because a Ruu string is already NUL-terminated and NUL-free.
  const f = join(dir, 'cstr.ruu');
  writeFileSync(f, `extern "C" fn mylib_strlen(s: cstr) -> int64;
fn main() {
  let a = unsafe { mylib_strlen("hello") };
  let b = unsafe { mylib_strlen("") };
  print("{a} {b}");
}
`);
  const out = join(dir, 'cstr');
  const b = ruu('build', f, '--backend=llvm', `--link=${lib('mylib')}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '5 0');
  // NOT YET: a `cstr` outside an extern "C" parameter list still compiles as a plain string here.
  // The refusal (E0901, "cstr is a parameter shape of an extern C declaration") is its own commit,
  // and this test grows that half when it lands rather than asserting a rule that does not exist.
});

test('extern "C": bytes(len) passes the count ONCE, whatever position the buffer is in', opts, () => {
  // A C function that takes the buffer and its count as SEPARATE arguments - zlib's compress and
  // uncompress, read, write - needs one pointer, not pointer plus length. `bytes(len)` is that
  // shape: the count lives in the parameter named len, on either side of the arrow. Without it the
  // declaration pushes an extra argument, every later argument shifts, the last one is dropped, and
  // a trailing &mut int64 receives the length as a pointer and dereferences it.
  const c = join(dir, 'pos.c');
  writeFileSync(c, '#include <stdint.h>\n' +
    'int64_t pos3(const char *row, int64_t n, int64_t k) { (void)row; return n * 100 + k; }\n' +
    'int64_t pos4(const char *row, int64_t n, int64_t k, int64_t j) { (void)row; return n * 1000000 + k * 1000 + j; }\n' +
    'int64_t posb(int64_t n, const char *row, int64_t k) { (void)row; return n * 100 + k; }\n' +
    'int64_t posout(const char *row, int64_t n, int64_t *out) { (void)row; *out = n; return 0; }\n');
  const o = join(dir, 'pos.o'), a = join(dir, 'libpos.a');
  assert.equal(run(zigPath, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o]).status, 0);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  const f = join(dir, 'pos.ruu');
  writeFileSync(f, `extern "C" fn pos3(row: bytes(n), n: int64, k: int64) -> int64;
extern "C" fn pos4(row: bytes(n), n: int64, k: int64, j: int64) -> int64;
extern "C" fn posb(n: int64, row: bytes(n), k: int64) -> int64;
extern "C" fn posout(row: bytes(n), n: int64, out: &mut int64) -> int64;
fn main() {
  let row = binary::zero(4);
  let a = unsafe { pos3(row, 4, 9) };
  let b = unsafe { pos4(row, 4, 9, 3) };
  let c = unsafe { posb(4, row, 9) };
  var out: int64 = 0;
  let rc = unsafe { posout(row, 4, &mut out) };
  print("{a} {b} {c} {rc} {out}");
}
`);
  const out = join(dir, 'pos');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  // 409 = C saw (n=4, k=9); 404 would be (4, 4). 4009003 = (4, 9, 3); 4004009 would be (4, 4, 9).
  assert.equal(r.stdout.trim(), '409 4009003 409 0 4');
});
