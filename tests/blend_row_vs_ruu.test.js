import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// THE BLEND EXISTS FIVE TIMES, NOT FOUR. Four Ruu copies are compared to each other by
// tests/gfx_copies.test.js, which discovers files with `pub struct Canvas` - so it cannot see the
// fifth, compiler/backend/fbrow/blend_row.h, which is C and is the one every image goes through
// (img::blit, the Android runtime and the host framebuffer seam all compile that same text).
//
// That blind spot had a price: when the four Ruu copies moved to blending in linear light,
// blend_row.h kept lerping the encoded values, and a sprite blitted through img:: no longer
// matched the same sprite drawn through gfx. The test that caught it was
// tests/android_image.test.js, and it only ran in the android job, which builds an APK - so a green
// local suite and a green lane tree could both be red on the pull request. This file is that
// comparison without the APK and without a device: examples/android-image/blit_check.ruu renders
// the same sprite through the per-pixel Ruu reference, through the native row blend and through
// img::blit, and asserts all three checksums are equal. It takes seconds, so it runs everywhere.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-blendrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A check that cannot run is not a pass, and it is not a skip either: it fails and says what to set.
test('the row-versus-Ruu comparison has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the row-versus-Ruu comparison cannot run, and a check that cannot run must not report as passed');
});

test('the row blend is linear light, like gfx::blend, and the Ruu reference agrees with it', () => {
  const header = readFileSync(join(root, 'compiler/backend/fbrow/blend_row.h'), 'utf8');
  // The old arithmetic, named so the failure reads as the defect: an encoded-value lerp of a
  // straight-alpha source over the framebuffer.
  assert.ok(!/src\[0\]\s*\*\s*a/.test(header), 'blend_row.h must not lerp the encoded values: coverage is a fraction of area, and area is light');
  assert.match(header, /ruu_mix_channel/, 'blend_row.h must mix through the linear-light tables');

  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'examples/android-image/blit_check.ruu'),
    '--backend=llvm', `--link=${shim}`, '--module-root=compiler/stdruu', '--module-root=engine/gpu',
    `--out=${join(dir, 'bc')}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(dir, 'bc', 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /blit_check: ALL SAME/, r.stdout);
});
