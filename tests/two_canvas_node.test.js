// canvas::node(c) IS THE ONLY WAY TO REACH A SPECIFIC CANVAS ELEMENT, and until this file nothing
// in the suite referenced it or its fixture at all: examples/web/two_canvas.ruu was run by hand,
// once, and the function's own refusal had never been exercised.
//
// WHAT CAN AND CANNOT BE ASSERTED HERE. The fixture is a browser page: it needs a canvas host and a
// web host, and the js backend's runtime answers "missing host function 'c2d_create' in
// globalThis.ruuHost" when it is run under node. So this test does not print the program's own
// "two_canvas: ok" line - it cannot, without a browser harness - and it says so instead of implying
// otherwise. What it asserts is what a build can prove: the program compiles with canvas::node, and
// the emitted js program really calls the bridge the function exists for (c2d_web_node). At the
// commit before canvas::node existed this build fails by name - E0404, "'node' is not exported by
// module 'canvas'" - which is the red this test was written against.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'examples/web/two_canvas.ruu');

test('the two-canvas fixture compiles, and the emitted program calls the handle bridge', { timeout: 300000 }, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-two-canvas-'));
  try {
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(r.status, 0, `examples/web/two_canvas.ruu must build with canvas::node: ${r.stderr}`);
    const program = join(out, 'program.mjs');
    assert.ok(existsSync(program), 'the js build wrote a program');
    const js = readFileSync(program, 'utf8');
    // The bridge is the whole point: a canvas handle lives in the ui table and a web handle in the
    // web table, and c2d_web_node is the call that crosses between them for THIS canvas.
    assert.match(js, /c2d_web_node/, 'the emitted program reaches the canvas through the handle bridge');
    assert.match(js, /web_set_attr/, 'and sets an attribute through the web node it got back');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// The fixture's own facts, read from the source, because they are the shape the test above would
// check on a device: both canvases are marked by handle, and the selector that answers the first
// canvas is used only to show what it cannot do.
test('the fixture marks both canvases by handle and shows what the selector cannot reach', () => {
  const src = readFileSync(fixture, 'utf8');
  assert.match(src, /let n1 = canvas::node\(c1\);/, 'the first canvas is reached by its handle');
  assert.match(src, /let n2 = canvas::node\(c2\);/, 'and so is the second');
  assert.match(src, /n1\.set_attr\("data-which", "first"\)/, 'the first canvas is marked');
  assert.match(src, /n2\.set_attr\("data-which", "second"\)/, 'and the second is marked separately');
  assert.match(src, /web::query\("canvas"\)/, 'the selector is still in the fixture, as the contrast');
  assert.match(src, /data-by-query/, 'and its result is marked as the first-only one');
});
