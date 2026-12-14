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

// Who owns the pointer a C string return hands back is not something the compiler can prove, so
// the declaration has to say: `-> owned string` is a fresh allocation Ruu adopts and frees,
// `-> borrowed string` is a pointer the library owns and Ruu only copies. The commonest C getter
// - sqlite3_libversion, sqlite3_errmsg, zlibVersion, strerror, getenv - is the borrowed shape, and
// adopting one aborts the process in free() instead of typechecking. These cases are the rule's
// three states plus the corruption it removes.
test('extern "C": a borrowed string return is copied and never freed, at 100k calls', opts, () => {
  const c = join(dir, 'own.c');
  writeFileSync(c, '#include <stdlib.h>\n#include <string.h>\n' +
    'static const char* V = "9.9.9-static";\n' +
    'const char* own_static(void) { return V; }\n' +
    'const char* own_fresh(void) { char* p = (char*)malloc(10); memcpy(p, "9.9.9-own", 10); return p; }\n' +
    'const char* own_null(void) { return 0; }\n');
  const o = join(dir, 'own.o'), a = join(dir, 'libown.a');
  const cc = run(zigPath, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  const f = join(dir, 'borrowed.ruu');
  writeFileSync(f, 'extern "C" fn own_static() -> borrowed string;\n' +
    'extern "C" fn own_fresh() -> owned string;\n' +
    'fn main() {\n' +
    '  unsafe {\n' +
    '    print(own_static());\n' +
    '    print(own_fresh());\n' +
    '    var i: int64 = 0;\n' +
    '    var same: int64 = 0;\n' +
    '    while i < 100000 {\n' +
    '      if own_static() == "9.9.9-static" { same = same + 1; }\n' +
    '      i = i + 1;\n' +
    '    }\n' +
    '    print("{same}");\n' +
    '  }\n' +
    '}\n');
  const out = join(dir, 'borrowed');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '9.9.9-static\n9.9.9-own\n100000\n');
  // The negative control: the same C function, the same program, declared `owned` - the spelling
  // that adopts a pointer it does not own - dies in the allocator. Without this the case above
  // could pass on a build that ignores the declaration entirely.
  const g = join(dir, 'adopted.ruu');
  writeFileSync(g, 'extern "C" fn own_static() -> owned string;\n' +
    'fn main() { unsafe { print(own_static()); print(own_static()); } }\n');
  const out2 = join(dir, 'adopted');
  assert.equal(ruu('build', g, '--backend=llvm', `--link=${a}`, `--out=${out2}`).status, 0);
  const dead = run(join(out2, 'program'), []);
  assert.notEqual(dead.status, 0, 'adopting a borrowed pointer must not be a clean exit');
  assert.equal(dead.signal, 'SIGABRT', 'the adopting spelling must die in the allocator, not print');
  // A borrowed return that is NULL is a located trap, like the owned path.
  const h = join(dir, 'borrownull.ruu');
  writeFileSync(h, 'extern "C" fn own_null() -> borrowed string;\nfn main() { unsafe { print(own_null()); } }\n');
  const out3 = join(dir, 'borrownull');
  assert.equal(ruu('build', h, '--backend=llvm', `--link=${a}`, `--out=${out3}`).status, 0);
  const nul = run(join(out3, 'program'), []);
  assert.equal(nul.status, 1);
  assert.match(nul.stderr, /borrownull\.ruu:2:\d+: runtime error \[extern\] a C function returned a null string pointer/);
});
test('extern "C": a bare -> string return is refused at build, naming both spellings', () => {
  const f = join(dir, 'bare.ruu');
  writeFileSync(f, 'extern "C" fn mylib_len(s: string) -> string;\nfn main() { unsafe { print(mylib_len("x")); } }\n');
  const r = ruu('check', f);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /E0901.*must say who owns the pointer/);
  assert.match(r.stdout + r.stderr, /-> owned string/);
  assert.match(r.stdout + r.stderr, /-> borrowed string/);
});
test('extern "C": owned/borrowed is a string-return qualifier only, never a parameter', () => {
  const f = join(dir, 'qualret.ruu');
  writeFileSync(f, 'extern "C" fn mylib_counter() -> borrowed int32;\nfn main() { unsafe { print("{mylib_counter()}"); } }\n');
  assert.match(ruu('check', f).stdout + ruu('check', f).stderr, /E0901.*owned and borrowed apply to a string return only/);
  const g = join(dir, 'qualpar.ruu');
  writeFileSync(g, 'extern "C" fn mylib_len(s: borrowed string) -> int64;\nfn main() { unsafe { print("{mylib_len("x")}"); } }\n');
  assert.match(ruu('check', g).stdout + ruu('check', g).stderr, /E0901.*cannot be owned or borrowed/);
});

