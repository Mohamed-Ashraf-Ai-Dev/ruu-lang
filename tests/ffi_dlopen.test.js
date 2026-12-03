import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// ffi:: the run-time half of the C ABI: dlopen a shared library the compiler never saw, resolve
// a symbol, and call it through one of the two shapes. The library is built here with the same
// toolchain the program is built with, so the test proves the call really crosses.
const dir = mkdtempSync(join(tmpdir(), 'ruu-ffi-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const ZIG = process.env.RUU_ZIG;
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;

const C_SRC = `#include <stdint.h>
int64_t t_add(int64_t a, int64_t b) { return a + b; }
double t_mul(double a, double b) { return a * b; }
int64_t t_seven(int64_t a, int64_t b, int64_t c, int64_t d, int64_t e, int64_t f, int64_t g) { return a + b + c + d + e + f + g; }
`;

// The shared library, built with the same zig the program is built with.
const lib = join(dir, 'libt.so');
const haveLib = (() => {
  if (!ZIG) return false;
  writeFileSync(join(dir, 't.c'), C_SRC);
  const b = spawnSync(ZIG, ['cc', '-shared', '-fPIC', '-o', lib, join(dir, 't.c')], { encoding: 'utf8' });
  return b.status === 0;
})();
const needLib = !haveLib && 'needs RUU_ZIG to build the shared library';

const CALLER = `fn main() {
  unsafe {
    let h = ffi::open("${lib}");
    if core::is_err(&h) {
      print("open " + core::error_code(&h));
    } else {
      let handle = core::unwrap_or(&h, 0);
      let a: Vec<int64> = Vec::from([40, 2]);
      let p = ffi::sym(handle, "t_add");
      if core::is_err(&p) {
        print("sym " + core::error_code(&p));
      } else {
        let r = ffi::call_i64(core::unwrap_or(&p, 0), &a);
        if core::is_ok(&r) { print("add " + to_string(core::unwrap_or(&r, -1))); } else { print("call " + core::error_code(&r)); }
      }
      let d: Vec<float64> = Vec::from([1.5, 4.0]);
      let rd = ffi::call_f64(core::unwrap_or(&ffi::sym(handle, "t_mul"), 0), &d);
      print("mul " + to_string(core::unwrap_or(&rd, -1.0)));
      let miss = ffi::sym(handle, "t_nope");
      print("missing " + core::error_code(&miss));
      print("close " + to_string(core::is_ok(&ffi::close(handle))));
    }
    print("close0 " + to_string(core::is_ok(&ffi::close(0))));
  }
}`;

function native(src, extra = []) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const out = join(dir, `b${n++}`);
  const b = run([RUU, 'build', p, '--backend=llvm', '--allow=ffi', `--out=${out}`, ...extra]);
  assert.equal(b.status, 0, `llvm compiles it: ${b.stderr}`);
  return spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
}

test('the native binary dlopens a library, calls both shapes and reports a missing symbol', { skip: needLib }, () => {
  const r = native(CALLER);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'add 42\nmul 6.0\nmissing ffi::no_symbol\nclose true\nclose0 true\n');
});
test('a library that is not there is an Err, not a trap', { skip: needLib }, () => {
  const src = `fn main() {
  unsafe {
    let h = ffi::open("/nonexistent/libruu-nope.so");
    print(to_string(core::is_err(&h)) + " " + core::error_code(&h));
  }
}`;
  assert.equal(native(src).stdout, 'true ffi::open_failed\n');
});
test('a call with more than six arguments is refused instead of reading past them', { skip: needLib }, () => {
  const src = `fn main() {
  unsafe {
    let h = ffi::open("${lib}");
    let f = core::unwrap_or(&ffi::sym(core::unwrap_or(&h, 0), "t_seven"), 0);
    let a: Vec<int64> = Vec::from([1, 2, 3, 4, 5, 6, 7]);
    let r = ffi::call_i64(f, &a);
    print(to_string(core::is_err(&r)) + " " + core::error_code(&r));
  }
}`;
  assert.equal(native(src).stdout, 'true ffi::too_many_args\n');
});
test('the interpreter and the js backend refuse ffi:: with Err(ffi::unsupported_backend)', { skip: needLib }, () => {
  const p = join(dir, `r${n++}.ruu`);
  writeFileSync(p, CALLER);
  const interp = run([RUU, 'run', p]);
  assert.equal(interp.stdout, 'open ffi::unsupported_backend\nclose0 false\n');
  const out = join(dir, `j${n++}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, 'open ffi::unsupported_backend\nclose0 false\n');
  assert.equal(js.stderr, '');
});
test('wasm refuses ffi:: at build time', { skip: needLib }, () => {
  const p = join(dir, `w${n++}.ruu`);
  writeFileSync(p, CALLER);
  const b = run([RUU, 'build', p, '--backend=wasm', '--allow=ffi', `--out=${join(dir, `w${n++}`)}`]);
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /'ffi::open' is not in this build target: ffi:: loads a shared library at run time/);
});
test('ffi:: needs the ffi capability, the same one extern "C" needs', { skip: needLib }, () => {
  const p = join(dir, `c${n++}.ruu`);
  writeFileSync(p, CALLER);
  const b = run([RUU, 'build', p, '--backend=llvm', '--allow=fs.read', `--out=${join(dir, `c${n++}`)}`]);
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /uses ffi::open and needs the 'ffi' capability/);
});
test('ffi:: calls need an unsafe block, the same rule extern "C" has', { skip: needLib }, () => {
  const src = `fn main() {
  let h = ffi::open("${lib}");
  print(to_string(core::is_ok(&h)));
}`;
  const p = join(dir, `u${n++}.ruu`);
  writeFileSync(p, src);
  const checked = run([RUU, 'check', p]);
  assert.notEqual(checked.status, 0);
  assert.match(checked.stderr, /error\[E0310\]: 'ffi::open' calls into foreign code and may only be used inside an 'unsafe' block/);
  // The same program inside unsafe compiles and runs.
  const ok = join(dir, `u${n++}.ruu`);
  writeFileSync(ok, `fn main() {\n  unsafe {\n    let h = ffi::open("${lib}");\n    print(to_string(core::is_ok(&h)));\n  }\n}`);
  const r = run([RUU, 'run', ok]);
  assert.equal(r.stdout, 'false\n', r.stderr); // no dlopen on the interpreter, so it is an Err
});
