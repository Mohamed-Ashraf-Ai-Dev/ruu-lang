// AN OUT PARAMETER IS A C POINTER OF ITS OWN WIDTH, AND WHAT C WROTE COMES BACK.
//
// THE HOLE THIS REPLACES: `&mut int64` was the only out parameter that crossed. Every other scalar
// borrow was refused with "only &int64 crosses", so a binding for a C function whose out parameter is
// `int*` (LZ4, miniz's own mz_uint*, sqlite3's int*), `unsigned*`, `double*`, `float*` or `bool*` had
// no declaration at all - and the workaround was a hand-managed `int64` temporary plus a cast, which
// is the hand management this unit exists to remove.
//
// TWO THINGS ARE ASSERTED, and the second is the one a green "exit 0" would not catch:
//   1. each width arrives at all;
//   2. the SAME four bytes read as -1 through `&mut int32` and as 4294967295 through `&mut uint32`,
//      so a sign extension where a zero extension belongs (or the reverse) is a failing line and not
//      a plausible number. A 64-bit slot that only got its low half written would read back as the
//      value that was there before, which is why the narrow widths get their own cell.
//
// The C side is a real archive built with the same zig the backend uses, so this is the boundary
// itself rather than a model of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'no RUU_ZIG, so zig cc and the llvm backend are unavailable';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-out-params-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const MYLIB = `
#include <stdint.h>
#include <stdlib.h>

/* The same four bytes, -1 in every bit, written through two declarations of one symbol: the only
   difference between the two readings is the extension the compiler applies on the way back. */
int32_t all_bits(int32_t* p) { *p = -1; return 0; }
int32_t all_bits_u(uint32_t* p) { *p = 4294967295u; return 0; }

int32_t out_i8(int8_t* p) { *p = -128; return 0; }
int32_t out_i16(int16_t* p) { *p = -32768; return 0; }
int32_t out_i64(int64_t* p) { *p = (int64_t)(-9223372036854775807LL) - 1; return 0; }
int32_t out_u8(uint8_t* p) { *p = 200; return 0; }
int32_t out_u16(uint16_t* p) { *p = 65535; return 0; }
int32_t out_u64(uint64_t* p) { *p = 18446744073709551615ull; return 0; }
int32_t out_f32(float* p) { *p = 0.1f; return 0; }
int32_t out_f64(double* p) { *p = 1.0 / 3.0; return 0; }
int32_t out_bool(unsigned char* p) { *p = 1; return 0; }
int32_t out_bool_bad(unsigned char* p) { *p = 7; return 0; }

/* Two out parameters in one call: both have to land, and neither may overwrite the other. */
int32_t divmod(int32_t a, int32_t b, int32_t* q, int32_t* r) { *q = a / b; *r = a % b; return 0; }

/* The count at the width a C signature actually uses: int*, not int64_t*. */
int32_t fill_i32(char* buf, int32_t* n) {
  int i;
  for (i = 0; i < 5; i++) buf[i] = (char)('A' + i);
  *n = 5;
  return 0;
}

/* A buffer return whose length is an int*, and whose bytes contain a NUL: three bytes out, three
   bytes read, the NUL included. */
char* make_i32(int32_t* n) {
  char* p = (char*)malloc(3);
  p[0] = 'x'; p[1] = 0; p[2] = 'y';
  *n = 3;
  return p;
}

/* Two records, filled through a pointer: the shape clock_gettime, localtime_r and stat have. The
   second one mixes widths on purpose, so the padding between them has to be the C side's padding
   and not a layout of Ruu's own invention. */
typedef struct { int64_t sec; int64_t nsec; } Timespec;
typedef struct { int32_t year; uint8_t month; int16_t day; double frac; unsigned char flag; } Rec;

int32_t get_ts(Timespec* out) { out->sec = 1234; out->nsec = 5678; return 0; }
int32_t fill_rec(Rec* out) {
  out->year = -2026;
  out->month = 200;
  out->day = -3;
  out->frac = 0.25;
  out->flag = 1;
  return 0;
}
int32_t fill_rec_bad(Rec* out) { out->year = 1; out->month = 2; out->day = 3; out->frac = 0.0; out->flag = 7; return 0; }

