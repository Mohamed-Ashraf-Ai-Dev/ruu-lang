import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// THE REUSED COVER ROW, AGAINST THE FILLS THAT END EARLY.
//
// The fill keeps one cover row for the process and comes back to all-zero because the flush zeroes the
// columns it touched. Every other test starts from a clean buffer, so none of them can see a path that
// touches a column and returns without zeroing. This one runs the same single fill twice - once in a
// fresh process, once after fills that end early (outside the canvas, zero width, zero height, clipped
// to an empty rect, clipped to a corner, clipped past the shape) - and compares the pixels.
//
// WHAT THIS IS AND IS NOT, stated because it matters: it is a NET, not a proof. Removing the flush's
// zeroing does not make the two runs differ, because every path that touches the row today also zeroes
// it, so there is no residue on this tree for the test to find. It fails if a FUTURE path touches and
// returns without zeroing, which is exactly the change that would make the reuse unsafe.
const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const skip = (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim';

test('a fill after fills that end early paints the same pixels as a fill in a fresh process', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-cover-'));
  try {
    const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
    const src = new URL('./cover_reuse/main.ruu', import.meta.url).pathname;
    const gpu = new URL('../engine/gpu', import.meta.url).pathname;
    const std = new URL('../compiler/stdruu', import.meta.url).pathname;
    const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
      '--cap=env', `--module-root=${gpu}`, `--module-root=${std}`], { env: process.env, encoding: 'utf8' });
    assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
    const run = (mode) => {
      const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, COVER_MODE: mode }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const m = /checksum=(\d+)/.exec(r.stdout);
      assert.ok(m, 'the program printed a checksum: ' + r.stdout);
      return m[1];
    };
    const clean = run('clean');
    const dirty = run('dirty');
    assert.equal(dirty, clean,
      `a fill after fills that end early painted different pixels (dirty ${dirty}, clean ${clean}): the cover row kept something a previous fill wrote`);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
