// The fixed-point layer refuses a pixel value. A parameter named _fp takes 1/256 px, and an int64
// cannot say so: an app passed y=120 px into a baseline of 45 px type, which is 0.47 px, and every
// string drew at the top edge with a clean log and a swapped frame. The check is that a pixel value
// in that field is refused rather than drawn.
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

function build(name, out) {
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', join(root, 'tests', 'kit', name), '--backend=llvm', `--link=${shim}`, `--out=${out}`,
    `--module-root=${join(root, 'tests', 'fonts')}`, `--module-root=${join(root, 'engine', 'gpu')}`], { encoding: 'utf8', cwd: root });
  assert.equal(b.status, 0, b.stderr);
}

test('shapedraw: a baseline in the right unit draws, a pixel value in the 1/256 field is refused', () => {
  assert.ok(zig, 'RUU_ZIG is not set: this proof paints and therefore needs the llvm backend');
  assert.ok(shim && existsSync(shim), `the host shim is missing at ${shim}`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-fp-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));

  const ok = join(dir, 'ok');
  build('fp_ok.ruu', ok);
  const r1 = spawnSync(join(ok, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r1.status, 0, String(r1.stderr));
  assert.match(String(r1.stdout), /FP-OK/);

  const bad = join(dir, 'bad');
  build('fp_bad.ruu', bad);
  const r2 = spawnSync(join(bad, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(r2.status, 0, 'a pixel baseline in a 1/256 field must not draw');
  assert.match(String(r2.stderr) + String(r2.stdout), /under one em/);
  assert.doesNotMatch(String(r2.stdout), /FP-NOT-CAUGHT/);
});