/* A field of a record, and a record field inside a record: the two places that are not locals. */
typedef struct { int32_t a; uint8_t b; double c; unsigned char d; } Inner;
int32_t fill_inner(Inner* out) { out->a = -7; out->b = 250; out->c = 0.5; out->d = 1; return 0; }
int32_t set_tag(int64_t* t) { *t = 77; return 0; }
int32_t two_outs(int64_t* t, Inner* in) { *t = 1; in->a = 2; in->b = 3; in->c = 0.0; in->d = 0; return 0; }
/* A record and one of its own fields in the same call, written as two symbols so both argument
   orders exist. */
int32_t alias_a(Inner* i, int32_t* a) { i->a = 10; *a = 20; return 0; }
int32_t alias_b(int32_t* a, Inner* i) { *a = 30; i->a = 40; return 0; }
`;

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
}

function buildLib() {
  const c = join(dir, 'mylib.c');
  const o = join(dir, 'mylib.o');
  const a = join(dir, 'libmylib.a');
  writeFileSync(c, MYLIB);
  assert.equal(sh(zig, ['cc', '-c', c, '-o', o]).status, 0, 'compile the C library');
  assert.equal(sh(zig, ['ar', 'rcs', a, o]).status, 0, 'archive the C library');
  return a;
}

function build(source, name, lib) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  return sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--link=${lib}`, `--out=${join(dir, name)}`], { cwd: root });
}

test('every scalar width comes back, and the same four bytes read as two values under two types', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn all_bits(p: &mut int32) -> int32;
extern "C" fn all_bits_u(p: &mut uint32) -> int32;
extern "C" fn out_i8(p: &mut int8) -> int32;
extern "C" fn out_i16(p: &mut int16) -> int32;
extern "C" fn out_i64(p: &mut int64) -> int32;
extern "C" fn out_u8(p: &mut uint8) -> int32;
extern "C" fn out_u16(p: &mut uint16) -> int32;
extern "C" fn out_u64(p: &mut uint64) -> int32;
extern "C" fn out_f32(p: &mut float32) -> int32;
extern "C" fn out_f64(p: &mut float64) -> int32;
extern "C" fn out_bool(p: &mut bool) -> int32;

fn main() {
  var s32: int32 = 0;
  var u32v: uint32 = 0;
  var i8v: int8 = 0;
  var i16v: int16 = 0;
  var i64v: int64 = 0;
  var u8v: uint8 = 0;
  var u16v: uint16 = 0;
  var u64v: uint64 = 0;
  var f32v: float32 = 0.0;
  var f64v: float64 = 0.0;
  var bv: bool = false;
  unsafe {
    all_bits(s32);
    all_bits_u(u32v);
    print("i32 " + to_string(s32));
    print("u32 " + to_string(u32v));
    out_i8(i8v);
    out_i16(i16v);
    out_i64(i64v);
    out_u8(u8v);
    out_u16(u16v);
    out_u64(u64v);
    out_f32(f32v);
    out_f64(f64v);
    out_bool(bv);
    print("i8 " + to_string(i8v));
    print("i16 " + to_string(i16v));
    print("i64 " + to_string(i64v));
    print("u8 " + to_string(u8v));
    print("u16 " + to_string(u16v));
    print("u64 " + to_string(u64v));
    print("f32 " + to_string(f32v));
    print("f64 " + to_string(f64v));
    print("bool " + to_string(bv));
  }
}
`, 'widths', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'widths', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // -1 as an int32 and 4294967295 as a uint32 are the same four bytes: a sign extension where a zero
  // extension belongs shows up here as 4294967295 printed for i32, or -1 printed for u32.
  assert.equal(r.stdout.trimEnd(), [
    'i32 -1',
    'u32 4294967295',
    'i8 -128',
    'i16 -32768',
    'i64 -9223372036854775808',
    'u8 200',
    'u16 65535',
    'u64 18446744073709551615',
    'f32 0.10000000149011612',
    'f64 0.3333333333333333',
    'bool true',
  ].join('\n'), JSON.stringify(r.stdout));
});

test('two out parameters in one call both land', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn divmod(a: int32, b: int32, q: &mut int32, r: &mut int32) -> int32;

fn main() {
  var q: int32 = 0;
  var r: int32 = 0;
  unsafe {
    divmod(17, 5, q, r);
    print("q=" + to_string(q) + " r=" + to_string(r));
  }
}
`, 'divmod', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'divmod', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trimEnd(), 'q=3 r=2');
});

