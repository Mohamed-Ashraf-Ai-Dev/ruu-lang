// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE CANVAS UNIT AT THE EDGE: what a program is promised at any device pixel ratio.
//
// A canvas has two coordinate systems and they are equal only at ratio 1: the program's LOGICAL
// pixels, and the DEVICE pixels of the backing store. The host composes the ratio, so the promise is
// that a program's numbers are logical everywhere - the pointer it reads, the size it draws at, the
// size an image reports. This file asserts that promise at 1, 2 and 3 (3 is the phone) and at 1.5 and
// 1.25, because a fractional ratio is where a rounding assumption that held at 2 breaks.
//
// Two instruments, because the two halves of the path need different ones:
//   - the pointer arrives from the browser, so it is measured against a canvas built the way the host
//     builds one: a device-sized backing store and a CSS box whose scale is known. That is the whole
//     boundary - the browser supplies clientX and the rect, and nothing else.
//   - drawing and shadows need real pixels, so examples/canvas/ratio_units.ruu runs in headless
//     Chrome at each ratio and reads them back.
//
// RED-BEFORE: every check in this file was red with the defect reintroduced in canvas_host.js and
// green with it removed, at the ratios named in the commit message. A check that passed at ratio 2
// the first time it was written would have proved nothing.
import { outText } from './helpers/dump-dom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dumpPageWhenReady, GL_ARGS } from './_chrome_page.mjs';
import { installCanvasHost } from '../compiler/backend/canvas_host.js';
import { ALL_RATIOS, chromeArgsForRatio, ratioCases, ratioName } from './_render_ratios.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);

// ---- the pointer, against a canvas the way the host builds one ----------------------------------

// A canvas element with a device-sized backing store and a CSS box, plus the listeners the host
// registers. `box` is the CSS box the browser reports; it is NOT the backing store, and at ratio 2 it
// is not the logical width either unless nothing stretched it.
function hostWithCanvas(t, dpr, { left = 10, top = 20, boxW = 200, boxH = 100 } = {}) {
  const listeners = {};
  const ctx = { setTransform() {} };
  const node = {
    width: 1, height: 1, style: {}, $ctx: ctx,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left, top, width: boxW, height: boxH }),
    addEventListener: (name, f) => { listeners[name] = f; },
  };
  const doc = { createElement: () => node, addEventListener: (name, f) => { listeners['doc:' + name] = f; } };
  const nodes = [null];
  const host = { err() {}, $nodes: nodes, $keep: (n) => nodes.push(n) - 1, $el: (h) => nodes[h] };
  // The screen this test is pretending to be, for the whole test: c2d_dpr() reports the live screen,
  // so putting it back early would make every assertion below run against a ratio of 1.
  const prev = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = dpr;
  t.after(() => { if (prev === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prev; });
  installCanvasHost(host, doc);
  const c = host.c2d_create(200, 100);
  return { host, node, listeners, c };
}

// THE ONE THAT BREAKS APPS. A tap 50 CSS pixels into a 200-logical-pixel canvas that is displayed at
// its logical size is a tap at logical 50, whatever the screen's ratio is. The host used to divide by
// the BACKING STORE (canvas.width / rect.width), which is the ratio, so at 2 the program read 100 and
// at 3 it read 150 - and every hit test in every c2d app was wrong on a phone.
for (const dpr of ALL_RATIOS) {
  test(ratioName('canvas host: a pointer arrives at the logical coordinate it was tapped at', dpr), (t) => {
    const { host, node, listeners, c } = hostWithCanvas(t, dpr);
    // The host built what a canvas at this ratio is: a device-sized backing store, a logical CSS box.
    assert.equal(node.width, Math.round(200 * dpr), `backing store is logical x ratio at ratio ${dpr}`);
    assert.equal(node.style.width, '200px', `the CSS box is the logical width at ratio ${dpr}`);
    assert.equal(host.c2d_dpr(), dpr);
    host.c2d_on(c, 'mousemove', () => {});
    listeners.mousemove({ clientX: 60, clientY: 45, button: 0 });
    assert.equal(host.c2d_ev_num(c, 'x'), 50, `x at ratio ${dpr}`);
    assert.equal(host.c2d_ev_num(c, 'y'), 25, `y at ratio ${dpr}`);
  });
}

