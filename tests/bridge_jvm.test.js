// Bridge.java is the wrapper's dynamic bridge: a Ruu program names a Java class, method or field at
// run time and reflection performs the call. None of it imports android.*, so the whole thing can
// be compiled and exercised on a JVM with no phone and no android.jar - which is the only way to
// test the marshalling, the overload scoring, the batch attribution and the error codes before a
// dex rebuild. This test compiles Bridge.java plus tests/bridge/BridgeHarness.java and runs it.
//
// It skips, with a reason, when there is no Java compiler here. The dex build in CI still needs
// javac, so a machine without one cannot build the wrapper either.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bridge = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Bridge.java');
const netJava = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Net.java');
const harness = join(root, 'tests/bridge/BridgeHarness.java');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

// javac when there is one, otherwise the ecj jar that tools/build-wrapper.sh also accepts.
function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the bridge marshals, batches and reports errors the way its docs say', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the bridge harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-bridge-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, bridge, netJava, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the bridge failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.BridgeHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the bridge harness failed (status ${run.status}, signal ${run.signal}):\n${log.slice(-2000)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // The batch case is the one that justifies the service, so its line is asserted by name: one
    // call, thirteen answers, and a failure in the middle that stays in its own slot.
    assert.match(log, /PASS {2}batch of 13 -> 13 answer lines from ONE call/);
    assert.match(log, /PASS {2}batch line 4 {2}-> {2}error no_class java\.lang\.NoSuchClass/);
    assert.match(log, /PASS {2}batch line 5 {2}-> {2}ok s42/);
    assert.match(log, /PASS {2}batch of 65 {2}-> {2}error bad_op batch_too_large 65 of 64/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
