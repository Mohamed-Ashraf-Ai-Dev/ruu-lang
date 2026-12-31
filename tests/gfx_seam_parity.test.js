// The JS seam host draws the same surface as the C seam, byte for byte.
//
// gfx reaches the platform through nine functions (engine/gpu/gfx.llvm.ruu's extern "C" declarations).
// A web build has to reach the same nine through host functions, and the only way that is a measurement
// rather than a hope is to run ONE sequence through both and compare the surfaces they produce. The C
// side is fb/shim_env.c compiled here; the JS side is compiler/backend/gfx_host.js; the sequence is
// tests/gfx_seam/driver.c, and both dump the presented surface as a PPM through the shim's own FB_DUMP
// path, so the comparison is the same file on both sides.
//
// What the sequence covers, because a parity gate that only draws one rect proves almost nothing: a fill,
// two rects - one clipped on two edges, an in-bounds and an out-of-bounds pixel write, a translucent span
// and an opaque one, a span clipped at the right edge, BOTH presents (nearest and bilinear), and a second
// surface created, drawn into and abandoned. The printed values are compared as well as the pixels, so a
// failure says whether the surface or the accessors drifted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { installGfxHost } from '../compiler/backend/gfx_host.js';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const dir = mkdtempSync(join(tmpdir(), 'ruu-seam-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const W = 64, H = 48;

// the same nine calls in the same order as tests/gfx_seam/driver.c
function replayJs(outPath) {
  const h = {};
  installGfxHost(h, { surfaceW: W, surfaceH: H });
  h.gfx_fb_init(W, H);
  h.gfx_fb_fill(0x11223344);
  h.gfx_fb_rect(4, 4, 20, 10, 0xFFFFFFFF);
  h.gfx_fb_rect(-5, 40, 30, 20, 0x00FF00FF);
  h.gfx_fb_set(1, 1, 0x0A0B0CFF);
  h.gfx_fb_set(200, 200, 0xDEADBEEF);
  h.gfx_fb_blend_span(0, 2, 30, 0x804020C0);
  h.gfx_fb_blend_span(50, 3, 30, 0x804020C0);
  h.gfx_fb_blend_span(0, 4, 10, 0x102030FF);
  const lines = [`get11=${h.gfx_fb_get(1, 1)}`];
  h.gfx_blit_rect_filtered(0, 0, W, H, 0);
  h.gfx_blit_rect_filtered(0, 0, W, H, 1);
  const id2 = h.gfx_fb_new_canvas(32, 24);
  h.gfx_fb_fill(0x55667788);
  h.gfx_fb_set(3, 3, 0x010203FF);
  lines.push(`surface2=${id2} get33=${h.gfx_fb_get(3, 3)}`);
  h.gfx_fb_use(1);
  lines.push(`back=${h.gfx_fb_get(1, 1)} get11b=${h.gfx_fb_get(2, 2)}`);
  const { surf } = h.$gfxSurface();
  const head = Buffer.from(`P6\n${W} ${H}\n255\n`);
  const body = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) { body[i * 3] = surf[i * 4]; body[i * 3 + 1] = surf[i * 4 + 1]; body[i * 3 + 2] = surf[i * 4 + 2]; }
  writeFileSync(outPath, Buffer.concat([head, body]));
  return lines.join('\n') + '\n';
}

function replayC(outPath) {
  const cc = spawnSync('cc', ['-O1', '-o', join(dir, 'driver'), join(root, 'tests/gfx_seam/driver.c'), join(root, 'fb/shim_env.c'), '-lm'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `the C driver builds:\n${cc.stderr}`);
  const r = spawnSync(join(dir, 'driver'), [], { encoding: 'utf8', env: { ...process.env, FB_DUMP: '1', SHIM_FB_DUMP_PATH: outPath, SHIM_W: String(W), SHIM_H: String(H) } });
  assert.equal(r.status, 0, `the C driver ran:\n${r.stderr}`);
  return r.stdout;
}

test('the nine seam functions produce the same surface in JS as in C', () => {
  const cOut = join(dir, 'c.ppm'), jsOut = join(dir, 'js.ppm');
  const cText = replayC(cOut);
  const jsText = replayJs(jsOut);
  assert.equal(jsText, cText, 'the accessors answer the same numbers');
  const c = readFileSync(cOut), js = readFileSync(jsOut);
  assert.equal(c.length, js.length, `both dumped the same surface size (${c.length} against ${js.length})`);
  let firstDiff = -1;
  for (let i = 0; i < c.length; i++) if (c[i] !== js[i]) { firstDiff = i; break; }
  const where = firstDiff < 0 ? '' : ` first differs at byte ${firstDiff} (pixel ${Math.floor((firstDiff - 13) / 3)}, channel ${(firstDiff - 13) % 3}): c=${c[firstDiff]} js=${js[firstDiff]}`;
  assert.equal(firstDiff, -1, `the surfaces are byte-identical.${where}`);
});
