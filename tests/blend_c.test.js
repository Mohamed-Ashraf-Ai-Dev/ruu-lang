import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The C side of the blend. gfx::blend mixes in linear light because coverage is a fraction of AREA
// and area is light; the C functions that mirror it - the img row blend, and the span blend the
// pixel seam calls - were left mixing the encoded values, which is 52 levels dark on every partly
// covered pixel and put the C side a whole blend away from the Ruu side of the same frame. Nothing
// caught it: the four .ruu copies are held to each other, and no test compared the C to any of them.
//
// Four things are held here, because each can rot on its own:
//   1. the two sRGB tables in the header are the numbers gfx.ruu computes,
//   2. the header's formula is gfx::mix_channel's, term for term,
//   3. the compiled C agrees with that formula over every source, destination and coverage,
//   4. every C-side blend calls the one implementation, and the host seam answers the filtered
//      present so a host llvm build that imports gfx links.
const ROOT = process.cwd();
const ZIG = process.env.RUU_ZIG;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const HEADER = read('compiler/backend/fbrow/blend_row.h');
const SHIM = read('fb/shim_env.c');
const RT = read('compiler/backend/llvm.js');

// gfx.ruu's own build_blend_tables, in the language it is written in. Math.pow is the double pow
// the Ruu side calls, so this is the same computation and not a second opinion about the curve.
function tables() {
  const lin = [];
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let l = v / 12.92;
    if (v > 0.04045) l = Math.pow((v + 0.055) / 1.055, 2.4);
    lin.push(Math.floor(l * 65535 + 0.5));
  }
  const enc = [];
  for (let k = 0; k < 4096; k++) {
    const l = k / 4095;
    let e = l * 12.92;
    if (l > 0.0031308) e = 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    enc.push(Math.floor(e * 255 + 0.5));
  }
  return { lin, enc };
}

function cTable(name, text) {
  const m = new RegExp(`ruu_blend_${name}\\[\\d+\\] = \\{([\\s\\S]*?)\\};`).exec(text);
  assert.ok(m, `blend_row.h declares ruu_blend_${name}`);
  return m[1].split(',').map((s) => s.trim()).filter((s) => s.length > 0).map(Number);
}

test('the C tables are the numbers gfx.ruu builds at startup', () => {
  const want = tables();
  const lin = cTable('lin', HEADER);
  const enc = cTable('enc', HEADER);
  assert.equal(lin.length, 256, 'ruu_blend_lin has one entry per encoded byte');
  assert.equal(enc.length, 4096, 'ruu_blend_enc has one entry per linear bucket');
  const badLin = lin.map((v, i) => [i, v, want.lin[i]]).filter(([, a, b]) => a !== b);
  const badEnc = enc.map((v, i) => [i, v, want.enc[i]]).filter(([, a, b]) => a !== b);
  assert.deepEqual(badLin.slice(0, 8), [], `ruu_blend_lin differs at ${badLin.length} entries`);
  assert.deepEqual(badEnc.slice(0, 8), [], `ruu_blend_enc differs at ${badEnc.length} entries`);
});

