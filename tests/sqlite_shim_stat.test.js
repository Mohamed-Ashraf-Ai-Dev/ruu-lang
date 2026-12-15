// The vendored sqlite shim declares bionic's struct stat by hand, because zig ships no bionic
// headers. That layout is the ABI: the device's libc.so writes the struct into the caller's buffer,
// so a field at the wrong offset reads whatever happens to be there and a struct smaller than the
// one the platform writes is an overflow on every stat() call.
//
// It used to declare the aarch64 layout for every Android ABI. On x86_64 that made sizeof 128 where
// bionic writes 144, so every stat() overwrote 16 bytes past the object and st_mode read st_nlink;
// the sqlite open probe on the API 30 emulator created its db file and then died before its first
// print. These tests compile the shim for each ABI and prove, in both directions, that it accepts
// only the layout of the ABI it is being built for: the matching layout compiles, the other ABI's
// layout fails with a static assertion, and a third ABI fails with the #error rather than silently
// inheriting one of the two.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The headers this archive is compiled against, taken from build.sh rather than written here.
// The shared-bionic change moved them from vendor/sqlite/shim to vendor/bionic/include and
// deleted the old directory; a path written here by hand outlived it and turned this test into
// a pile of compiler errors about a missing <time.h> on a tree where the shim was fine.
const sqliteVendor = join(root, 'compiler/backend/vendor/sqlite');
const shimDir = (() => {
  const m = /-isystem\s+"?\$DIR\/([^"\s]+)"?/.exec(readFileSync(join(sqliteVendor, 'build.sh'), 'utf8'));
  return m ? join(sqliteVendor, m[1]) : null;
})();
const SHIM = shimDir;
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = ZIG ? {} : { skip: 'needs a zig toolchain' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-sqliteshim-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The two layouts, copied from compiler/backend/llvm.js, which is where the runtime declares the
// same struct for the same ABIs. The reference is what bionic writes; the shim is what the archive
// is compiled against.
const LAYOUT = {
  x86_64: `
struct reference_stat {
  unsigned long long st_dev; unsigned long st_ino; unsigned long st_nlink;
  unsigned int st_mode; unsigned int st_uid; unsigned int st_gid; unsigned int __pad0;
  unsigned long long st_rdev; long long st_size; long st_blksize; long st_blocks;
  struct timespec st_atim; struct timespec st_mtim; struct timespec st_ctim;
  long __unused[3];
};
_Static_assert(sizeof(struct reference_stat) == 144, "reference x86_64 size");
_Static_assert(__builtin_offsetof(struct reference_stat, st_nlink) == 16, "reference x86_64 st_nlink");
_Static_assert(__builtin_offsetof(struct reference_stat, st_mode) == 24, "reference x86_64 st_mode");
_Static_assert(sizeof(struct stat) == sizeof(struct reference_stat), "the shim is not the x86_64 layout");
_Static_assert(__builtin_offsetof(struct stat, st_nlink) == 16, "the shim has st_nlink at the wrong offset");
_Static_assert(__builtin_offsetof(struct stat, st_mode) == 24, "the shim has st_mode at the wrong offset");
`,
  aarch64: `
struct reference_stat {
  unsigned long long st_dev; unsigned long long st_ino; unsigned int st_mode;
  unsigned int st_nlink; unsigned int st_uid; unsigned int st_gid;
  unsigned long long st_rdev; unsigned long __pad1; long long st_size;
  int st_blksize; int __pad2; long st_blocks;
  struct timespec st_atim; struct timespec st_mtim; struct timespec st_ctim;
  unsigned int __unused4; unsigned int __unused5;
};
_Static_assert(sizeof(struct reference_stat) == 128, "reference aarch64 size");
_Static_assert(__builtin_offsetof(struct reference_stat, st_mode) == 16, "reference aarch64 st_mode");
_Static_assert(__builtin_offsetof(struct reference_stat, st_nlink) == 20, "reference aarch64 st_nlink");
_Static_assert(sizeof(struct stat) == sizeof(struct reference_stat), "the shim is not the aarch64 layout");
_Static_assert(__builtin_offsetof(struct stat, st_mode) == 16, "the shim has st_mode at the wrong offset");
_Static_assert(__builtin_offsetof(struct stat, st_nlink) == 20, "the shim has st_nlink at the wrong offset");
`,
};

function compile(target, layout) {
  assert.ok(SHIM && existsSync(SHIM), `the include directory build.sh names must exist: ${SHIM}`);
  const src = join(dir, `probe_${target}_${layout}.c`);
  const obj = join(dir, `probe_${target}_${layout}.o`);
  // <time.h> first, exactly as sqlite3.c reaches struct timespec before sys/stat.h.
  writeFileSync(src, `#include <time.h>\n#include <sys/stat.h>\n${LAYOUT[layout]}\n`);
  const r = spawnSync(ZIG, ['cc', '-target', target, '-ffreestanding', '-isystem', SHIM, '-c', src, '-o', obj],
    { encoding: 'utf8', timeout: 120000 });
  return { code: r.status, text: (r.stdout || '') + (r.stderr || ''), obj };
}

test('the shim is the x86_64 layout when built for x86_64', skip, () => {
  const r = compile('x86_64-linux-android', 'x86_64');
  assert.equal(r.code, 0, `the shim must compile against the x86_64 layout:\n${r.text}`);
});

test('the shim is the aarch64 layout when built for aarch64', skip, () => {
  const r = compile('aarch64-linux-android', 'aarch64');
  assert.equal(r.code, 0, `the shim must compile against the aarch64 layout:\n${r.text}`);
});

// The mirror pair. Without these, a single layout could be used for both ABIs again and only the
// half that happened to be right would be checked.
test('the aarch64 layout is refused for x86_64, and the failure names the field', skip, () => {
  const r = compile('x86_64-linux-android', 'aarch64');
  assert.notEqual(r.code, 0, 'the aarch64 layout must not compile for x86_64');
  assert.match(r.text, /the shim is not the aarch64 layout/, 'the refusal must come from the shim assert, not from something else');
});

test('the x86_64 layout is refused for aarch64', skip, () => {
  const r = compile('aarch64-linux-android', 'x86_64');
  assert.notEqual(r.code, 0, 'the x86_64 layout must not compile for aarch64');
  assert.match(r.text, /the shim is not the x86_64 layout/, 'the refusal must come from the shim assert');
});

test('a third ABI is a compile error, not one of the two layouts by default', skip, () => {
  const r = compile('arm-linux-androideabi', 'aarch64');
  assert.notEqual(r.code, 0, 'an ABI with no declared layout must not compile');
  assert.match(r.text, /no bionic struct stat layout for this ABI/, 'the shim must say where to read the layout from');
});