// Binary data across the C boundary: an `&mut int64` out parameter, a `bytes` parameter, and a
// `-> owned bytes(len)` / `-> borrowed bytes(len)` return. A char* carries no length, so a `string`
// return truncates at the first NUL - silently, exit 0 - and this is the shape that keeps both the
// pointer and the count. The empty-block case is decided here rather than left to chance: Ruu hands
// C a valid pointer and length 0, never null, because libraries that memcpy or assert on the
// pointer do not all accept a null even at length zero.
function blobLib() {
  const c = join(dir, 'blob.c');
  writeFileSync(c, '#include <stdlib.h>\n#include <stdint.h>\n#include <string.h>\n' +
    'static const char* TEXT = "A";\n' +
    'char* blob_make(int64_t* out_len) { char* p = (char*)malloc(5); p[0]=\'A\'; p[1]=0; p[2]=\'B\'; p[3]=\'C\'; p[4]=0; *out_len = 5; return p; }\n' +
    'const char* text_make(void) { return TEXT; }\n' +
    'char* blob_empty(int64_t* out_len) { *out_len = 0; return 0; }\n' +
    'char* blob_neg(int64_t* out_len) { *out_len = -3; return 0; }\n' +
    'char* blob_null_len(int64_t* out_len) { *out_len = 5; return 0; }\n' +
    'int64_t probe_is_null(const void* p, int64_t n) { (void)n; return p == 0 ? 1 : 0; }\n' +
    'int64_t probe_len(const void* p, int64_t n) { (void)p; return n; }\n');
  const o = join(dir, 'blob.o'), a = join(dir, 'libblob.a');
  const cc = run(zigPath, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  return a;
}
const DECLS = 'extern "C" fn blob_make(len: &mut int64) -> owned bytes(len);\n' +
  'extern "C" fn text_make() -> borrowed string;\n' +
  'extern "C" fn blob_empty(len: &mut int64) -> owned bytes(len);\n' +
  'extern "C" fn probe_is_null(src: bytes) -> int64;\n' +
  'extern "C" fn probe_len(src: bytes) -> int64;\n';
test('extern "C": an &mut int64 out parameter and a bytes(len) return carry binary data whole', opts, () => {
  const a = blobLib();
  const f = join(dir, 'bytesok.ruu');
  writeFileSync(f, DECLS +
    'fn main() {\n  unsafe {\n' +
    '    var n: int64 = 0;\n' +
    '    let b = blob_make(&mut n);\n' +
    '    print("bytes {binary::len(b)} out {n}");\n' +
    '    let t = text_make();\n' +
    '    if t == "A" { print("string truncates at the NUL"); }\n' +
    '    let e = binary::zero(0);\n' +
    '    print("empty len {probe_len(e)} null {probe_is_null(e)}");\n' +
    '    var m: int64 = 9;\n' +
    '    let z = blob_empty(&mut m);\n' +
    '    print("null with zero {binary::len(z)} out {m}");\n' +
    '  }\n}\n');
  const out = join(dir, 'bytesok');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  // Five bytes with two NULs come back as five, and the out parameter is written by C. The string
  // return beside it still truncates - that is the control that proves the two spellings differ in
  // behaviour, not only in spelling. An empty bytes block is a valid pointer, never null.
  assert.equal(r.stdout, 'bytes 5 out 5\nstring truncates at the NUL\nempty len 0 null 0\nnull with zero 0 out 0\n');
});
test('extern "C": a bad length from C is a located trap, never a cast into a huge size', opts, () => {
  const a = blobLib();
  for (const [name, decl, re] of [
    ['neg', 'extern "C" fn blob_neg(len: &mut int64) -> owned bytes(len);\n', /a C function returned a negative length \(-3\)/],
    ['nullp', 'extern "C" fn blob_null_len(len: &mut int64) -> owned bytes(len);\n', /a C function returned a null pointer with a non-zero length/],
  ]) {
    const f = join(dir, `${name}.ruu`);
    writeFileSync(f, decl + 'fn main() { unsafe { var n: int64 = 0; let b = ' + name + '_call(&mut n); print("reached"); } }\n');
    writeFileSync(f, decl + 'fn main() { unsafe { var n: int64 = 0; let b = ' + (name === 'neg' ? 'blob_neg' : 'blob_null_len') + '(&mut n); print("reached"); } }\n');
    const out = join(dir, name);
    const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    const r = run(join(out, 'program'), []);
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /reached/, name);
    assert.match(r.stderr, re, name);
    assert.match(r.stderr, new RegExp(`${name}\\.ruu:2:\\d+: runtime error \\[extern\\]`), name);
  }
});
test('extern "C": out parameters and buffer returns refuse every shape that is not wired', opts, () => {
  const cases = [
    ['barebytes', 'extern "C" fn f() -> bytes;\nfn main() { unsafe { print("x"); } }\n',
      /E0901.*must carry its length/],
    ['barebyteslen', 'extern "C" fn f(len: &mut int64) -> bytes(len);\nfn main() { unsafe { print("x"); } }\n',
      /E0901.*must say who owns the pointer/],
    ['notaparam', 'extern "C" fn f(n: int64) -> owned bytes(len);\nfn main() { unsafe { print("x"); } }\n',
      /E0901.*names 'len', which is not a parameter/],
    ['wronglen', 'extern "C" fn f(len: string) -> owned bytes(len);\nfn main() { unsafe { print("x"); } }\n',
      /E0901.*whose type is 'string'/],
    ['badref', 'extern "C" fn f(s: &mut string) -> int64;\nfn main() { unsafe { var s = "x"; print("{f(&mut s)}"); } }\n',
      /E0901.*only &int64 crosses/],
    // These two are backend refusals, so they need a build rather than a check: `ruu check`
    // never reaches the llvm backend.
    ['field', 'struct S { n: int64 }\nextern "C" fn f(len: &mut int64) -> int64;\nfn main() { unsafe { var s = S { n: 0 }; print("{f(&mut s.n)}"); } }\n',
      /E-BACKEND.*a struct field is not one yet/, 'build'],
    ['elem', 'extern "C" fn f(len: &mut int64) -> int64;\nfn main() { unsafe { var a: Vec<int64> = Vec::from([0, 0]); print("{f(&mut a[1])}"); } }\n',
      /E-BACKEND.*a Vec element is not one yet/, 'build'],
    ['immutable', 'extern "C" fn f(len: &mut int64) -> int64;\nfn main() { unsafe { let n: int64 = 0; print("{f(&mut n)}"); } }\n',
      /E0300.*not mutable/],
    ['twice', 'extern "C" fn g(a: &mut int64, b: &mut int64) -> int64;\nfn main() { unsafe { var x: int64 = 0; print("{g(&mut x, &mut x)}"); } }\n',
      /E0702.*already borrowed mutably/],
    ['liveborrow', 'extern "C" fn f(len: &mut int64) -> int64;\nfn main() { unsafe { var y: int64 = 0; let r = &y; print("{f(&mut y)}"); } }\n',
      /E0702.*already borrowed shared/],
  ];
  for (const [name, src, re, how] of cases) {
    const f = join(dir, `ref-${name}.ruu`);
    writeFileSync(f, src);
    const r = how === 'build'
      ? ruu('build', f, '--backend=llvm', `--out=${join(dir, `ref-${name}`)}`)
      : ruu('check', f);
    assert.notEqual(r.status, 0, name);
    assert.match(r.stdout + r.stderr, re, name);
  }
});

