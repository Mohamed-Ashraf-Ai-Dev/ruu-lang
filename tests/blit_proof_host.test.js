// examples/blit-proof is the program the device row runs, and this is its host half: the same
// program, same constants, on the framebuffer shim. It cannot prove the device - the icon call
// fails here with no wrapper and prints icon_call_failed - but it does prove the twenty numbers the
// device log will be read against are the right numbers, so a device run that FAILs is a surface
// problem and not arithmetic in the program.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostShim } from './_shim.js';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const root = new URL('..', import.meta.url).pathname;

test('the blit-proof program agrees with its own constants on the host', { timeout: 300000, skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-blitproof-'));
  const src = join(root, 'examples/blit-proof/main.ruu');
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', src, '-o', join(d, 'p'), '--backend=llvm',
    `--link=${SHIM}`, '--cap=env', `--module-root=${join(root, 'engine/gpu')}`, `--module-root=${join(root, 'compiler/stdruu')}`],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, `build failed:\n${b.stdout}${b.stderr}`);
  const run = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' } });
  const out = String(run.stdout) + String(run.stderr);
  assert.equal(run.status, 0, `the program failed (${run.status}):\n${out}`);
  assert.doesNotMatch(out, /^FAIL /m, `a blit check failed on the host, so the device would fail for the same reason:\n${out}`);
  // 17 checks: the handle, three draws, and every pixel each draw is read back at. The icon half
  // adds two more when a wrapper answers, which the host has none of.
  assert.match(out, /^pass=17 fail=0$/m, `expected the 17 host checks to pass:\n${out}`);
  assert.match(out, /^icon_call_failed$/m, 'with no wrapper the icon call must report itself, not crash');
});
