import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// ONE FRAME, ONE BLEND RULE, AND THE DIRECTION OF THE FIX.
//
// A translucent rect and a translucent disc of the same colour must land on the same pixel. They did
// not: the disc goes plot -> gfx::blend (linear light), the rect goes gfx::blend_span -> the C seam
// ruu_gfx_fb_blend_span, which lerped the ENCODED values. Over black at a=64 the same
// rgba(200,120,40,64) read (50,30,10) as a rect and (106,61,16) as a disc, in one frame.
//
// This is the seam none of the other blend tests can see: tests/gfx_copies.test.js discovers Ruu
// copies by `pub struct Canvas`, tests/blend_row_vs_ruu.test.js and tests/fbrow_blend.test.js cover
// the row blend behind img::blit. The span seam is C on the host and a different C block in the
// device runtime, and it is reached only by drawing a translucent rectangle.
//
// THE DIRECTION CHECK is the ref line, and it used to point the other way. It asserted the light
// values (106,61,16 at a=64 over black) because the path route was believed to be the verified one.
// It was not: the browser composites the encoded values, and Chrome's own canvas gives 50,30,10 /
// 100,60,20 / 151,90,30 / 200,120,40 at a=64/128/192/255 for a rect fill and a disc fill alike
// (tests/fixtures/browser_compositing_capture.json). So the reference is the browser's value now, and
// a fix that made the two routes agree by moving the path back to mixing light would fail here.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-span-blend-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the span-versus-path comparison has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the span-versus-path comparison cannot run, and a check that cannot run must not report as passed');
});

test('neither span seam lerps the encoded values', () => {
  const shimSrc = readFileSync(join(root, 'fb/shim_env.c'), 'utf8');
  const spanFn = /void ruu_gfx_fb_blend_span\(([\s\S]*?)\n\}/.exec(shimSrc);
  assert.ok(spanFn, 'fb/shim_env.c still defines ruu_gfx_fb_blend_span');
  assert.ok(!/\(\s*sr\s*\*\s*sa\s*\+\s*p\[0\]\s*\*\s*\(\s*255\s*-\s*sa\s*\)/.test(spanFn[1]),
    'the host span seam must not lerp the encoded values: coverage is a fraction of area, and area is light');
  assert.match(spanFn[1], /ruu_mix_channel|s_span_tab/, 'the host span seam must mix through the linear-light tables blend_row.h already provides');

  const rt = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
  assert.ok(!/\(\s*sr\s*\*\s*sa\s*\+\s*p\[0\]\s*\*\s*\(\s*255\s*-\s*sa\s*\)/.test(rt),
    'the device runtime must not keep an encoded-value span blend either');
});

test('a translucent span and a translucent path mix in the same space, at every alpha, and the path is the reference', () => {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, 'sb');
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/span_blend/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', '--module-root=engine/gpu', `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  // THE DIRECTION: the path's values, which the span must match, and which are the browser's values.
  // Over black, rgba(200,120,40,a) composited in the encoded space a browser uses: (50,30,10) /
  // (100,60,20) / (151,90,30) / (200,120,40) - tests/fixtures/browser_compositing_capture.json.
  assert.match(r.stdout, /^ref a=64 840829695$/m, r.stdout);
  assert.match(r.stdout, /^ref a=128 1681659135$/m, r.stdout);
  assert.match(r.stdout, /^ref a=192 2539265791$/m, r.stdout);
  assert.match(r.stdout, /^ref a=255 3363318015$/m, r.stdout);

  assert.match(r.stdout, /^checked 255 bad 0 /m, r.stdout);
  assert.match(r.stdout, /^SPAN-OK$/m, r.stdout);
});
