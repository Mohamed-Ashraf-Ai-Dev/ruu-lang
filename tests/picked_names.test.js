// The picker's naming rules, run on a JVM. PickedNames.java imports nothing from android.*, so the
// half of the picker that decides what a file is called can be tested here; the half that copies
// bytes needs a device and is covered by the emulator lane, not by this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/PickedNames.java');
const harness = join(root, 'tests/bridge/PickedNamesHarness.java');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('a picked file gets a name that is safe to create, and never overwrites one', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the picker naming harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-picked-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, src, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the naming rules failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.PickedNamesHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the naming harness failed (status ${run.status}, signal ${run.signal}):\n${log.slice(-2000)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
