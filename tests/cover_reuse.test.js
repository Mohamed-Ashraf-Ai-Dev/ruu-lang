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
// TWO QUESTIONS, AND THEY ARE NOT THE SAME ONE:
//   the INVARIANT - does a fill return the cover row all-zero? Asserted directly: the program turns on
//     paths::set_cover_check, which scans the row a fill used and counts any column left non-zero.
//     Removing the flush's zeroing makes this fail, so it is a gate rather than a net;
//   the PICTURE - does a dirty row change what is drawn? Compared between a fresh process and one where
//     six fills ended early. That one cannot fail on this tree, because every path that touches the row
//     also zeroes it - and it is kept because it asks a different question and would catch a leak that
//     never reaches the invariant's scan.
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
      const leaks = /cover_leaks=(\d+)/.exec(r.stdout);
      assert.ok(leaks, 'the program reported the cover-row leak count: ' + r.stdout);
      assert.equal(Number(leaks[1]), 0,
        `a fill returned a cover row with ${leaks[1]} non-zero columns: ${r.stdout}`);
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
