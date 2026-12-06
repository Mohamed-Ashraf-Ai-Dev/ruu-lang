// Sensors.java's kind table, checked on a JVM. The mapping from the name a program writes
// ("accel", "mag", ...) to the platform sensor it registers is the one part of the sensor path that
// cannot be told right from wrong by a device run: a phone lying still and a phone whose "mag" was
// wired to the gyroscope both answer three numbers. This compiles Sensors.java against android.jar
// and asserts the mapping against the platform constants, so the wiring fails here instead.
//
// It skips, with a reason, when there is no Java compiler or no android.jar on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sensors = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Sensors.java');
const harness = join(root, 'tests/bridge/SensorsHarness.java');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

// The stubs jar, wherever this machine keeps one. It is needed to compile, not to run.
function androidJar() {
  const explicit = process.env.RUU_ANDROID_JAR || '';
  if (explicit && existsSync(explicit)) return explicit;
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
  for (const api of ['android-35', 'android-34', 'android-36']) {
    const p = join(home, 'platforms', api, 'android.jar');
    if (home && existsSync(p)) return p;
  }
  return null;
}

test('every sensor kind maps to the platform sensor it names, and back', { timeout: 120000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the sensor harness');
  const jar = androidJar();
  if (!jar) return t.skip('no android.jar here: set RUU_ANDROID_JAR or ANDROID_HOME to run the sensor harness');

  const out = mkdtempSync(join(tmpdir(), 'ruu-sensors-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-cp', jar, '-d', out, sensors, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling Sensors.java and its harness failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-cp', `${out}${process.platform === 'win32' ? ';' : ':'}${jar}`, 'dev.ruu.app0.SensorsHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    assert.equal(run.status, 0, `the sensor harness failed (status ${run.status}):\n${log.slice(-3000)}`);

    const last = log.trim().split('\n').pop();
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // Named, because these are the ones the mandate asks about by name.
    assert.match(log, /PASS {2}accel is TYPE_ACCELEROMETER/);
    assert.match(log, /PASS {2}gyro is TYPE_GYROSCOPE/);
    assert.match(log, /PASS {2}mag is TYPE_MAGNETIC_FIELD/);
    assert.match(log, /PASS {2}light is TYPE_LIGHT/);
    assert.match(log, /PASS {2}proximity is TYPE_PROXIMITY/);
    assert.match(log, /PASS {2}mag and compass are different sensors/);
    assert.match(log, /PASS {2}an unknown kind is -1/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
