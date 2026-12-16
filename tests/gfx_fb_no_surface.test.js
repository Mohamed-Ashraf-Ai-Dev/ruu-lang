// gfx_fb::px_get and gfx_fb::read_back over a canvas with NO surface.
//
// The wasm framebuffer is process-global and gfx_fb::px_get went straight to wasm::fb_get, so a canvas
// from surface_probe - documented as "geometry only, no framebuffer behind it" - read the live
// framebuffer and answered plausible pixels from something the program never drew. That is the shape
// this file pins shut: a canvas with nothing behind it must say so, not answer a picture.
//
// THE ORDER MATTERS. The geometry canvas is read AFTER a live canvas has been drawn on, so a px_get
// that still went to the global framebuffer would answer the drawn red pixel here. Read before
// anything exists, it would answer 0 for the wrong reason and the fixture would pass while the defect
// stood - which is how this one survived.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fbnosurf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const PROG = `import gfx_fb;

fn main() {
  var c = gfx_fb::new_canvas(2, 2);
  gfx_fb::px_fill_rect(&mut c, 0, 0, 1, 1, gfx_fb::rgb(255, 0, 0));
  let s = gfx_fb::screen_canvas(2, 2);
  print("screen px_get " + to_string(gfx_fb::px_get(&s, 0, 0)));
  let g = gfx_fb::surface_probe(4, 4);
  print("geometry px_get " + to_string(gfx_fb::px_get(&g, 0, 0)));
  match gfx_fb::read_back(&g) {
    Ok(px) => { print("geometry read_back " + to_string(px.len()) + " pixels, which it must not"); }
    Err(e) => { print("geometry read_back " + e.code); }
  }
  var g2 = gfx_fb::surface_probe(2, 2);
  gfx_fb::px_set(&mut g2, 0, 0, gfx_fb::rgb(0, 0, 255));
  print("after a write through geometry " + to_string(gfx_fb::px_get(&s, 0, 0)));
  match gfx_fb::read_back(&c) {
    Ok(px) => { print("live " + to_string(px.len()) + " first " + to_string(px[0])); }
    Err(e) => { print("live " + e.code); }
  }
}
`;

const EXPECTED = [
  'screen px_get 4278190335',
  'geometry px_get 0',
  'geometry read_back gfx::no_surface',
  'after a write through geometry 4278190335',
  'live 4 first 4278190335',
];

const src = join(dir, 'nosurface.ruu');
writeFileSync(src, PROG);

test('a geometry-only canvas is refused by read_back and answers 0 from px_get', { timeout: 180000 }, () => {
  const out = join(dir, 'wasm');
  const b = run([RUU, 'build', src, '--backend=wasm', '--module-root=examples/gfx', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const r = run([join(out, 'program.mjs')]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});

test('the interpreter answers the same five lines', { timeout: 180000 }, () => {
  const r = run([RUU, 'run', src, '--module-root=examples/gfx']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});
