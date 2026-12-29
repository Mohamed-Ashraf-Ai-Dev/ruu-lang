// THE PRERENDERED BODY MUST NOT SHIP A LIVE CANVAS.
//
// A program that creates a canvas before the site builder snapshots its ui document used to ship that
// canvas as real HTML, and then the canvas host created a second one at runtime. The page opened on a
// blank rectangle the height of the canvas with the app drawing below the fold, and the app's own
// `document.querySelector('canvas')` sizing code sized the dead node instead of the live one. The
// deployed qaema page did exactly that at 320x800: two visible canvases and a 1604-pixel document in
// an 800-pixel viewport.
//
// So the assertion is about the built file, not about a count of calls: a canvas program's page
// contains no canvas element at all, which is what leaves exactly one canvas on the page - the one
// the runtime creates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../compiler/site/build.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/site_canvas');

test('a canvas program builds to a page with no prerendered canvas element', { timeout: 300000 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-site-canvas-'));
  try {
    const dir = join(out, 'site');
    cpSync(fixture, dir, { recursive: true });
    await buildSite(dir, { out: join(out, 'built'), log: () => {} });
    const html = readFileSync(join(out, 'built/index.html'), 'utf8');
    const canvases = html.match(/<canvas[\s>]/g) ?? [];
    assert.equal(canvases.length, 0,
      `the built page must not carry a prerendered canvas: the runtime creates the only one. Found ${canvases.length}:\n` +
      (html.match(/<canvas[^>]*>/g) ?? []).join('\n'));
    assert.match(html, /<div id="ui">/, 'the ui container is still there');
    assert.match(html, /assets\/boot\.js/, 'and so is the boot script that creates the canvas');
    assert.ok(existsSync(join(out, 'built/assets/canvas_host.js')), 'the canvas host is shipped as an asset');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('a site with no canvas still ships its own body', { timeout: 300000 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-site-plain-'));
  try {
    const dir = join(out, 'site');
    cpSync(join(root, 'examples/site/shop'), dir, { recursive: true });
    await buildSite(dir, { out: join(out, 'built'), log: () => {} });
    const html = readFileSync(join(out, 'built/index.html'), 'utf8');
    const body = /<div id="ui">([\s\S]*?)<\/div>/.exec(html);
    assert.ok(body, 'the ui container is there');
    assert.ok(body[1].trim().length > 0, 'the program own html is inside it: skipping canvases must not empty a page');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// THE NESTED CASE, which is the one the child-only filter missed and the one this file did not
// assert. tests/site_canvas mounts its canvas as a direct child of the ui container, so that test
// passed even while examples/site/lab shipped a live canvas three levels down: the lab's /gl route
// builds <div id="glbox"><canvas></canvas></div> inside <main><div class="ruu-container">. A filter
// that only looks at direct children leaves it, and the page then carries a dead canvas above the
// one the runtime creates - the exact defect, through the shape a real page has.
//
// AND THE PAGE KEEPS ITS CONTENT. Dropping the canvas node is the whole fix: a filter that dropped
// the subtree containing the canvas would take the h1 and the "context 0" paragraph with it, which
// is a page that lost its text to fix a box. So the assertions below are both halves of the same
// claim - no canvas, and the content that surrounded it still in the prerendered HTML.
test('a canvas nested inside a wrapper div is dropped and the page keeps its content', { timeout: 300000 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-site-nested-'));
  try {
    const dir = join(out, 'site');
    cpSync(join(root, 'examples/site/lab'), dir, { recursive: true });
    await buildSite(dir, { out: join(out, 'built'), log: () => {} });
    const html = readFileSync(join(out, 'built/gl/index.html'), 'utf8');
    const found = html.match(/<canvas[^>]*>/g) ?? [];
    assert.equal(found.length, 0,
      `a canvas nested inside a wrapper div must not be shipped either: ${found.join(' ')}`);
    assert.match(html, /<h1>WebGL<\/h1>/, 'the heading that surrounded the canvas is still there');
    assert.match(html, /context 0/, 'and so is the paragraph after it');
    assert.match(html, /<div id="glbox">\s*<\/div>/, 'the wrapper survives with its canvas removed, not the whole subtree');
    assert.match(html, /<div id="ui">/, 'the ui container is still there');
    assert.match(html, /assets\/boot\.js/, 'and so is the boot script that creates the canvas');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
