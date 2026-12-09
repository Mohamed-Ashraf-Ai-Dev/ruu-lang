// One face identity per shaping call, not one per glyph.
//
// gsub's class cache keys on the face identity, the GDEF offset and the GDEF length. The key is
// right; the price was not. face_identity walks the font's table directory (236 byte reads on the
// app's Amiri), and class_cache asked for it on every call, which is every glyph the lookup flags
// skip over. The shaper now computes it once per shaping call and hands it down.
//
// This change is measured, not mutated, and the reason there is no red test is worth stating: the
// counter it asserts on does not exist before the change, and a test that goes red for a missing
// symbol has not shown anything about the defect. The numbers either side of the change, from the
// same fixture on the same font: 971 identity computations for a 13-glyph line and 586 for a
// 9-glyph line before, 1 and 1 after. The before numbers come from a counter added to the
// pre-change code only to measure it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/class_identity.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-class-identity-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function lines(out) {
  const got = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i <= 0) continue;
    const f = {};
    for (const part of line.slice(i + 1).split('|')) {
      const j = part.indexOf('=');
      if (j > 0) f[part.slice(0, j)] = part.slice(j + 1);
    }
    got[line.slice(0, i)] = f;
  }
  return got;
}

function run(backend) {
  const roots = ['--module-root=' + fonts, '--module-root=' + gpu];
  let r;
  if (backend === 'interp') {
    r = spawnSync(process.execPath, [ruu, 'run', src, ...roots], { encoding: 'utf8' });
  } else {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`, ...roots], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
    r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  }
  assert.equal(r.status, 0, `${backend} run: ${r.stdout}${r.stderr}`);
  return lines(r.stdout);
}

for (const backend of ['interp', 'js']) {
  test(`a shaping call computes the face identity once, not once per glyph (${backend})`, { timeout: 900000 }, () => {
    const got = run(backend);
    for (const k of ['first', 'second']) assert.ok(got[k], `missing the ${k} line in ${backend}`);
    // A line long enough that the per-glyph count could not have been 1.
    assert.ok(Number(got.first.glyphs) >= 10, `${backend}: the first line shapes ${got.first.glyphs} glyphs`);
    assert.equal(got.first.calls, '1', `${backend}: one identity for the first shaping call`);
    assert.equal(got.second.calls, '1', `${backend}: one identity for the second shaping call`);
  });
}
