// The Android sqlite archive is compiled freestanding against compiler/backend/vendor/sqlite/shim,
// which declares bionic's struct stat by hand. It once lacked __pad1 after st_rdev and made
// st_blksize a long, so st_size landed at 40 instead of 48: every fstat() in sqlite's unix VFS read
// the padding as the file size, got zero, and the next page read failed as SQLITE_CORRUPT 11 on a
// real device while the host build was fine. This test compiles the shim for aarch64-linux-android
// and prints the offsets the compiler actually produced, so a drift fails here instead of on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const shim = shimDir;
const zig = process.env.RUU_ZIG || 'zig';
const have = (() => { try { execFileSync(zig, ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the sqlite shim lays bionic struct stat out where the device does', { skip: !have, timeout: 180000 }, () => {
  assert.ok(shim && existsSync(shim), `the include directory build.sh names must exist: ${shim}`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-shim-'));
  try {
    // A freestanding program cannot print, so the probe writes its answer into a global the host
    // reads back from the object file with nm/objdump: simpler is to emit the numbers as the
    // linker's own symbols, one array of the measured offsets.
    const probe = join(dir, 'probe.c');
    writeFileSync(probe, [
      // time.h first: the shim's sys/stat.h embeds struct timespec and expects it declared, which
      // is the order sqlite3.c itself uses.
      '#include <time.h>',
      '#include <sys/stat.h>',
      'const unsigned long ruu_probe[4] = {',
      '  __builtin_offsetof(struct stat, st_size),',
      '  __builtin_offsetof(struct stat, st_blocks),',
      '  sizeof(struct stat),',
      '  __builtin_offsetof(struct stat, st_blksize),',
      '};',
      '',
    ].join('\n'));
    const obj = join(dir, 'probe.o');
    const cc = spawnSync(zig, ['cc', '-target', 'aarch64-linux-android', '-ffreestanding', '-isystem', shim, '-c', probe, '-o', obj], { encoding: 'utf8' });
    assert.equal(cc.status, 0, `the shim must compile for aarch64-linux-android: ${cc.stderr}`);
    // The four values are .rodata; read them out of the object's hex dump.
    const od = spawnSync('objdump', ['-s', '-j', '.rodata', obj], { encoding: 'utf8' });
    assert.equal(od.status, 0, 'objdump must be able to read the object');
    // objdump -s prints four bytes per group, in memory order, four groups per line. The four
    // values are 8-byte unsigned longs, so each is two little-endian 32-bit groups.
    const groups = [];
    for (const line of od.stdout.split('\n')) {
      const m = /^ [0-9a-f]+ ((?:[0-9a-f]{8} ){1,4})/.exec(line);
      if (!m) continue;
      for (const g of m[1].trim().split(/\s+/)) {
        groups.push(parseInt(g.match(/../g).reverse().join(''), 16));
      }
    }
    const words = [];
    for (let i = 0; i + 1 < groups.length; i += 2) words.push(groups[i] + groups[i + 1] * 4294967296);
    assert.deepEqual(words.slice(0, 4), [48, 64, 128, 56],
      `bionic aarch64 wants st_size at 48, st_blocks at 64, sizeof 128, st_blksize at 56; the shim produced ${words.slice(0, 4).join(', ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