// The CSS box is a separate scale from the ratio: maxWidth:100% can shrink a canvas to half its
// logical width, and then 50 CSS pixels is 100 logical pixels. Both conversions at once is where a
// fix that divided by the ratio in the pointer handler would be wrong twice over.
for (const dpr of ALL_RATIOS) {
  test(ratioName('canvas host: a shrunk CSS box converts through its own scale, not the ratio', dpr), (t) => {
    const { host, listeners, c } = hostWithCanvas(t, dpr, { boxW: 100, boxH: 50 });
    host.c2d_on(c, 'mousemove', () => {});
    listeners.mousemove({ clientX: 60, clientY: 45, button: 0 });
    assert.equal(host.c2d_ev_num(c, 'x'), 100, `x at ratio ${dpr}`);
    assert.equal(host.c2d_ev_num(c, 'y'), 50, `y at ratio ${dpr}`);
  });
}

// A shadow offset is logical in both directions: the browser applies it in device space, so the host
// scales it out and divides it back. A getter that returned the device number would be the same
// defect with the sign flipped - a program reading 60 after setting 30 at ratio 2.
for (const dpr of ALL_RATIOS) {
  test(ratioName('canvas host: a shadow offset is logical in and out', dpr), (t) => {
    const { host, node, c } = hostWithCanvas(t, dpr);
    host.c2d_set_num(c, 'shadowOffsetX', 30);
    host.c2d_set_num(c, 'shadowOffsetY', -12.5);
    assert.equal(node.$ctx.shadowOffsetX, 30 * dpr, `device offset at ratio ${dpr}`);
    assert.equal(node.$ctx.shadowOffsetY, -12.5 * dpr, `device offset at ratio ${dpr}`);
    assert.equal(host.c2d_get_num(c, 'shadowOffsetX'), 30);
    assert.equal(host.c2d_get_num(c, 'shadowOffsetY'), -12.5);
  });
}

// ---- the drawing path, against real pixels in a real browser -------------------------------------

// The checks examples/canvas/ratio_units.ruu performs, as the page prints them. A list and not a
// count: a check that silently stopped running is what a count cannot see, and this fixture exists to
// name the unit each call works in.
const EXPECTED = [
  'draw_image draws a canvas at its logical size',
  'draw_image stops at its logical size',
  'draw_image starts at its logical origin',
  'draw_image_sub takes its source rectangle in logical units',
  'image size is the logical size of the pixels',
  'draw_image draws a decoded image at its logical size',
  'shadow offset lands 30 logical pixels away',
  'shadow offset is not shortened by the ratio',
  'shadow offset is not lengthened by the ratio',
];

let built = null;
const buildOnce = () => {
  if (built) return built;
  const out = mkdtempSync(join(tmpdir(), 'ruu-ratio-'));
  const r = spawnSync(process.execPath, [cli, 'build', join(root, 'examples/canvas/ratio_units.ruu'), '--backend=js', '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  built = out;
  return out;
};

// Through the one helper, like the other browser tests. This file used to unescape its own way and
// got the order wrong - &amp; first, so a literal "&amp;gt;" in a page's output came back as ">"
// after two passes. The helper unescapes &amp; last for exactly that reason.
const outOf = (html) => outText(html);

for (const { dpr, name } of ratioCases('canvas: a bitmap draws at a logical size and a shadow lands at a logical offset')) {
  test(name, { skip: !chrome, timeout: 120000 }, async () => {
    const out = buildOnce();
    const page = await dumpPageWhenReady('file://' + join(out, 'program.html'), {
      deadlineMs: 30000,
      args: chromeArgsForRatio(dpr, GL_ARGS),
    });
    const text = outOf(page.html);
    const lines = text.split('\n').filter((l) => l.trim());
    const observed = lines.filter((l) => l.startsWith('ok ')).map((l) => l.slice(3));
    const failed = lines.filter((l) => l.startsWith('FAIL ')).map((l) => l.slice(5));
    // The ratio the page ACTUALLY ran at, from the page itself. A run whose flag did not take effect
    // is a run at 1 that would pass everything, so this is asserted before any check is read.
    const said = Number((/^ratio (\S+)$/m.exec(text) ?? [])[1]);
    const why = `page ${page.ready ? `signalled ready after ${page.elapsedMs} ms` : `never signalled ready (${page.elapsedMs} ms)`}, ` +
      `boot ${JSON.stringify(page.boot)}${page.error ? `, error ${JSON.stringify(page.error)}` : ''}; ` +
      `ok ${JSON.stringify(observed)}, FAIL ${JSON.stringify(failed)}`;
    assert.ok(page.ready, why);
    assert.equal(said, dpr, `the page must have run at ratio ${dpr}, and it says ${JSON.stringify(said)}; ${why}`);
    assert.deepEqual(failed, [], why);
    assert.ok(/^done$/m.test(text), `the page must print done after its last check: ${why}`);
    const missing = EXPECTED.filter((c) => !observed.includes(c));
    const unexpected = observed.filter((c) => !EXPECTED.includes(c));
    assert.deepEqual({ missing, unexpected }, { missing: [], unexpected: [] }, why);
  });
}
