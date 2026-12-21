// A deliberately bad picture, so the contrast gate can be shown to go red: a dark surface, a
// large low-contrast block on it (the ring that started all this), and one high-contrast line of
// "text" that must still pass.
//
//   node apps/tools/make-fixture.mjs /tmp/low-contrast.png
import { writeFileSync } from 'node:fs';
import { encode } from '../../tools/webharness/png.mjs';

const out = process.argv[2] ?? '/tmp/low-contrast.png';
const w = 360;
const h = 640;
const data = new Uint8Array(w * h * 4);
const put = (x, y, [r, g, b]) => {
  const i = (y * w + x) * 4;
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = 255;
};
const BG = [15, 20, 32];
const LOW = [35, 43, 68]; // #232b44, 1.31:1 against the background
const INK = [232, 238, 252];
for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) put(x, y, BG);
for (let y = 240; y < 400; y += 1) for (let x = 40; x < 320; x += 1) put(x, y, LOW); // ~11% of the frame
for (let y = 60; y < 90; y += 1) for (let x = 20; x < 200; x += 1) put(x, y, INK); // the one legible thing
writeFileSync(out, encode({ width: w, height: h, data }));
console.log(out);
