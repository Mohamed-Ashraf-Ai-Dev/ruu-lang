// The running marker is the only crash evidence a launch can leave when the process dies with no
// crash log, so it has to be exactly right: a run that stops cleanly must leave nothing behind,
// a late write must not put the marker back, and a marker from another build (or another install
// of this one) must be discarded by identity rather than by its timestamp.
//
// These checks drive the real RunMarker class the shell uses - the same source file the wrapper
// is built from - on a plain JVM. Needs a Java compiler: javac on PATH, or RUU_ECJ=/path/ecj.jar.
// Skips when neither is available.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const marker = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/RunMarker.java');
const activity = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java');
const harness = join(root, 'tests/java/MarkerHarness.java');

const have = (cmd, args) => {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
};
const javac = have('javac', ['-version']);
const ecjJar = [process.env.RUU_ECJ, '/tmp/apk/sdk/ecj.jar'].filter(Boolean).find((p) => existsSync(p));
const skip = javac || ecjJar ? false : 'needs a Java compiler (javac, or RUU_ECJ=/path/ecj.jar)';

test('the running marker: a clean stop leaves no marker, and identity not the clock decides', { skip }, () => {
  // The shell must use the tested class for both the write and the clear; a second copy of the
  // rules inside the activity is exactly how the two drifted apart before.
  const act = readFileSync(activity, 'utf8');
  assert.match(act, /new RunMarker\(dir\)/, 'the activity must build its marker through RunMarker');
  assert.match(act, /mark\.readPrevious\(/, 'the activity must classify the previous marker through RunMarker');
  assert.match(act, /mark\.write\(/, 'the activity must write the marker through RunMarker');
  assert.match(act, /clearMark\("onStop"\)/, 'onStop must clear the marker');
  assert.match(act, /clearMark\("onDestroy"\)/, 'onDestroy must clear the marker');
  assert.ok(!/atomicWrite\("running\.txt"/.test(act), 'nothing may write running.txt around RunMarker');

  const out = mkdtempSync(join(tmpdir(), 'ruu-mark-'));
  const src = [marker, harness];
  const c = javac
    ? spawnSync('javac', ['-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' })
    : spawnSync('java', ['-jar', ecjJar, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' });
  assert.equal(c.status, 0, 'compile failed: ' + c.stdout + c.stderr);

  const scratch = join(out, 'scratch');
  const r = spawnSync('java', ['-cp', out, 'dev.ruu.app0.MarkerHarness', scratch], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'harness failed:\n' + r.stdout + r.stderr);
  assert.ok(!/^FAIL/m.test(r.stdout), r.stdout);
  assert.ok(/^done$/m.test(r.stdout), r.stdout);
  for (const what of [
    'no-marker-after-stop',
    'next-launch-sees-clean',
    'late-write-refused',
    'late-write-no-marker',
    'clear-idempotent',
    'clear-removes-tmp',
    'other-build-reason',
    'other-install-reason',
    'no-identity-reason',
    'clock-ignored',
  ]) {
    assert.match(r.stdout, new RegExp('^ok ' + what + '$', 'm'), 'missing check: ' + what + '\n' + r.stdout);
  }
});
