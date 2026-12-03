// kit::layout nested sizing: a row inside a column and a column inside a row must be measured
// on the parent's axes. Before the fix a container was measured on its own axes, so a row in a
// column reported its width as its height (and a column in a row reported the reverse).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;

test('kit nested layout uses the parent axes', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitnested-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/nested.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program')).stdout);
  // row: 24 + 6 + 56 wide, 20 tall, pad 4 -> 94x28; card: pad 10 -> 114x48
  assert.match(out, /^row 94x28$/m);
  assert.match(out, /^card 114x48$/m);
  assert.match(out, /^leaf 24x20 56x20$/m);
  // column in a row: widest child 24 + pad 4 -> 28 wide, 20 + 4 + 20 + pad 4 -> 48 tall
  assert.match(out, /^inner 28x48$/m);
});