test('a byte count declared at the width C uses: int32 for a buffer in, and for a buffer out', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn fill_i32(buf: bytes(n), n: &mut int32) -> int32;
extern "C" fn make_i32(n: &mut int32) -> owned bytes(n);

fn main() {
  var n: int32 = 0;
  var buf = binary::zero(8);
  unsafe {
    fill_i32(buf, n);
    print("n=" + to_string(n));
    match binary::slice(buf, 0, n as uint64) {
      Ok(head) => { print("head=" + binary::hex_encode(head)); }
      Err(e) => { print("err " + e.code); }
    }
    let made = make_i32(n);
    print("out n=" + to_string(n) + " len=" + to_string(binary::len(made)));
    print("hex=" + binary::hex_encode(made));
  }
}
`, 'counts', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'counts', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // 4142434445 is "ABCDE": the five bytes C wrote into Ruu's own buffer. 780079 is three bytes,
  // 'x', NUL, 'y' - the NUL is data, so a NUL-terminated read would have printed len=1.
  assert.equal(r.stdout.trimEnd(), 'n=5\nhead=4142434445\nout n=3 len=3\nhex=780079', JSON.stringify(r.stdout));
});

test('a bool written as 7 is a located trap, not a truthy guess', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn out_bool_bad(p: &mut bool) -> int32;

fn main() {
  var bv: bool = false;
  unsafe {
    out_bool_bad(bv);
    print("after " + to_string(bv));
  }
}
`, 'badbool', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'badbool', 'program'), [], { cwd: dir });
  assert.notEqual(r.status, 0, 'a bool out parameter that is not 0 or 1 must not run on');
  assert.match(`${r.stdout}${r.stderr}`, /bool/);
  assert.match(`${r.stdout}${r.stderr}`, /badbool\.ruu:\d+:\d+/, 'the trap must be located at the call');
});

test('an out parameter must be &mut: a shared borrow is refused and names both spellings', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn all_bits(p: &int32) -> int32;

fn main() { print("x"); }
`, 'shared', lib);
  assert.notEqual(b.status, 0, 'a shared borrow of an out parameter must be refused');
  const out = `${b.stdout}${b.stderr}`;
  assert.match(out, /E0901/);
  assert.match(out, /shared borrow '&int32' where an out parameter needs '&mut int32'/);
  assert.match(out, /declared immutable/);
});

test('a borrow of a type that has no C width is refused, and the refusal names both shapes that cross', { skip }, () => {
  const lib = buildLib();
  // `&mut string` is the case: a C string out parameter hands back a POINTER, which is a different
  // question (who frees it) and not a width. The message has to name both shapes that DO cross, so a
  // person who tried the wrong one is not left guessing whether borrows cross at all.
  const b = build(`extern "C" fn f(p: &mut string) -> int32;

fn main() { print("x"); }
`, 'nostructout', lib);
  assert.notEqual(b.status, 0, '&mut string must be refused');
  const out = `${b.stdout}${b.stderr}`;
  assert.match(out, /E0901/);
  assert.match(out, /bool, int8\.\.int64, uint8\.\.uint64, float32 or float64/);
  assert.match(out, /a struct whose every field is one of those scalars/);
});

test('the caller cannot hand a C function an immutable binding to write into', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn all_bits(p: &mut int32) -> int32;

fn main() {
  let n: int32 = 5;
  unsafe { all_bits(n); }
  print(to_string(n));
}
`, 'immutable', lib);
  assert.notEqual(b.status, 0, 'passing a let to an out parameter must be refused');
  assert.match(`${b.stdout}${b.stderr}`, /not mutable|E0300/, `${b.stdout}${b.stderr}`);
});