test('the header mixes in light, term for term like gfx::mix_channel', () => {
  // The formula is the thing that was wrong, so it is pinned as text and not only by its output.
  assert.match(HEADER,
    /unsigned int l = \(ruu_blend_lin\[s\] \* a \+ ruu_blend_lin\[d\] \* \(255u - a\) \+ 127u\) \/ 255u;\s*\n\s*return \(unsigned int\)ruu_blend_enc\[l >> 4\];/,
    'the C mix is decode, weight by area, add, encode - the same three steps as gfx::mix_channel');
  assert.match(HEADER, /if \(a >= 255\) \{ p\[0\] = \(unsigned char\)sr;/, 'full coverage is a plain set, like gfx::blend');
  assert.match(HEADER, /if \(a == 0\) return;/, 'zero coverage writes nothing, like gfx::blend');
});

test('the compiled C agrees with that formula over every source, destination and coverage', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  // One channel's whole input space is 256 x 256 x 256, and a pixel is three channels of the same
  // function, so this covers every pixel any C-side blend can produce. A sampled version would
  // have missed exactly the quantisation edges that made writing the tables down worth it.
  const d = mkdtempSync(join(tmpdir(), 'ruu-blendc-'));
  try {
    const src = join(d, 'probe.c');
    writeFileSync(src, [
      '#include <stdio.h>',
      '#include <stdint.h>',
      '#include <stddef.h>',
      '#include "' + join(ROOT, 'compiler/backend/fbrow/blend_row.h') + '"',
      'int main(void) {',
      '  uint32_t h1 = 2166136261u, h2 = 2166136261u;',
      '  for (unsigned s = 0; s < 256; s++) for (unsigned d = 0; d < 256; d++) for (unsigned a = 1; a < 255; a++) {',
      '    uint32_t v = ruu_blend_channel(s, d, a);',
      '    h1 = (h1 ^ v) * 16777619u;',
      '    h2 = (h2 + v * (a + 1u)) * 2654435761u;',
      '  }',
      '  printf("%u %u\\n", h1, h2);',
      '  return 0;',
      '}',
    ].join('\n'));
    const exe = join(d, 'probe');
    const cc = spawnSync(ZIG, ['cc', '-O2', '-o', exe, src], { encoding: 'utf8' });
    assert.equal(cc.status, 0, cc.stderr);
    const run = spawnSync(exe, [], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const [got1, got2] = run.stdout.trim().split(/\s+/).map(Number);

    const { lin, enc } = tables();
    let h1 = 2166136261 >>> 0, h2 = 2166136261 >>> 0;
    for (let s = 0; s < 256; s++) {
      for (let dst = 0; dst < 256; dst++) {
        for (let a = 1; a < 255; a++) {
          const v = enc[((lin[s] * a + lin[dst] * (255 - a) + 127) / 255 | 0) >> 4];
          h1 = Math.imul(h1 ^ v, 16777619) >>> 0;
          h2 = Math.imul((h2 + v * (a + 1)) >>> 0, 2654435761) >>> 0;
        }
      }
    }
    assert.equal(got1, h1, 'the C blend and gfx::mix_channel agree on every input');
    assert.equal(got2, h2, 'the C blend and gfx::mix_channel agree on every input');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('every C-side blend calls the one implementation', () => {
  assert.match(HEADER, /static void ruu_fb_blend_px\(/, 'the pixel blend lives in blend_row.h');
  assert.match(HEADER, /static void ruu_fb_blend_span_impl\(/, 'the span blend lives in blend_row.h');
  // The two span functions are the seam: they may clip and set a dirty flag, and nothing else.
  // Checked on the function body rather than on the file, because fb/shim_env.c also carries the
  // software triangle fill, whose blend is a separate question (it is the host's stand-in for a
  // GL draw, and GL blends encoded values unless the target is an sRGB framebuffer).
  for (const [name, text] of [['fb/shim_env.c', SHIM], ['compiler/backend/llvm.js', RT]]) {
    const at = text.indexOf('void ruu_gfx_fb_blend_span(');
    assert.ok(at > 0, `${name} defines ruu_gfx_fb_blend_span`);
    const body = text.slice(at, text.indexOf('\n}', at));
    assert.ok(body.includes('ruu_fb_blend_span_impl('), `${name} calls the shared span blend`);
    assert.ok(!/\*\s*sa/.test(body), `${name} carries no encoded blend in the span function`);
  }
  // The runtime splices the header and the host seam includes it: one text, two build systems.
  assert.ok(RT.includes('${FB_BLEND_ROW_SRC}'), 'the runtime splices blend_row.h');
  assert.match(SHIM, /#include "\.\.\/compiler\/backend\/fbrow\/blend_row\.h"/, 'the host seam includes it');
});

test('the host seam answers the filtered present, so a host llvm build links', () => {
  // gfx::present_rect is code in the gfx module, so EVERY program that imports gfx references
  // ruu_gfx_blit_rect_filtered whether it presents or not. Without the symbol in the host seam a
  // host llvm build fails to link at all, which is what gfx/filtered-present shipped.
  assert.match(RT, /int64_t ruu_gfx_blit_rect_filtered\(int64_t x, int64_t y, int64_t dw, int64_t dh, int64_t linear\)/, 'the runtime defines it');
  assert.match(SHIM, /int64_t ruu_gfx_blit_rect_filtered\(int64_t x, int64_t y, int64_t dw, int64_t dh, int64_t linear\)/, 'the host seam defines it');
  assert.match(SHIM, /return ruu_gfx_blit_rect_impl\(x, y, dw, dh, 0\);/, 'ruu_gfx_blit_rect still means nearest');
  // and the host present has to show what the device shows: a LINEAR present answered with the
  // nearest one would put the blocky picture in the dump and nobody would see it.
  assert.match(SHIM, /if \(!linear\) \{/, 'the host seam has a linear sampling path');
});
