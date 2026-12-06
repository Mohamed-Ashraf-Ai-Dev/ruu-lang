// The five fallback cases, itemized against a real chain: [NotoSansCJK#0, DejaVuSans] read with
// the metrics-only path. The reference is the HarfBuzz/uharfbuzz run in /tmp/realfont/fallback_ref.py,
// which picks, per character, the first face in the chain whose cmap has it.
//
// Three cases agree with that reference on faces, glyph ids and advances: arabic-han-arabic
// [1,0,1], han-line-start [0,0], han-line-end [0,0]. Two do not, and both are deliberate:
//   digit-between  reference [1,0,0], ours [1,1,0]. A digit is a neutral, so it inherits the run's
//                  face (DejaVu, the Arabic face) instead of jumping to the CJK face that also has
//                  it. A number inside Arabic text should keep the Arabic font's digits.
//   mark-before-han  same faces, different glyph order: the reference lists HarfBuzz's visual
//                  left-to-right output (mark first, zero advance), we itemize in logical order
//                  before bidi reordering. The per-glyph advances agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const REAL = '/tmp/realfont/NotoSansCJK-Regular.ttc';
const DEJAVU = '/tmp/realfont/DejaVuSans.ttf';

function build(dir) {
  for (const f of ['ttf.ruu', 'paths.ruu', 'gfx.llvm.ruu']) {
    // ttf.ruu moved to compiler/stdruu (test "ttf.ruu has exactly one copy, in compiler/stdruu" pins
    // that). Copying from its old home made this test fail with ENOENT on every head since the move.
    const from = f === 'ttf.ruu' ? join(repo, 'compiler/stdruu', f) : join(repo, 'engine/gpu', f);
    copyFileSync(from, join(dir, f));
  }
  copyFileSync(join(repo, 'compiler/stdruu/sysfont.ruu'), join(dir, 'sysfont.ruu'));
  copyFileSync(join(repo, 'compiler/stdruu/itemize.ruu'), join(dir, 'itemize.ruu'));
  copyFileSync(join(repo, 'tests/fallback_cases/chain_cases.ruu'), join(dir, 'prog.ruu'));
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify({ name: 'sysfont_fixture', version: '0.1.0', entry: 'prog.ruu' }));
  const o = join(dir, 'libshimenv.a'), c = join(dir, 'shim_env.o');
  const cc = spawnSync(zig, ['cc', '-O2', '-c', join(repo, 'fb', 'shim_env.c'), '-o', c], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const ar = spawnSync('ar', ['rcs', o, c], { encoding: 'utf8' });
  assert.equal(ar.status, 0, ar.stderr);
  const b = spawnSync(process.execPath, [join(repo, 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${o}`, '--fs-open', '-o', join(dir, 'p')], { encoding: 'utf8', cwd: dir, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(dir, 'p', 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

const line = (out, k) => {
  const m = out.split('\n').find((x) => x.startsWith(k + '='));
  assert.ok(m, `no ${k} line in:\n${out}`);
  return m.slice(k.length + 1);
};

test('the five fallback cases itemize as the reference and our two documented deltas say',
  { skip: !zig ? 'set RUU_ZIG to the zig binary' : !existsSync(REAL) || !existsSync(DEJAVU) ? 'needs the two reference faces in /tmp/realfont' : false },
  () => {
    const d = mkdtempSync(join(tmpdir(), 'ruu-fallback-'));
    try {
      const out = build(d);
      assert.equal(line(out, 'chain'), '2', 'both faces must open through the metrics-only read');
      const row = (k) => {
        const m = out.split('\n').find((x) => x.startsWith(k + ' faces='));
        assert.ok(m, `no ${k} line in:\n${out}`);
        return m;
      };
      const faces = (k) => row(k).split(' faces=')[1].split(' ')[0];
      const gids = (k) => row(k).split(' gids=')[1].split(' ')[0];
      const adv = (k) => row(k).split(' adv=')[1].split(' ')[0];
      assert.equal(faces('arabic-han-arabic'), '1,0,1', 'Arabic falls back, Han stays in the CJK face');
      assert.equal(gids('arabic-han-arabic'), '1366,9481,1366', 'and to the same glyphs as HarfBuzz');
      assert.equal(adv('arabic-han-arabic'), '1928,1000,1928', 'with the same advances, in font units');
      assert.equal(faces('han-line-start'), '0,0');
      assert.equal(faces('han-line-end'), '0,0');
      // the two deltas, recorded so a change in either rule shows up here
      assert.equal(faces('digit-between'), '1,1,0', 'a digit inherits the run face, not the first face that has it');
      assert.equal(faces('mark-before-han'), '1,1,0', 'a mark never switches font on its own');
      assert.equal(gids('mark-before-han'), '1366,1399,9481', 'logical order, not HarfBuzz visual order');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
