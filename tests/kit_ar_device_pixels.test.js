// The device-pixel kit picture, taken and graded rather than described.
//
// WHAT IT IS FOR. A kit frame laid out at a fixed 360x640 and presented with an integer nearest blit
// renders every glyph at 14 px and blows it up three times on a 1080-wide screen. That is invisible
// in a test count and visible at once in a picture - and it is the defect behind both "the font is
// wrong" and "the drawing is coarse". examples/kit-ar draws the same card at the device's own size
// with every token multiplied by the same factor, so nothing is upscaled.
//
// WHAT IS ASSERTED, and why these two and not a checksum:
//   1. THE FACES LOADED. The program prints font_ok=1 rtl_ok=1. Without that the draw falls back to
//      the 5x7 bitmap, which has no Arabic at all - so a picture taken without this line proves
//      nothing about the face.
//   2. THE INK IS ON THE RIGHT. Both lines are right-to-left and anchored at the right edge, so the
//      dark pixels sit in the right-hand part of the card and the left stays empty. A run drawn
//      left-to-right, or drawn at all in the wrong direction, moves that.
// A checksum would pin the anti-aliasing of one face at one size, which is a number that changes for
// reasons that are not this row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const W = 1080, H = 420;

test('the kit draws Arabic at device pixels, through the face, anchored right', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kit-ar-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const app = new URL('../examples/kit-ar', import.meta.url).pathname;
  const b = spawnSync(process.execPath, [ruu, 'build', join(app, 'main.ruu'), '-o', join(d, 'p'),
    '--backend=llvm', `--link=${SHIM}`, '--cap=args',
    '--module-root=compiler/stdruu', '--module-root=engine/gpu', '--module-root=examples/kit-demo'],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));

  const dump = join(d, 'kit-ar.ppm');
  const r = spawnSync(join(d, 'p', 'program'), [], {
    encoding: 'utf8', timeout: 60000,
    env: { ...process.env, SHIM_W: String(W), SHIM_H: String(H), FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  assert.match(out, /drawn 1080x420 at device pixels/,
    `the app must lay out on a canvas of the device's own size, and it reported: ${out}`);
  assert.match(out, /font_ok=1 rtl_ok=1/,
    `the faces did not load, so the draw fell back to the 5x7 bitmap, which has no Arabic: ${out}`);

  const buf = readFileSync(dump);
  const header = buf.subarray(0, 32).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(header);
  assert.ok(m, `PPM header: ${JSON.stringify(header)}`);
  const w = Number(m[1]), h = Number(m[2]);
  assert.equal(w, W, `the canvas must be the device width, not a 360 scaled up: ${w}`);
  const px = buf.subarray(m[0].length);
  const luma = (x, y) => {
    const i = (y * w + x) * 3;
    return (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
  };

  let ink = 0, right = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (luma(x, y) < 110) {
        ink++;
        if (x > w * 0.6) right++;
      }
    }
  }
  assert.ok(ink > 800, `the card carries two lines of Arabic and only ${ink} ink pixels were drawn`);
  assert.ok(right / ink > 0.9,
    `only ${(100 * right / ink).toFixed(1)}% of the ink is in the right-hand 40% of the card - the lines are right-to-left and anchored at the right edge`);
});
