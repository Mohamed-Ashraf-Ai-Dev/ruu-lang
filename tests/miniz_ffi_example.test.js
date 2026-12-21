// examples/miniz-ffi: a real library, real binary data, and the length carried across the C
// boundary. miniz's heap API returns a malloc'd buffer and writes the byte count into an out
// parameter, and the payload holds NUL bytes by nature - so a `string` return would come back as
// the first fragment, exit 0, and the program would inflate a fragment and call it success.
//
// Backends: the host run is the proof; the interpreter refuses extern "C" by name; the android
// case is a cross-build against the arm64 archive, which is a build and not a run (no device or
// emulator here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('../examples/miniz-ffi/main.ruu', import.meta.url).pathname;
const vendorDir = new URL('../compiler/backend/vendor/miniz/', import.meta.url).pathname;
const hostArchive = join(vendorDir, 'libminiz-host.a');
const androidArchive = join(vendorDir, 'libminiz-android-arm64.a');
const dir = mkdtempSync(join(tmpdir(), 'ruu-mzffi-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ensureArchives() {
  if (existsSync(hostArchive) && existsSync(androidArchive)) return;
  const r = spawnSync('sh', [join(vendorDir, 'build.sh')], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 900000 });
  assert.equal(r.status, 0, `miniz build.sh failed: ${(r.stdout + r.stderr).slice(-600)}`);
}

test('miniz-ffi: 22 KB with 64 NUL bytes compress, inflate and compare byte for byte', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureArchives();
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--link=${hostArchive}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 180000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  const comp = /^compressed (\d+) bytes, out parameter says (\d+), input (\d+)$/.exec(lines[0]);
  assert.ok(comp, r.stdout);
  // The returned length and the length C wrote through the out parameter are the same number, and
  // it is the real compressed size, not a strlen that stopped at the first NUL.
  assert.equal(comp[1], comp[2], 'the block length and the out parameter must agree');
  assert.equal(comp[3], '22064', 'the input is the text twice around 64 NUL bytes');
  assert.ok(Number(comp[1]) < 22064, 'compression has to have compressed');
  // The probe count, not just compression. miniz's flags word is the match-probe count, so
  // flags=0 disables match probing and this fixture then comes out at 13681 bytes instead of
  // 147 - while still round-tripping, which is why the earlier assertion cannot see it.
  assert.ok(Number(comp[1]) < 2000, `the compressor has to be probing matches: ${comp[1]} bytes is what a probe count of 0 gives for this fixture`);
  assert.match(lines[1], /^input holds 64 NUL bytes, the compressed payload holds \d+$/);
  const inf = /^inflated (\d+) bytes, out parameter says (\d+)$/.exec(lines[2]);
  assert.ok(inf, r.stdout);
  assert.equal(inf[1], '22064', 'the round trip restores every byte, NULs included');
  assert.equal(inf[1], inf[2]);
  assert.equal(lines[3], 'ok');
});

test('miniz-ffi: the interpreter refuses extern "C" by name', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 60000, env: { ...process.env, RUU_ZIG: ZIG ?? '' } });
  assert.match(r.stdout + r.stderr, /runtime error \[extern\] extern "C" functions need the native llvm backend/);
});

test('miniz-ffi: android arm64 cross-build (a build, not a run)', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureArchives();
  const out = join(dir, 'and');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--target=aarch64-linux-android', `--link=${androidArchive}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  assert.ok(existsSync(join(out, 'libprogram.so')), 'arm64 shared object written');
});
