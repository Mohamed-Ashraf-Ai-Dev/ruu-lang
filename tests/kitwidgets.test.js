// Host tests for kitscroll, kitbutton, kittext (+ kitscrolldraw, kittext_gpu adapter).
// Pure-logic fixtures need only RUU_ZIG; draw/adapter fixtures also need RUU_SHIMENV
// (libshimenv.a built from fb/shim_env.c) and, for the adapter, engine/gpu/text_gpu.ruu.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fx = (n) => new URL('./kit/' + n, import.meta.url).pathname;
const shimOk = !!SHIM && existsSync(SHIM);

function run(src, { shim = false, w = 200, h = 200, tag = 'ruu-kitw-' } = {}) {
  const d = mkdtempSync(join(tmpdir(), tag));
  const args = [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'];
  if (shim) args.push(`--link=${SHIM}`);
  const b = spawnSync('node', args, { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const env = shim ? { ...process.env, GFX_DIR: d, SHIM_W: String(w), SHIM_H: String(h) } : process.env;
  return String(spawnSync(join(d, 'p', 'program'), [], { env }).stdout);
}
const skipZig = !ZIG && 'needs RUU_ZIG';

test('kitscroll: clamp, drag, slop, fling, hit', { skip: skipZig }, () => {
  const out = run(fx('widgets_scroll.ruu'));
  assert.match(out, /content_h=1000 max=700/);
  assert.match(out, /r0=10,20 200x50/);
  assert.match(out, /hit_top=1\b/);
  assert.match(out, /hit_outside=0/);
  assert.match(out, /out_down=0/);
  assert.match(out, /down=1/);
  assert.match(out, /m_slop=1 off=0/);        // inside the slop: still a possible tap
  assert.match(out, /m_cross=2 off=0/);       // slop crossed: scrolling, no jump
  assert.match(out, /drag_off=40/);
  assert.match(out, /drag_off2=90/);
  assert.match(out, /r0_y=-70/);              // rects follow the offset after sync
  assert.match(out, /hit_scrolled=3\b/);
  assert.match(out, /slow_fling=false/);
  assert.match(out, /clamp_top=0/);
  assert.match(out, /clamp_bottom=700/);
  assert.match(out, /cancel_no_fling=false/);
  assert.match(out, /fling_started=true before=30/);
  assert.match(out, /fling_moved=true mono=true stopped=true within=true/);
  assert.match(out, /fling_steps_ok=true/);
  assert.match(out, /tick_equiv=true/);
  assert.match(out, /bound=200 vel=0/);
  assert.match(out, /touch_stops=true/);
  assert.match(out, /short=600 max=0/);
  assert.match(out, /short_off=0/);
});

test('kitbutton: pressed/tap/cancel/disabled states, clip + scroller', { skip: skipZig }, () => {
  const out = run(fx('widgets_button.ruu'));
  assert.match(out, /pressed=1\b/);
  assert.match(out, /pressed_bg=2245529 other_bg=3368703/);
  assert.match(out, /after_up_pressed=0/);
  assert.match(out, /restored_bg=3368703/);
  assert.match(out, /tap1=1\b/);
  assert.match(out, /tap_consumed=0/);
  assert.match(out, /moved_off_pressed=0/);
  assert.match(out, /no_tap=0/);
  assert.match(out, /far_no_tap=0/);
  assert.match(out, /wiggle_tap=1\b/);
  assert.match(out, /press2=2/);
  assert.match(out, /cancel_tap=0 pressed=0/);
  assert.match(out, /disabled_pressed=0/);
  assert.match(out, /disabled_tap=0/);
  assert.match(out, /disabled_bg=10066329 fg=13421772/);
  assert.match(out, /reenabled_bg=3368703/);
  assert.match(out, /empty_pressed=0/);
  assert.match(out, /clip_out=0/);
  assert.match(out, /clip_in=11/);
  assert.match(out, /scroll_cancel_tap=0 off=20/);
  assert.match(out, /scrolled_tap=11/);
});

test('kittext: bitmap metrics, layout through them, runs', { skip: skipZig }, () => {
  const out = run(fx('widgets_text.ruu'));
  assert.match(out, /default_measure_same=true lh=true/);
  assert.match(out, /default_layout_same=true/);
  assert.match(out, /layout_a=0,0,300x400;10,10,48x20;10,35,88x24;12,37,40x20;56,37,40x20;10,64,32x40;/);
  // The font-free metrics are the bitmap font's: 8 px per character, computed from the character
  // count, with the line height the caller asked for. "hello" 40, "header" 48, "wörld" 40 - the old
  // table test asserted 40 / 77 / 45 because it set an exact shaped width for "header" and a 5 px
  // advance for 'l'; there is no table to override any more, so those numbers are gone with it.
  assert.match(out, /bitmap_measure=40 48 40/);
  assert.match(out, /bitmap_line=24/);
  // The hug card is measured from its children's bitmap widths and the 24 px line, so the card is
  // 88x28 and the foot leaf starts at 72.
  assert.match(out, /layout_c=0,0,300x400;10,10,48x24;10,39,88x28;12,41,40x24;56,41,40x24;10,72,32x40;/);
  assert.match(out, /rtl=true ltr=false mixed=true/);
  assert.match(out, /runs=4 first=header w=48/);
  assert.match(out, /mute_runs=0 restored=4 t1=hello/);
});

test('kitscrolldraw: clipped to the viewport, offset applied, clip restored', { skip: (!ZIG || !shimOk) && 'set RUU_ZIG' }, () => {
  const out = run(fx('widgets_draw/main.ruu'), { shim: true });
  assert.match(out, /top_in=4278190335\b/);   // red row inside the viewport
  for (const k of ['above', 'below', 'left', 's_above', 's_below', 'outer_cut']) {
    assert.match(out, new RegExp(`${k}=4042322175\\b`));  // untouched background outside the clip
  }
  assert.match(out, /s_top=16711935\b/);      // scrolled 70: green row at viewport top
  assert.match(out, /s_mid=65535\b/);         // blue row
  assert.match(out, /s_low=4278190335\b/);    // red row again
  assert.match(out, /clip_restored=true/);
  assert.match(out, /outer_in=16711935\b/);
  assert.match(out, /outer_restored=true/);
  assert.match(out, /btn_bg=862388223\b/);    // same as kitdraw's card colour test
  assert.match(out, /btn_pressed_bg=574855679\b/);
});

const engine = new URL('../engine/gpu/', import.meta.url).pathname;
// The android-only modules (ttf, shape, the font data) live in engine/gpu/android; the
// shared ones (gfx, comp, paths, tess, gpu, text_gpu) live in engine/gpu. The adapter test
// needs both sets in one directory.
const engineAndroid = new URL('../engine/gpu/android/', import.meta.url).pathname;
test('kittext_gpu adapter: font metrics, CPU text runs, atlas build', { skip: (!ZIG || !shimOk || !existsSync(engine + 'text_gpu.ruu')) && 'needs RUU_ZIG and engine/gpu/text_gpu.ruu' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitw-android-'));
  for (const f of readdirSync(engine)) if (f.endsWith('.ruu') && f !== 'gpu_main.ruu') copyFileSync(engine + f, join(d, f));
  for (const f of readdirSync(engineAndroid)) if (f.endsWith('.ruu') && f !== 'gpu_main.ruu') copyFileSync(engineAndroid + f, join(d, f));
  copyFileSync(fx('widgets_android/main.ruu'), join(d, 'main.ruu'));
  const out = run(join(d, 'main.ruu'), { shim: true, w: 200, h: 120 });
  assert.match(out, /font_ok=true/);
  assert.match(out, /i_lt_m=true proportional=true/);
  assert.match(out, /total_w_positive=true ar_w_positive=true/);
  assert.match(out, /leaf0_w=\d+ h=20 match=true/);
  assert.match(out, /runs=2 rtl1=true/);
  assert.match(out, /muted_bitmap_ink=0/);
  assert.match(out, /cpu_ink0=true/);
  assert.match(out, /cpu_ink1=true/);
  assert.match(out, /atlas_cells=true/);
});
