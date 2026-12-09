import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// The glyph-mask cache must spread its entries across buckets by glyph.
//
// The bug this pins: the bucket was decided by (px * 16 + phx / 16) % 4096, which leaves the glyph id
// and the vertical phase out entirely, so every glyph at one pixel size and one sixteenth of a pixel
// shared a single chain and each lookup walked it. The cache stayed correct (the lookup compares the
// full key), so nothing painted wrong; the cost was a linear scan whose length grew with the number
// of masks on screen, and the number of masks grows with the screen.
//
// The assertion is on chain length, not on wall time: a timer on a shared machine is flaky, and the
// chain length is the thing that actually degrades. The fixture bakes a screen's worth of distinct
// glyphs at one size and reports the spread; before the fix the same fixture reported every mask in
// one chain.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const app = join(root, 'tests', 'fixtures', 'maskchains.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-maskchains-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const field = (line, name) => {
  const m = new RegExp(`${name}=(-?\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
};

test('the glyph-mask cache spreads its chains by glyph, not by pen phase', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app,
    '--backend=llvm', `--link=${shim}`, '--android-gfx', '--cap=env',
    `--module-root=${join(root, 'compiler', 'stdruu')}`,
    `--module-root=${join(root, 'engine', 'gpu')}`,
    `--module-root=${join(root, 'examples', 'kit-demo-ar')}`,
    `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split('\n').find((l) => l.startsWith('MASKCHAINS'));
  assert.ok(line, `the fixture did not report its chains:\n${r.stdout}`);

  // The fixture has to have baked a screen's worth of masks, or there is nothing to spread.
  const masks = field(line, 'masks');
  assert.ok(masks >= 300, `expected a screen's worth of masks, got ${masks}:\n${line}`);

  // Spread: nearly every mask should sit in its own bucket. A sixteenth-of-a-pixel bucket means a
  // few glyphs share one, never all of them.
  const used = field(line, 'used');
  assert.ok(used >= 200, `masks are not spread across buckets, ${used} buckets hold ${masks} masks:\n${line}`);

  // The bound. It is 6 on this fixture today, so 8 leaves room for a different font while still
  // failing loudly if the index goes back to being decided by the pen phase alone (340 in one chain).
  const longest = field(line, 'longest_chain');
  assert.ok(longest <= 8, `a lookup would walk ${longest} entries in one bucket, which is the degenerate index again:\n${line}`);
});
