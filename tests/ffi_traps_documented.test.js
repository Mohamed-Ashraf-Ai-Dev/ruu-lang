// A drift gate for docs/FFI.md, not a statement of what the boundary ought to do.
//
// The FFI page documents four defects at the C boundary, each with the output it produces today,
// because a reader who hits them needs to know what they are looking at. Every one of them is an
// open defect, so every one of them will be fixed - and when it is, the page becomes a description
// of a language we no longer ship. This test is what makes that visible: it rebuilds the C library,
// runs the same programs, and asserts the behaviour the page documents. A failure here means
// "update the FFI page", never "the fix is wrong".
//
// The four sections are 1 (a borrowed string), 2 (a NUL in a buffer), 3 (binary::to_utf8 on a NUL)
// and 4 (no bionic headers for the Android target). Without zig neither the C library nor the llvm
// build exists, and the test skips with that reason rather than passing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-ffi-traps-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'no RUU_ZIG, so zig cc and the llvm backend are unavailable';

// The C side of sections 1 and 2, exactly as the page prints it.
const MYLIB = `
#include <stdlib.h>
#include <string.h>

const char* borrowed(void) { static char buf[16]; strcpy(buf, "borrowed"); return buf; }

const char* with_nul(void) {
  char* p = malloc(4);
  p[0] = 'a'; p[1] = 0; p[2] = 'b'; p[3] = 0;
  return p;
}
`;

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
}

function buildLib() {
  const c = join(dir, 'mylib.c');
  const o = join(dir, 'mylib.o');
  const a = join(dir, 'libmylib.a');
  writeFileSync(c, MYLIB);
  const cc = sh(zig, ['cc', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  const ar = sh(zig, ['ar', 'rcs', a, o]);
  assert.equal(ar.status, 0, ar.stderr);
  return a;
}

function buildAndRun(source, name, link) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  const out = join(dir, name);
  const built = sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--link=${link}`, `--out=${out}`], { cwd: root });
  assert.equal(built.status, 0, `build: ${built.stderr}`);
  return sh(join(out, 'program'), [], { cwd: dir, timeout: 20000 });
}

test('section 1: a C function returning a borrowed string dies at the free', { skip }, () => {
  // A failure here means the defect is fixed: delete section 1 of docs/FFI.md and this test.
  const lib = buildLib();
  const r = buildAndRun('extern "C" fn borrowed() -> string;\n\nfn main() {\n  unsafe {\n    print(borrowed());\n    print("after the call");\n  }\n}\n', 'borrow', lib);
  // 134 in a shell is 128 + SIGABRT; node reports the signal instead of the status.
  assert.ok(r.status === 134 || r.signal === 'SIGABRT', `expected the documented abort, got status ${r.status} signal ${r.signal}: ${r.stdout}${r.stderr}`);
  // The wording is glibc's, and which word it prints depends on what it finds in the block header:
  // `free(): invalid pointer` and `free(): invalid size` are the same event, so the family is what
  // is asserted and the actual line is carried into the failure. The abort above is what keeps this
  // from passing on a program that exits cleanly.
  const output = `${r.stdout}${r.stderr}`;
  assert.match(output, /free\(\): /, `expected glibc to report the bad free, and it printed: ${JSON.stringify(output)}`);
});

test('section 2: a buffer with NUL bytes comes back truncated to the first one', { skip }, () => {
  // A failure here means the defect is fixed: delete section 2 of docs/FFI.md and this test.
  const lib = buildLib();
  const r = buildAndRun('extern "C" fn with_nul() -> string;\n\nfn main() {\n  unsafe {\n    let s = with_nul();\n    print(to_string(string::byte_len(s)));\n    print(s);\n  }\n}\n', 'nul', lib);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '1\na\n', 'the page documents four bytes in and one byte out');
});

const TO_UTF8 = 'fn main() {\n  let b = binary::concat(binary::from_utf8("a"), binary::zero(1));\n  match binary::to_utf8(b) {\n    Ok(s) => { print("ok, " + to_string(string::byte_len(s)) + " byte(s)"); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n';

test('section 3: binary::to_utf8 reports a NUL as a named error, on every backend', { skip }, () => {
  // Section 3 used to document a divergence: Ok on the interpreter, a trap on llvm. It is closed, and
  // this asserts the closed contract rather than the page's old text - one fixture, four backends,
  // the same line from each. A failure here means a backend has drifted, not that the page is stale.
  const app = join(dir, 'utf8nul.ruu');
  writeFileSync(app, TO_UTF8);
  const run = (cmd, args, cwd) => sh(cmd, args, { cwd });
  const interp = run(process.execPath, [cli, 'run', app], dir);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, 'err binary::nul_in_string\n', 'interpreter');
  for (const backend of ['js', 'wasm', 'llvm']) {
    const out = join(dir, `utf8nul-${backend}`);
    const built = sh(process.execPath, [cli, 'build', app, `--backend=${backend}`, `--out=${out}`], { cwd: root });
    assert.equal(built.status, 0, `${backend}: ${built.stderr}`);
    const prog = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
    const r = backend === 'llvm' ? sh(prog, [], { cwd: dir }) : sh(process.execPath, [prog], { cwd: dir });
    assert.equal(r.status, 0, `${backend}: ${r.stderr}`);
    assert.equal(r.stdout, 'err binary::nul_in_string\n', backend);
  }
});

test('section 4: the Android cross toolchain has no bionic headers', { skip }, () => {
  // A failure here means the headers arrived: delete section 4 of docs/FFI.md and this test.
  const c = join(dir, 'hdr.c');
  writeFileSync(c, '#include <stdio.h>\nint main(void) { printf("hi\\n"); return 0; }\n');
  const r = sh(zig, ['cc', '-target', 'aarch64-linux-android', '-c', c, '-o', join(dir, 'hdr.o')]);
  assert.notEqual(r.status, 0, 'zig cc compiled a file that includes <stdio.h> for Android');
  assert.match(r.stderr, /stdio\.h.*file not found/);
});