test('extern "C": cstr is a parameter shape only, and it is refused anywhere else by name', opts, () => {
  // It used to typecheck in a Ruu function and then die in the backend with "parameter 's' has a
  // type this backend cannot represent (unknown)" - a message that names no rule. A shape legal in
  // the signature grammar and illegal in codegen is a contract enforced on some paths and not
  // others, so the checker refuses it where there is no C side to read the one pointer.
  const cases = [
    ['ruu-fn', 'fn count(s: cstr) -> int64 { 0 }\nfn main() { print("{count(\\"hi\\")}"); }\n'],
    ['local', 'fn main() { let s: cstr = "hi"; print(s); }\n'],
    ['callback', 'extern "C" fn watch(cb: fn(cstr) -> int64) -> int64;\nfn main() { }\n'],
  ];
  for (const [name, src] of cases) {
    const f = join(dir, `cstr-${name}.ruu`);
    writeFileSync(f, src);
    const b = ruu('build', f, '--backend=llvm', `--out=${join(dir, `cstr-${name}`)}`);
    assert.equal(b.status, 1, `${name}: ${b.stdout}${b.stderr}`);
    assert.match(b.stderr, /E0901\]: `cstr` is a parameter shape of an `extern "C"` declaration/, name);
  }
  // And the legal case still compiles: cstr as an extern "C" parameter is accepted by the checker
  // and reaches the backend, where the only thing left to fail is the C symbol itself.
  const ok = join(dir, 'cstr-ok.ruu');
  writeFileSync(ok, 'extern "C" fn mylib_len(s: cstr) -> int64;\nfn main() { unsafe { print("{mylib_len(\\"hi\\")}"); } }\n');
  const b = ruu('build', ok, '--backend=llvm', `--link=${lib('mylib')}`, `--out=${join(dir, 'cstr-ok')}`);
  assert.equal(b.status, 0, b.stderr);
});

