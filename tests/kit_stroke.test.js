// The stroke primitive: a box can be outlined, the outline lands inside its own rect, and adding
// one never changes the box's size or position. That last property is the one that matters - a
// stroke that grew the box would move every sibling in every layout that used it.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();

// This row does NOT skip when the toolchain is absent. A skipped row reports pass 0 fail 0, which
// is the same green badge as a row that ran and held, and the pixels here are the only proof the
// primitive does what its name says. A lane that runs kit tests needs zig; a lane without it should
// say so out loud rather than pass quietly.
test('kit: a stroke paints inside the rect and leaves the layout untouched', () => {
  assert.ok(zig, 'RUU_ZIG is not set: the stroke proof needs the llvm backend to paint, so this row cannot pass without it');
  assert.ok(shim && existsSync(shim), `the host shim is missing at ${shim}: the stroke proof needs it to build`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-stroke-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', join(root, 'tests', 'kit', 'stroke.ruu'), '--backend=llvm', `--link=${shim}`, `--out=${out}`, `--module-root=${join(root, 'engine', 'gpu')}`], { encoding: 'utf8', cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const o = String(r.stdout);
  // The same box, stroked and not, lays out identically.
  assert.match(o, /rect_plain=20,20,80,60/);
  assert.match(o, /rect_stroked=20,20,80,60/);
  assert.match(o, /same_size=true/);
  // And the paint: the edge is the stroke colour, the middle is the card, one pixel out is the page.
  assert.match(o, /edge_is_stroke=true/);
  assert.match(o, /inside_is_card=true/);
  assert.match(o, /outside_is_page=true/);
  // The stroke's outer edge is the box's edge: with a 3 px width the first row and column are the
  // stroke, not a ring of the box's own fill. An inset by floor(width/2) left that ring, and card
  // fill on page is 1.11:1, so the visible edge read soft.
  assert.match(o, /outer_row_is_stroke=true outer_col_is_stroke=true/);
});
