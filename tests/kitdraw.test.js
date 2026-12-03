// Host test of compiler/stdruu/kitdraw.ruu: draws a kit tree (card with rounded corners and
// shadow, a scaled image, text) on the software canvas and checks sample pixels.
// Needs RUU_ZIG and RUU_SHIMENV (host framebuffer shim, libshimenv.a built from fb/shim_env.c).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = process.env.RUU_SHIMENV;
test('kitdraw card/shadow/image pixels', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG and RUU_SHIMENV' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitdraw-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kitdraw/main.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '200', SHIM_H: '200' } }).stdout);
  assert.match(out, /card_mid=862388223\b/);  // 0x3366FFFF card background
  assert.match(out, /pic=3355443455\b/);      // 0xC80000FF image pixel scaled into the box
  assert.match(out, /far=4042322175\b/);      // 0xF0F0F0FF untouched background
  const sh = Number(/below_card=(\d+)/.exec(out)[1]);
  assert.ok(sh !== 4042322175 && sh !== 862388223, 'shadow pixel is neither background nor card');
  const corner = Number(/corner=(\d+)/.exec(out)[1]);
  assert.ok(corner !== 862388223, 'rounded corner is not filled with the card colour');
});

test('kitdraw draws a leaf text inside its own padding', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG and RUU_SHIMENV' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitpad-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kitdraw/pad.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '120', SHIM_H: '60' } }).stdout);
  // root pad(20) puts the leaf at x=20, the leaf's pad2(12, 8) puts its first glyph at 32
  assert.match(out, /leaf_x=20\b/);
  assert.match(out, /first_col=32\b/);
  // and the hug width is the text plus both sides of the pad, the same sum layout used
  assert.match(out, /leaf_w=32\b/);
});
