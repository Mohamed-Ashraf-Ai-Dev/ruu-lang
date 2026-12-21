// The browser half of focus's proof: a real page, a real mouse, and four pictures.
//
//   node apps/focus/page.mjs [outDir]
//
// It loads the built page in headless Chrome, screenshots the canvas, clicks the start button with
// a real mouse press at the button's own coordinates, screenshots again, lets two seconds of real
// time pass, screenshots a third time, clicks pause, and screenshots a fourth. It prints how many
// pixels changed between each pair, so the diff is a number and the pictures are for a person.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, haveChrome, sleep } from '../../tools/webharness/driver.mjs';
import { encode } from '../../tools/webharness/png.mjs';

const out = process.argv[2] ?? '/downloads';
// The ratio is required. A harness that silently picks 1 sends the person the desktop best case,
// which is exactly what happened on the night this app was first shown: four captures at DPR 1
// while the phone that would see them is at 3.
if (process.argv[4] === undefined) {
  console.error('page: the device pixel ratio is required: node apps/focus/page.mjs <outDir> <url> <dpr>');
  console.error('page: 3 is what a phone shows; 1 is a desktop browser and is a weaker check.');
  process.exit(2);
}
const dpr = Number(process.argv[4]);
if (!Number.isFinite(dpr) || dpr < 1) {
  console.error(`page: dpr must be a number >= 1, got ${JSON.stringify(process.argv[4])}`);
  process.exit(2);
}
if (dpr === 1) console.log('page: capturing at DPR 1 - a desktop browser, NOT what a phone shows. Say so when you send it.');
const page_url = process.argv[3] ?? 'file:///tmp/focus-out/program.html';
if (!haveChrome) {
  console.error('page: no chrome on this machine');
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const browser = await launch();
const page = await browser.page();
try {
  await page.setViewport({ width: 420, height: 760, dpr });
  await page.goto(page_url);
  await sleep(600);
  const box = await page.box('canvas');
  if (!box) {
    console.error('page: no canvas');
    process.exit(1);
  }
  console.log(`dpr ${dpr}: canvas at ${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.w)}x${Math.round(box.h)} css`);

  const suffix = dpr === 1 ? '' : `-dpr${dpr}`;
  const shot = async (name) => {
    const img = await page.screenshot({ selector: 'canvas' });
    writeFileSync(join(out, name.replace('.png', `${suffix}.png`)), encode(img));
    console.log(`  ${name.replace('.png', `${suffix}.png`)} ${img.width}x${img.height} device px`);
    return img;
  };
  const diff = (a, b) => {
    if (a.width !== b.width || a.height !== b.height) return -1;
    let n = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) n += 1;
    }
    return n;
  };

  // The start button is at (36,544) 140x56 in framebuffer pixels; the canvas is the same size.
  const at = (fx, fy) => [box.left + (fx * box.w) / 360, box.top + (fy * box.h) / 640];
  const [sx, sy] = at(106, 572);
  const [px, py] = at(106, 572);

  const a = await shot('focus-1-ready.png');
  await page.clickAt(sx, sy);
  await sleep(150);
  const b = await shot('focus-2-running.png');
  await sleep(2000);
  const c = await shot('focus-3-after-2s.png');
  await page.clickAt(px, py);
  await sleep(150);
  const d = await shot('focus-4-paused.png');

  console.log(`changed pixels ready->running ${diff(a, b)}`);
  console.log(`changed pixels running->+2s     ${diff(b, c)}`);
  console.log(`changed pixels +2s->paused      ${diff(c, d)}`);
  console.log(`images in ${out}`);
} finally {
  await browser.close();
}