test('&mut int64 still writes straight into the local, which is the shape that shipped', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn out_i64(p: &mut int64) -> int32;

fn main() {
  var v: int64 = 41;
  unsafe {
    out_i64(v);
    print(to_string(v));
  }
}
`, 'i64regression', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'i64regression', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trimEnd(), '-9223372036854775808');
});

test('a struct out parameter is filled by the library and copied back field by field', { skip }, () => {
  const lib = buildLib();
  const b = build(`struct Timespec { sec: int64, nsec: int64 }
struct Rec { year: int32, month: uint8, day: int16, frac: float64, flag: bool }

extern "C" fn get_ts(out: &mut Timespec) -> int32;
extern "C" fn fill_rec(out: &mut Rec) -> int32;

fn main() {
  var t = Timespec { sec: 0, nsec: 0 };
  var r = Rec { year: 0, month: 0, day: 0, frac: 0.0, flag: false };
  print("before " + to_string(t.sec) + " " + to_string(r.year) + " " + to_string(r.flag));
  unsafe {
    get_ts(t);
    fill_rec(r);
  }
  print("ts " + to_string(t.sec) + " " + to_string(t.nsec));
  print("rec " + to_string(r.year) + " " + to_string(r.month) + " " + to_string(r.day) + " " + to_string(r.frac) + " " + to_string(r.flag));
}
`, 'structout', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'structout', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The mixed-width record is the assertion that matters: -2026 through an int32_t*, 200 through a
  // uint8_t*, -3 through an int16_t*, 0.25 through a double* and true through an unsigned char*,
  // read back at the widths the Ruu struct declares. A layout disagreement shows up as a wrong
  // number here, not as a crash.
  assert.equal(r.stdout.trimEnd(), [
    'before 0 0 false',
    'ts 1234 5678',
    'rec -2026 200 -3 0.25 true',
  ].join('\n'), JSON.stringify(r.stdout));
});

test('a struct out parameter cannot reach a local that was never assigned', { skip }, () => {
  const lib = buildLib();
  // The local holds a POINTER to a block, so writing back into it needs a block to write into. The
  // definite-assignment pass already refuses this call, which is why the write-back can load the
  // block pointer without a "was this assigned" test of its own.
  const b = build(`struct Rec { year: int32, month: uint8, day: int16, frac: float64, flag: bool }
extern "C" fn fill_rec(out: &mut Rec) -> int32;

fn main() {
  var r: Rec;
  unsafe { fill_rec(r); }
  print(to_string(r.year));
}
`, 'unassigned', lib);
  assert.notEqual(b.status, 0, 'an unassigned struct local must not reach the call');
  assert.match(`${b.stdout}${b.stderr}`, /E0706/);
  assert.match(`${b.stdout}${b.stderr}`, /may be read before it is assigned/);
});

test('a struct with an owned field does not cross, and the refusal says what does', { skip }, () => {
  const lib = buildLib();
  const b = build(`struct Named { x: int32, label: string }
extern "C" fn f(out: &mut Named) -> int32;

fn main() { print("x"); }
`, 'ownedfield', lib);
  assert.notEqual(b.status, 0, 'a struct with a string field must not cross as an out parameter');
  const out = `${b.stdout}${b.stderr}`;
  assert.match(out, /E0901/);
  assert.match(out, /a struct whose every field is one of those scalars/);
});

test('a bool field written as 7 is a located trap, like a bool result', { skip }, () => {
  const lib = buildLib();
  const b = build(`struct Rec { year: int32, month: uint8, day: int16, frac: float64, flag: bool }
extern "C" fn fill_rec_bad(out: &mut Rec) -> int32;

fn main() {
  var r = Rec { year: 0, month: 0, day: 0, frac: 0.0, flag: false };
  unsafe { fill_rec_bad(r); }
  print(to_string(r.flag));
}
`, 'badflag', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'badflag', 'program'), [], { cwd: dir });
  assert.notEqual(r.status, 0, 'a bool field that is not 0 or 1 must not run on');
  assert.match(`${r.stdout}${r.stderr}`, /bool field that is neither 0 nor 1/);
  assert.match(`${r.stdout}${r.stderr}`, /badflag\.ruu:\d+:\d+/, 'the trap must be located at the call');
});

test('a field is a place: a scalar field and a record field both take what C wrote', { skip }, () => {
  const lib = buildLib();
  const b = build(`struct Inner { a: int32, b: uint8, c: float64, d: bool }
struct Outer { tag: int64, inner: Inner }

extern "C" fn fill_inner(out: &mut Inner) -> int32;
extern "C" fn set_tag(t: &mut int64) -> int32;

fn main() {
  var o = Outer { tag: 0, inner: Inner { a: 0, b: 0, c: 0.0, d: false } };
  print("before " + to_string(o.tag) + " " + to_string(o.inner.a) + " " + to_string(o.inner.d));
  unsafe {
    fill_inner(o.inner);
    set_tag(o.tag);
  }
  print("after " + to_string(o.tag) + " " + to_string(o.inner.a) + " " + to_string(o.inner.b) + " " + to_string(o.inner.c) + " " + to_string(o.inner.d));
}
`, 'fieldout', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'fieldout', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The record field is the one that needs the block pointer inside the field's slot, and the scalar
  // field is the one that writes straight into it. Both keep the value's identity: the struct was
  // built once and nothing was allocated on the way back.
  assert.equal(r.stdout.trimEnd(), 'before 0 0 false\nafter 77 -7 250 0.5 true', JSON.stringify(r.stdout));
});

test('a Vec element is refused by name, and the refusal says what the hazard is', { skip }, () => {
  const lib = buildLib();
  const b = build(`struct Inner { a: int32 }
extern "C" fn set_tag(t: &mut int64) -> int32;

fn main() {
  var v: Vec<Inner> = Vec::new();
  v.push(Inner { a: 0 });
  unsafe { set_tag(v[0].a as int64); }
  print("x");
}
`, 'element', lib);
  // `v[0].a` is not the case here (it is an int32 read into an int64 param); what matters is that a
  // real element borrow is refused. The line below is the one the emitter sees.
  const b2 = build(`struct Inner { a: int32 }
extern "C" fn out_i32(p: &mut int32) -> int32;

fn main() {
  var v: Vec<Inner> = Vec::new();
  v.push(Inner { a: 0 });
  unsafe { out_i32(v[0].a); }
  print("x");
}
`, 'element2', lib);
  assert.notEqual(b2.status, 0, 'a Vec element out parameter must be refused');
  const out = `${b2.stdout}${b2.stderr}`;
  assert.match(out, /E-BACKEND/);
  assert.match(out, /a Vec element is refused because the call itself can grow or shrink the buffer/);
  assert.match(out, /bounds checked against a length the call has changed/);
});

test('a record and a field of that record in one call is refused by the borrow checker, in either order', { skip }, () => {
  const lib = buildLib();
  const head = `struct Inner { a: int32, b: uint8, c: float64, d: bool }
extern "C" fn alias_a(i: &mut Inner, a: &mut int32) -> int32;
extern "C" fn alias_b(a: &mut int32, i: &mut Inner) -> int32;

fn main() {
  var i = Inner { a: 0, b: 0, c: 0.0, d: false };
  var j = Inner { a: 0, b: 0, c: 0.0, d: false };
`;
  // The record first, then a field of it: the check that fires is the one on the local, because the
  // field was already recorded when the local arrives.
  // THE BORROW CHECKER GETS THERE FIRST, and that is the finding: `alias_a(i, i.a)` is refused as
  // E0702 "cannot borrow 'i.a' mutably while it is already borrowed mutably", so the aliasing shape
  // never reaches the emitter at all. The emitter keeps its own refusal for the shapes the checker's
  // place rules do not model, and this test asserts the rule that actually fires rather than the one
  // I expected.
  const recordFirst = build(head + `  unsafe { alias_a(i, i.a); }
  print("x");
}
`, 'alias-record-first', lib);
  assert.notEqual(recordFirst.status, 0, 'a record and a field of it must be refused');
  assert.match(`${recordFirst.stdout}${recordFirst.stderr}`, /E0702/);
  assert.match(`${recordFirst.stdout}${recordFirst.stderr}`, /cannot borrow 'i\.a' mutably while it is already borrowed mutably/);
  // The field first, then the record: the other direction, and a different branch of the same check.
  const fieldFirst = build(head + `  unsafe { alias_b(i.a, i); }
  print("x");
}
`, 'alias-field-first', lib);
  assert.notEqual(fieldFirst.status, 0, 'a field and its record must be refused in this order too');
  assert.match(`${fieldFirst.stdout}${fieldFirst.stderr}`, /E0702/);
  // The control, so the refusal cannot be passing because fields never cross: a field of a DIFFERENT
  // record is not an alias and builds.
  const control = build(head + `  unsafe { alias_a(i, j.a); }
  print("x");
}
`, 'alias-control', lib);
  assert.equal(control.status, 0, `a field of another record is not an alias and must build: ${control.stdout}${control.stderr}`);
});
