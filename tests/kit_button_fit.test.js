// A button at device scale: does its label still fit inside it?
//
// kit::fixed() is raw device pixels and the token table is scaled, so a button that keeps a
// fixed(96) box under a 45px label is 96px wide with 155px of label and padding inside it. This
// row exists because the kit-demo theme button was exactly that, and the clip was invisible at the
// 360 design grid where the two constants agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/button_fit.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;

test('kit: a scaled label fits a scaled button and not a raw-pixel one', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${fonts}`, `--module-root=${gpu}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  // The diagnosis in one line: 45px Plex "theme" is 131px, the button pads 24 more, and the box
  // is 96. The bitmap metrics say 40, which is why a text-only probe called this button fine.
  assert.match(out, /dev=1080 label=131 pad=24 need=155/);
  assert.match(out, /bitmap_label=40/);
  // Both sides, so this row cannot silently pass if kit::fixed ever starts scaling: the raw box
  // must NOT fit, and the scaled one must.
  assert.match(out, /fixed96_w=96 fits_fixed=false/);
  assert.match(out, /scaled96_w=288 fits_scaled=true/);
  // At the 360 grid the same two constants agree, which is why nobody saw it there.
  assert.match(out, /dev=360 fixed96_w=96/);
});

test('kit-demo: the theme button size is scaled, not a raw pixel constant', () => {
  const demo = readFileSync(new URL('../examples/kit-demo/kitdemo.ruu', import.meta.url), 'utf8');
  const line = demo.split('\n').find((l) => l.includes('kitbutton::button("theme"'));
  assert.ok(line, 'the theme button is not in kitdemo.ruu any more');
  // The spelling moved to dp(): the pin moves with it, in the same commit. A row that asserts an
  // old spelling turns into a lie about a tree that no longer exists.
  assert.match(line, /kit::dp\(96\)/);
  assert.doesNotMatch(line, /kit::fixed\(96\)/);
  assert.doesNotMatch(line, /kit::fixed\(kit::scale_of\(96\)\)/);
});
