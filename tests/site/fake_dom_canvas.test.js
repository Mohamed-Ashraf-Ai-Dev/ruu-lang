// RATIO-INDEPENDENT: this is the site PRERENDER, where a canvas is given a no-op 2d context on purpose
// - drawing happens at runtime, the prerender is a snapshot. What it asserts is that the route ships
// and boots with the c2d_ host functions installed. No pixels exist to depend on a ratio.
// A site using the canvas library failed to build and to boot: the prerender had no c2d_ host
// functions (the route shipped empty with a warning) and the browser boot did not install
// ui_host/canvas_host either, so the page errored with "missing host function 'c2d_create'".
// Now build.js ships and installs both when the program has c2d_ externs, and the prerender DOM
// gives canvases a no-op 2d context (drawing happens at runtime; the prerender is a snapshot).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDocument, serialize } from '../../compiler/site/fake_dom.js';
import { buildSite } from '../../compiler/site/build.js';

test('canvas elements get a no-op 2d context with zeroed measurements', () => {
  const doc = makeDocument();
  const c = doc.createElement('canvas');
  c.width = 200; c.height = 100;
  assert.equal(serialize(c), '<canvas width="200" height="100"></canvas>');
  const k = c.getContext('2d');
  assert.ok(k, 'a canvas has a 2d context while prerendering');
  assert.equal(k.canvas, c);
  k.fillStyle = '#3a7';
  k.fillRect(10, 10, 50, 30); // draws nothing, must not throw
  k.beginPath(); k.arc(0, 0, 5, 0, 7); k.fill();
  assert.equal(k.measureText('hi').width, 0);
  assert.deepEqual(k.getLineDash(), []);
  assert.equal(k.isPointInPath(0, 0), false);
  assert.equal(k.getImageData(0, 0, 2, 3).data.length, 24);
  k.setTransform(k.getTransform());
  k.createLinearGradient(0, 0, 1, 1).addColorStop(0, 'red');
  assert.equal(c.toDataURL(), 'data:,');
  assert.equal(c.getContext('webgl'), null); // no WebGL while prerendering
  assert.equal(doc.createElement('div').getContext('2d'), null);
});

test('style properties, computed style, observers and blob URLs exist while prerendering', () => {
  const doc = makeDocument();
  const d = doc.createElement('div');
  d.style.maxWidth = '100%'; // direct property write, like canvas_host.js does
  d.style.setProperty('flex-direction', 'row');
  assert.equal(d.style.getPropertyValue('max-width'), '100%');
  assert.equal(d.style.maxWidth, '100%');
  assert.equal(serialize(d), '<div style="max-width:100%;flex-direction:row"></div>');
  assert.equal(doc.win.getComputedStyle(d).getPropertyValue('max-width'), '100%');
  // Observers install and never fire.
  for (const K of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver']) {
    const o = new doc.win[K](() => { throw new Error('must not fire'); });
    o.observe(d); o.disconnect();
  }
  const u = doc.win.URL.createObjectURL(new Blob(['x']));
  assert.ok(u.startsWith('blob:prerender/'));
  doc.win.URL.revokeObjectURL(u);
  assert.equal(doc.fonts.status, 'loading');
});

test('a canvas site builds with NO prerendered canvas, and the hosts shipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-canvas-site-'));
  const out = mkdtempSync(join(tmpdir(), 'ruu-canvas-out-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'C', entry: 'src/main.ruu' }));
    writeFileSync(join(dir, 'src', 'main.ruu'), [
      'import web;',
      'import canvas;',
      'fn main() {',
      '  let c = canvas::create(200, 100);',
      '  canvas::mount(c);',
      '  canvas::set_fill(c, "#3a7");',
      '  canvas::fill_rect(c, 10.0, 10.0, 50.0, 30.0);',
      '}',
      '',
    ].join('\n'));
    const warnings = [];
    await buildSite(dir, { out, log: (m) => { if (/warn/i.test(m)) warnings.push(m); } });
    assert.deepEqual(warnings, []);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    // THE CONTRACT CHANGED AND THIS ASSERTION DID NOT. It used to require the prerendered canvas in
    // the built page; 30b2290a measured why that is wrong - the page then carried two canvases, one
    // dead node above the live one, and the app's own querySelector('canvas') sizing code sized the
    // dead one (the qaema page: two canvases and a 1604-pixel document in an 800-pixel viewport).
    // So the built page must carry NO canvas at all, and the runtime creates the only one.
    const canvases = html.match(/<canvas[\s>]/g) ?? [];
    assert.equal(canvases.length, 0,
      `the built page must not carry a prerendered canvas: the runtime creates the only one. Found ${canvases.length}:\n` +
      (html.match(/<canvas[^>]*>/g) ?? []).join('\n'));
    assert.match(html, /<div id="ui">/, 'the ui container is still there');
    const boot = readFileSync(join(out, 'assets', 'boot.js'), 'utf8');
    assert.match(boot, /installUiHost\(host, document\)/);
    assert.match(boot, /installCanvasHost\(host, document\)/);
    // ui_host installs before canvas_host (canvas uses its handle table).
    assert.ok(boot.indexOf('installUiHost(host, document)') < boot.indexOf('installCanvasHost(host, document)'));
    readFileSync(join(out, 'assets', 'ui_host.js'), 'utf8');
    readFileSync(join(out, 'assets', 'canvas_host.js'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('a gl site (gl::start) ships ui_host + gl_host, keeps its text, and prerenders no canvas', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-gl-site-'));
  const out = mkdtempSync(join(tmpdir(), 'ruu-gl-out-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'G', entry: 'src/main.ruu' }));
    writeFileSync(join(dir, 'src', 'main.ruu'), [
      'import web;',
      'import gl;',
      'fn main() {',
      '  let c = gl::start(320, 200, false);',
      '  let p = web::create("p");',
      '  if c == 0 { p.set_text("no WebGL here"); } else { p.set_text("have WebGL"); }',
      '  web::root().append(p);',
      '}',
      '',
    ].join('\n'));
    await buildSite(dir, { out, log: () => {} });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    // gl_create is stubbed to 0 while prerendering, so the program takes its no-WebGL branch. The
    // canvas node it also built is dropped from the built page (30b2290a, 215a167f - at any depth,
    // and nothing else goes with it), and the text the program wrote must survive that drop: a
    // filter that removed the whole subtree would take a no-JS reader's only content with it.
    const canvases = html.match(/<canvas[\s>]/g) ?? [];
    assert.equal(canvases.length, 0,
      `the built page must not carry a prerendered canvas. Found ${canvases.length}:\n` +
      (html.match(/<canvas[^>]*>/g) ?? []).join('\n'));
    assert.match(html, /no WebGL here/, 'the text the program wrote is still in the page');
    const boot = readFileSync(join(out, 'assets', 'boot.js'), 'utf8');
    assert.match(boot, /installUiHost\(host, document\)/);
    assert.match(boot, /installGlHost\(host, document\)/);
    readFileSync(join(out, 'assets', 'ui_host.js'), 'utf8');
    readFileSync(join(out, 'assets', 'gl_host.js'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});
