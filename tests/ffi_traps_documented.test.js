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
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
  // Section 2 says a `-> string` result is a NUL-terminated read, which is a contract rather than a
  // defect. A failure here means that changed: update section 2 of docs/FFI.md.
  const lib = buildLib();
  const r = buildAndRun('extern "C" fn with_nul() -> string;\n\nfn main() {\n  unsafe {\n    let s = with_nul();\n    print(to_string(string::byte_len(s)));\n    print(s);\n  }\n}\n', 'nul', lib);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '1\na\n', 'the page documents four bytes in and one byte out');
});

test('section 2: the length-carrying return the item closed against is not in this tree', () => {
  // Section 2 says the shape is refused, with these two codes. A failure here means the shape
  // landed: rewrite section 2 of docs/FFI.md to use it, and delete this test.
  const owned = join(dir, 'owned.ruu');
  writeFileSync(owned, 'extern "C" fn f(len: &mut int64) -> owned bytes(len);\n\nfn main() { }\n');
  const a = sh(process.execPath, [cli, 'check', owned], { cwd: root });
  assert.notEqual(a.status, 0, 'owned bytes(len) parsed, so the length-carrying return landed');
  assert.match(a.stderr, /error\[E0400\]/, a.stderr);

  const mut = join(dir, 'mutparam.ruu');
  writeFileSync(mut, 'extern "C" fn f(len: &mut int64) -> int64;\n\nfn main() { }\n');
  const b = sh(process.execPath, [cli, 'check', mut], { cwd: root });
  assert.notEqual(b.status, 0, '&mut int64 became an extern parameter');
  assert.match(b.stderr, /error\[E0901\]/, b.stderr);
});

const TO_UTF8 = 'fn main() {\n  let b = binary::concat(binary::from_utf8("a"), binary::zero(1));\n  match binary::to_utf8(b) {\n    Ok(s) => { print("ok, " + to_string(string::byte_len(s)) + " byte(s)"); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n';

test('section 3: binary::to_utf8 accepts a NUL on the interpreter', () => {
  const app = join(dir, 'utf8interp.ruu');
  writeFileSync(app, TO_UTF8);
  const r = sh(process.execPath, [cli, 'run', app], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'ok, 2 byte(s)\n');
});

test('section 3: binary::to_utf8 traps on a NUL under llvm', { skip }, () => {
  // A failure here means the defect is fixed: delete section 3 of docs/FFI.md and this test.
  const app = join(dir, 'utf8llvm.ruu');
  writeFileSync(app, TO_UTF8);
  const out = join(dir, 'utf8llvm');
  const built = sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--out=${out}`], { cwd: root });
  assert.equal(built.status, 0, built.stderr);
  const r = sh(join(out, 'program'), [], { cwd: dir });
  assert.equal(r.status, 1, `expected the documented trap, got ${r.status}: ${r.stdout}`);
  assert.match(r.stderr, /binary::to_utf8: a NUL character in a string is not supported on this backend/);
});

test('section 4: the Android cross toolchain has no bionic headers', { skip }, () => {
  // A failure in the first half means the headers arrived in the toolchain: delete section 4 of
  // docs/FFI.md and this test. A failure in the second half means the shared set moved or stopped
  // working, which is the half the page tells a reader to use.
  const c = join(dir, 'hdr.c');
  writeFileSync(c, '#include <stdio.h>\nint main(void) { printf("hi\\n"); return 0; }\n');
  const r = sh(zig, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-c', c, '-o', join(dir, 'hdr.o')]);
  assert.notEqual(r.status, 0, 'zig cc compiled a file that includes <stdio.h> for Android');
  assert.match(r.stderr, /stdio\.h.*file not found/);
});

test('section 4: the shared bionic set is what makes that file compile', { skip }, () => {
  // A failure here means the set moved or a header left it: update section 4 of docs/FFI.md.
  const set = join(root, 'compiler', 'backend', 'vendor', 'bionic', 'include');
  const names = readdirSync(set, { recursive: true }).map(String).filter((n) => n.endsWith('.h')).sort();
  assert.equal(names.length, 20, `the set now carries ${names.length} headers; section 4 says 20`);
  const lines = names.reduce((n, f) => n + readFileSync(join(set, f), 'utf8').split('\n').length - 1, 0);
  assert.equal(lines, 544, `the set now holds ${lines} lines; section 4 says 544`);
  for (const h of ['stdio.h', 'stdlib.h', 'string.h']) {
    assert.ok(names.includes(h), `section 4 names ${h} and the set no longer carries it`);
  }
  const c = join(dir, 'hdr_set.c');
  writeFileSync(c, '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint probe(void) { void *p = malloc(4); memset(p, 0, 4); free(p); return 0; }\n');
  const o = join(dir, 'hdr_set.o');
  const r = sh(zig, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-fno-sanitize=undefined', '-isystem', set, '-c', c, '-o', o]);
  assert.equal(r.status, 0, `the shared set no longer compiles a libc-including file: ${r.stderr}`);
  assert.ok(existsSync(o), 'the object was not written');
});
