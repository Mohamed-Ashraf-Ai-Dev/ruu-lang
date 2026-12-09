// The shaped path end to end: metrics from a real face, through kittext::apply and kit::layout.
//
// This is the one kit fixture that loads a face, and it exists because nothing else would catch the
// shaped path silently regressing: the other kit fixtures use the font-free bitmap metrics, which is
// 8 px per character and says nothing about a font. It runs on the interpreter rather than the llvm
// backend, so it does not skip on a machine without zig.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/shaped_text.ruu', import.meta.url).pathname;
// tests/fonts is a deliberate copy of the two generated face modules, so this fixture does not break
// when an example directory changes; engine/gpu is where gfx and paths live for the kit modules.
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;

test('kittext: shaped metrics from a real face reach kit::layout', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${fonts}`, `--module-root=${gpu}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  // The two paths must disagree: the face's advance against 8 px a letter. If they ever agree, the
  // fixture has stopped testing the font and this line is the one that says so.
  assert.match(out, /shaped_latin=36 bitmap_latin=40/);
  assert.match(out, /shaped_arabic=79 bitmap_arabic=112/);
  assert.match(out, /bitmap_is_8_per_char=true shaped_is_not=true/);
  // A hug leaf through the kit is exactly the shaped width, and the line is the line height.
  assert.match(out, /hug_w=79 hug_h=20 matches_measure=true/);
  assert.match(out, /bitmap_hug_w=112/);
});
