// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A recursive enum cons list must build and walk in linear time on every backend, and
// the last-use ownership take must not let two live names share one value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

const file = join(ROOT, 'conformance', 'programs', '119_cons_list_linear.ruu');
const shapes = join(ROOT, 'conformance', 'programs', '122_cons_list_shapes.ruu');
const SHAPES = '1\n5\n1\n-25000\n833316667\n2001000\n1010610\n';
const EXPECTED = '1249975000\n3005\n1249975000\n1249975000\n2\n2\n6\n1\n1\n9\n8\n1\n6\n106\n206\n306\n';

test('cons list of 50000 nodes: interpreter is linear and correct', () => {
  const t0 = Date.now();
  const r = interp(file);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, EXPECTED);
  assert.ok(Date.now() - t0 < 20000, 'interpreter finishes well inside the budget (was quadratic)');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`cons list of 50000 nodes: ${backend} backend is linear and correct`, (t) => {
    if (backend !== 'js' && !HAVE_ZIG) return t.skip('RUU_ZIG not set');
    const d = tmp();
    try {
      const t0 = Date.now();
      const r = built(file, backend, d);
      assert.equal(r.status, 0, r.err);
      assert.equal(r.out, EXPECTED);
      assert.ok(Date.now() - t0 < 60000, 'builds and runs well inside the budget');
    } finally { clean(d); }
  });
}

test('cons list shapes (guards, return/continue, nested match, a take that must copy): all backends agree', (t) => {
  const t0 = Date.now();
  const r = interp(shapes);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, SHAPES);
  assert.ok(Date.now() - t0 < 20000, 'interpreter stays linear');
  const d = tmp();
  try {
    for (const backend of ['js', 'llvm', 'wasm']) {
      if (backend !== 'js' && !HAVE_ZIG) continue;
      const b = built(shapes, backend, d);
      assert.equal(b.status, 0, `${backend}: ${b.err}`);
      assert.equal(b.out, SHAPES, backend);
    }
  } finally { clean(d); }
});
