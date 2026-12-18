// The C ABI says who owns a string result, and the wrong answer is no longer a heap corruption.
//
// THE DEFECT THIS REPLACES: `extern "C" fn borrowed() -> string` used to mean "Ruu adopts and frees
// the pointer". A C function returning a static buffer - every getter in every C library: sqlite3_errmsg,
// strerror, getenv, zlibVersion - was therefore freed by us, and the program died in the allocator with
// `free(): invalid pointer` and exit 134, from a declaration that typechecked. docs/FFI.md documented it
// as trap 1 and tests/ffi_traps_documented.test.js asserted it.
//
// THE RULE NOW: a string result says which side owns it, and there is no default.
//   -> owned string     the C side allocated it with the C allocator; Ruu adopts and frees it.
//   -> borrowed string  the C side keeps it; Ruu COPIES the bytes and never frees the pointer.
// A declaration that says neither is E0901 at build, because guessing is what corrupted the heap.
//
// THE CONTROL THAT MAKES THIS EVIDENCE RATHER THAN A GREEN: a test that only asserts "exit 0" would
// also pass for a fix that stopped freeing anything at all - option 3 in borrowed clothing. So the C
// side mutates the static buffer AFTER the borrowed call returns, and the Ruu string must still read
// the original bytes. Copied, it survives; aliased, it reads the new ones.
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
const dir = mkdtempSync(join(tmpdir(), 'ruu-borrowed-return-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// One static buffer, so `scramble` overwrites exactly what `borrowed` returned.
const MYLIB = `
#include <stdlib.h>
#include <string.h>

static char buf[16];

const char* borrowed(void) { strcpy(buf, "borrowed"); return buf; }
const char* scramble(void) { strcpy(buf, "SCRAMBLED"); return buf; }
const char* owned_str(void) { char* p = malloc(8); strcpy(p, "owned"); return p; }
const char* nul_ret(void) { return 0; }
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

test('a borrowed return is copied, so a later write to the C buffer does not reach it', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn borrowed() -> borrowed string;
extern "C" fn scramble() -> borrowed string;

fn main() {
  unsafe {
    let a = borrowed();
    let b = scramble();
    print(a);
    print(b);
  }
}
`, 'borrowed', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'borrowed', 'program'), [], { cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // If `a` were an alias of the C buffer it would read SCRAMBLED, which is exactly the shape the
  // copy exists to make impossible.
  assert.equal(r.stdout.trimEnd(), 'borrowed\nSCRAMBLED', `the borrowed string must keep its own bytes: ${JSON.stringify(r.stdout)}`);
});

test('an owned return is adopted and freed, and a borrowed one is not freed at all', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn owned_str() -> owned string;
extern "C" fn borrowed() -> borrowed string;

fn main() {
  unsafe {
    print(owned_str());
    print(borrowed());
    print("after both");
  }
}
`, 'owned', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'owned', 'program'), [], { cwd: dir });
  // The owned result is freed at scope end by the ordinary machinery; if the borrowed one were also
  // adopted, this is where the allocator would abort.
  assert.equal(r.status, 0, `expected a clean exit, got ${r.status}/${r.signal}: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trimEnd(), 'owned\nborrowed\nafter both');
});

test('owned on a static return still aborts, which is the trap that remains for the wrong word', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn borrowed() -> owned string;

fn main() {
  unsafe { print(borrowed()); print("after"); }
}
`, 'wrongword', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'wrongword', 'program'), [], { cwd: dir });
  assert.ok(r.status === 134 || r.signal === 'SIGABRT', `an owned declaration on a static return must still abort, got ${r.status}/${r.signal}`);
  assert.match(`${r.stdout}${r.stderr}`, /free\(\): /);
});

test('a declaration that says neither word is refused at build', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn borrowed() -> string;

fn main() {
  unsafe { print(borrowed()); }
}
`, 'noword', lib);
  assert.notEqual(b.status, 0, 'a string return with no owner must not build');
  assert.match(`${b.stdout}${b.stderr}`, /E0901/);
  assert.match(`${b.stdout}${b.stderr}`, /owned string/);
  assert.match(`${b.stdout}${b.stderr}`, /borrowed string/);
});

test('a NULL from a borrowed return is a located trap, not a strlen on address zero', { skip }, () => {
  const lib = buildLib();
  const b = build(`extern "C" fn nul_ret() -> borrowed string;

fn main() {
  unsafe { print(nul_ret()); }
}
`, 'nullret', lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = sh(join(dir, 'nullret', 'program'), [], { cwd: dir });
  assert.notEqual(r.status, 0, 'a null return must not run on');
  assert.match(`${r.stdout}${r.stderr}`, /null string pointer/);
  assert.match(`${r.stdout}${r.stderr}`, /nullret\.ruu:\d+:\d+/, 'the trap must be located at the call');
});
