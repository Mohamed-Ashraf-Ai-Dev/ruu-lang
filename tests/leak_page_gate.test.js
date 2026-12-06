// THE RELEASE GATE. The kit page must hold nothing after a redraw: every byte it allocates while
// drawing must be released before the next frame. This test builds the page at two frame counts,
// takes the difference, and requires zero bytes and zero blocks per redraw.
//
// TODAY'S EXPECTED STATE IS RED, AT 63.00 B / 22.00 BLOCKS PER REDRAW. A gate that is red on the day
// it is written, with the known-failing number in its own header, is the strongest kind: it cannot
// have been tuned to pass, and its first run is its own negative control.
//
// It fails today. That is the point of it - 63.00 B / 22.00 blk per redraw is the known-failing
// value, and it is written into the message so nobody has to remember it. When the three mechanisms
// below are fixed the gate goes green on its own, and a regression turns it red without anyone
// asking for a re-measurement.
//
// The three mechanisms, as measured on 66088bc (symbol builds, 30-frame differential):
//   36.00 B / 18 blk  ruu_std_bin_to_utf8 <- arabic::char_string <- run_text, one 2 B string per
//                     codepoint, dropped after the concatenation copies it. Needs the owned-return
//                     rule (tools/leak/owned_returns.mjs) to free a native call's result.
//   24.00 B /  1 blk  ruu_rt_vec_new <- redraw, the empty Vec<comp::Img> lent to kitdraw::draw.
//                     The drop path frees an empty Vec of scalars and not one of structs; the gate
//                     on it asks one question where there are two.
//    3.00 B /  3 blk  ruu_std_str_new <- run_text, one byte per drawn text run, the initial buffer
//                     append_local replaces without freeing. Needs the "append_local consumes its
//                     argument" rule.
//
// Do not lower the expected value, do not delete a frame count, and do not skip the test to make a
// suite green: the number in the failure message is the work remaining, and the todo that owns it
// is the release lane's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const cc = (() => { try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = !zig || !cc || process.platform !== 'linux' ? { skip: 'needs zig, cc and linux (LD_PRELOAD)' } : {};
const dir = mkdtempSync(join(tmpdir(), 'ruu-page-gate-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const mod = join(root, 'examples', 'demo', 'kitweb');
let tracker = null;
function trackerSo() {
  if (!tracker) {
    tracker = join(dir, 'mtrack_live.so');
    execFileSync('cc', ['-shared', '-fPIC', '-O2', '-o', tracker, join(root, 'tools', 'leak', 'mtrack_live.c'), '-ldl']);
  }
  return tracker;
}
function frameLive(frames) {
  const out = join(dir, `page_${frames}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', join(root, 'tools', 'leak', 'programs', `kitredraw_${frames}.ruu`), '-o', out, '--backend=llvm', `--module-root=${mod}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: out, env: { ...process.env, LD_PRELOAD: trackerSo(), GFX_DIR: '.' } });
  assert.equal(r.status, 0, r.stderr);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, 'tracker printed a total');
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('the kit page holds nothing after a redraw: 0 B and 0 blocks per frame', { ...skip, timeout: 600000 }, () => {
  const a = frameLive(15), b = frameLive(45);
  const frames = 45 - 15;
  const perBytes = (b.bytes - a.bytes) / frames;
  const perBlocks = (b.blocks - a.blocks) / frames;
  // The live totals every run, not only the difference: a differential alone cannot tell a fixed
  // leak from a masked one, and the day somebody makes the page allocate less per frame the
  // difference would fall for the wrong reason. A page that changes its rate while nothing is
  // supposed to be touching it is a finding in itself.
  console.log(`15f  LIVE total=${a.blocks} bytes=${a.bytes}`);
  console.log(`45f  LIVE total=${b.blocks} bytes=${b.bytes}`);
  console.log(`per redraw: ${perBytes.toFixed(2)} B, ${perBlocks.toFixed(2)} blocks  (expected 0.00 B, 0.00 blocks)`);
  assert.equal(perBytes, 0, `the page holds ${perBytes.toFixed(2)} B per redraw (${perBlocks.toFixed(2)} blocks). `
    + 'Known remaining: 36 B char_string argument temporaries (needs the owned-return rule), '
    + '24 B the empty Vec<comp::Img> header (the Vec drop gate asks one question where there are two), '
    + '3 B the string::new buffer append_local replaces without freeing (needs the append_local rule).');
  assert.equal(perBlocks, 0, `the page holds ${perBlocks.toFixed(2)} blocks per redraw (${perBytes.toFixed(2)} B); see the byte assertion for the three mechanisms`);
});