// A C function with zlib's compress shape: `(char *dest, int64_t *destLen, const char *src,
// int64_t srcLen)`. The destination is ONE pointer whose capacity and result live in destLen, and
// the source is ONE pointer whose length is a separate argument - the shape `bytes` cannot express,
// because a bare `bytes` pushes a pointer AND a length and shifts everything after it.
function bufLib() {
  const c = join(dir, 'buf.c');
  writeFileSync(c, '#include <stdint.h>\n#include <string.h>\n' +
    'int out_copy(char *dest, int64_t *destLen, const char *src, int64_t srcLen) {\n' +
    '  if (*destLen < srcLen) return -1;\n' +
    '  memcpy(dest, src, (size_t)srcLen);\n' +
    '  *destLen = srcLen;\n  return 0;\n}\n');
  const o = join(dir, 'buf.o'), a = join(dir, 'libbuf.a');
  const cc = run(zigPath, ['cc', '-fno-sanitize=undefined', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(run(zigPath, ['ar', 'rcs', a, o]).status, 0);
  return a;
}

test('extern "C": bytes(len) passes ONE pointer, with the count in the named parameter', opts, () => {
  const a = bufLib();
  const f = join(dir, 'bufptr.ruu');
  writeFileSync(f, 'extern "C" fn out_copy(dest: bytes(destLen), destLen: &mut int64, src: bytes(srcLen), srcLen: int64) -> int32;\n' +
    'fn main() {\n  var dest = binary::zero(8);\n  var destLen: int64 = 8;\n' +
    '  let src = binary::from_utf8("ABCD");\n  let srcLen = binary::len(src) as int64;\n' +
    '  let rc = unsafe { out_copy(dest, &mut destLen, src, srcLen) };\n' +
    '  print("rc={rc} destLen={destLen} dest={binary::hex_encode(dest)}");\n}\n');
  const out = join(dir, 'bufptr');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  // Four bytes written through the pointer Ruu owns, and the count the C side wrote back.
  assert.equal(r.stdout.trim(), 'rc=0 destLen=4 dest=4142434400000000');
});

test('extern "C": the OLD spelling of that call still fails, so the fix is not "it works now"', opts, () => {
  // `dest: bytes` pushes pointer AND length, so every argument after it shifts and the C side reads
  // the wrong values. This is the failure that started the item and it must stay a failure: a shape
  // that made the old spelling quietly work would mean `bytes` changed meaning.
  const a = bufLib();
  const f = join(dir, 'bufshift.ruu');
  writeFileSync(f, 'extern "C" fn out_copy(dest: bytes, destLen: &mut int64, src: bytes(srcLen), srcLen: int64) -> int32;\n' +
    'fn main() {\n  var dest = binary::zero(8);\n  var destLen: int64 = 8;\n' +
    '  let src = binary::from_utf8("ABCD");\n  let srcLen = binary::len(src) as int64;\n' +
    '  let rc = unsafe { out_copy(dest, &mut destLen, src, srcLen) };\n' +
    '  print("rc={rc} destLen={destLen}");\n}\n');
  const out = join(dir, 'bufshift');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  if (b.status !== 0) { assert.match(b.stderr, /E0901|E-BACKEND/); return; }
  const r = run(join(out, 'program'), []);
  assert.notEqual(r.status, 0, `the shifted declaration ran to completion: ${r.stdout}`);
});

test('extern "C": bytes(len) refuses every shape that is not a parameter of the same declaration', opts, () => {
  const cases = [
    ['missing', 'extern "C" fn out_copy(dest: bytes(nope), src: bytes(srcLen), srcLen: int64) -> int32;\nfn main() { }\n', /has no such parameter/],
    ['notint', 'extern "C" fn out_copy(dest: bytes(srcLen), src: bytes(srcLen), srcLen: int32) -> int32;\nfn main() { }\n', /is not an int64 parameter of this declaration/],
    ['ruufn', 'fn copy(dest: bytes(n), n: int64) -> int32 { 0 }\nfn main() { }\n', /is a C-boundary shape/],
    ['local', 'fn main() { var n: int64 = 4; let b: bytes(n) = binary::zero(4); print(binary::len(b)); }\n', /is a C-boundary shape/],
  ];
  for (const [name, src, re] of cases) {
    const f = join(dir, `bufbad-${name}.ruu`);
    writeFileSync(f, src);
    const b = ruu('build', f, '--backend=llvm', `--out=${join(dir, `bufbad-${name}`)}`);
    assert.equal(b.status, 1, `${name} built: ${b.stdout}${b.stderr}`);
    assert.match(b.stderr, re, name);
  }
});

test('extern "C": a bytes(len) declaration is refused by name on run, js and wasm', opts, () => {
  // Every extern "C" feature is llvm-only; the other three owe a refusal that names the rule rather
  // than a parse error or a miscompile. Same test as cstr's, because it is the same rule.
  const f = join(dir, 'bufbackends.ruu');
  writeFileSync(f, 'extern "C" fn out_copy(dest: bytes(destLen), destLen: &mut int64, src: bytes(srcLen), srcLen: int64) -> int32;\n' +
    'fn main() { var d = binary::zero(8); var n: int64 = 8; let s = binary::from_utf8("AB"); let sl = binary::len(s) as int64; unsafe { out_copy(d, &mut n, s, sl); } print("ran"); }\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', f], { encoding: 'utf8' });
  assert.match(r.stdout + r.stderr, /extern "C" functions need the native llvm backend/);
  for (const [backend, re] of [['js', /needs the native llvm backend/], ['wasm', /cannot run in a wasm module/]]) {
    const b = ruu('build', f, `--backend=${backend}`, `--out=${join(dir, `bufbackends-${backend}`)}`);
    assert.equal(b.status, 1, `${backend}: ${b.stdout}${b.stderr}`);
    assert.match(b.stderr, re, backend);
  }
});

test('extern "C": bytes(len) passes the count ONCE, whatever position the buffer is in', opts, () => {
  // Measured on a tree that predates the parameter form, these four declarations returned the C
  // side's view of a signature with the length pushed TWICE - `bytes(n)` parsed, resolved to a plain
  // bytes, and crossed as pointer plus length, with the declared `n` pushed again after it. So every
  // later argument shifted, the last one was dropped, and a trailing `&mut int64` received the length
  // as a pointer and dereferenced it: exit 139. This test pins the values the C functions report, at
  // every position, so the failure cannot be re-measured a third time on a tree that has it or
  // mistaken for a bug in a tree that does not.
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
  writeFileSync(f, 'extern "C" fn pos3(row: bytes(n), n: int64, k: int64) -> int64;\n' +
    'extern "C" fn pos4(row: bytes(n), n: int64, k: int64, j: int64) -> int64;\n' +
    'extern "C" fn posb(n: int64, row: bytes(n), k: int64) -> int64;\n' +
    'extern "C" fn posout(row: bytes(n), n: int64, out: &mut int64) -> int64;\n' +
    'fn main() {\n  let row = binary::zero(4);\n' +
    '  let a = unsafe { pos3(row, 4, 9) };\n  let b = unsafe { pos4(row, 4, 9, 3) };\n' +
    '  let c = unsafe { posb(4, row, 9) };\n  var out: int64 = 0;\n' +
    '  let rc = unsafe { posout(row, 4, &mut out) };\n' +
    '  print("{a} {b} {c} {rc} {out}");\n}\n');
  const out = join(dir, 'pos');
  const b = ruu('build', f, '--backend=llvm', `--link=${a}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = run(join(out, 'program'), []);
  assert.equal(r.status, 0, r.stderr);
  // 409 = C saw (n=4, k=9); 404 would be (4, 4). 4009003 = (4, 9, 3); 4004009 would be (4, 4, 9).
  assert.equal(r.stdout.trim(), '409 4009003 409 0 4');
});
