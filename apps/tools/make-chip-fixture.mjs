// The chip that started this, as a picture: a filled pill with a word on it. Two of them, one for
// each direction of the label-on-fill check.
//
//   node apps/tools/make-chip-fixture.mjs /tmp/chip-bad.png /tmp/chip-good.png
//
// The pair is the one the dark theme shipped: #FFFFFF on #66A3FF is 2.55:1 and the label cannot be
// read at a glance. #121212 on the same fill is 7.36:1. The picture is drawn the way the app draws
// it - a solid fill and upright strokes of real width - so a check that only works on flat blocks
// of colour cannot pass it by accident.
import { writeFileSync } from 'node:fs';
import { encode } from '../../tools/webharness/png.mjs';

const [, , badOut = '/tmp/chip-bad.png', goodOut = '/tmp/chip-good.png'] = process.argv;
const w = 360;
const h = 200;

const draw = (out, ink) => {
  const data = new Uint8Array(w * h * 4);
  const put = (x, y, [r, g, b]) => {
    const i = (y * w + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };
  const PAGE = [0x12, 0x12, 0x12];
  const FILL = [0x66, 0xa3, 0xff];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) put(x, y, PAGE);
  for (let y = 68; y < 132; y += 1) for (let x = 70; x < 290; x += 1) put(x, y, FILL);
  // six stems, 4 px wide and 28 px tall, the width a label has at this size
  for (let i = 0; i < 6; i += 1) {
    const x0 = 86 + i * 32;
    for (let y = 86; y < 114; y += 1) for (let x = x0; x < x0 + 4; x += 1) put(x, y, ink);
  }
  writeFileSync(out, encode({ width: w, height: h, data }));
  console.log(out);
};

draw(badOut, [0xff, 0xff, 0xff]); // #FFFFFF on #66A3FF: 2.55:1
draw(goodOut, [0x12, 0x12, 0x12]); // #121212 on #66A3FF: 7.36:1

// A third picture: a separator drawn where the light theme used to have it. #DDDFE4 on #F7F8FA is
// 1.25:1, which is a line you have to look for; the light theme ships #C0C5CF at 1.63:1. The
// separator check has to go red on the first and green on the second.
const sepOut = process.argv[4] ?? '/tmp/sep-bad.png';
{
  const data = new Uint8Array(w * h * 4);
  const put = (x, y, [r, g, b]) => {
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  };
  const PAGE = [0xf7, 0xf8, 0xfa];
  const LINE = [0xdd, 0xdf, 0xe4]; // 1.25:1
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) put(x, y, PAGE);
  for (let y = 90; y < 95; y += 1) for (let x = 40; x < 320; x += 1) put(x, y, LINE);
  writeFileSync(sepOut, encode({ width: w, height: h, data }));
  console.log(sepOut);
}
