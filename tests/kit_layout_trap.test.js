// A hug text leaf that reaches kit::layout with no font metrics must abort, not fall back to the
// 8px-per-character guess that shipped a clipped button label ("Cance"). This is the negative
// half of the metrics rule: kittext::apply/kittext::layout make the metrics path the only one
// that can size a text box, and a caller who skips it gets a trap instead of a wrong width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;

test('kit::layout traps on a hug text leaf without metrics', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kit-trap-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/layout_nometrics.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'));
  const out = String(r.stdout) + String(r.stderr);
  assert.notEqual(r.status, 0, 'kit::layout accepted a hug text leaf with no metrics: ' + out);
  assert.match(out, /kit::layout: hug text leaf 'Cancel' reached layout without metrics/);
  assert.doesNotMatch(out, /NO-TRAP/, 'the program ran past the trap');
});
