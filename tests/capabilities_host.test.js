// The eight helper classes behind the 6 December capabilities, on a JVM with no phone and no
// android.jar. Each one is a decision about a string or a byte layout (which action is an inbound
// share, what a location fix looks like, when text to speech is "unavailable", how many SMS a body
// costs, what a sealed key file holds), so every case can be put in front of it here instead of
// being discovered one at a time on a device.
//
// This is the level the rest of the android suites use for the parts that are not platform calls
// (tests/biometric.test.js, tests/perm_states.test.js, tests/bridge_jvm.test.js). What it does not
// prove: that the platform calls these decisions feed - LocationManager, VideoView, TextToSpeech,
// the contacts provider, SmsManager, BiometricPrompt with a CryptoObject, ShortcutManager - behave
// as documented on a real phone. That needs a device or the emulator workflow.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const harness = join(root, 'tests/bridge/CapabilitiesHarness.java');
const sources = ['Inbound', 'LocFix', 'VideoSource', 'Speech', 'ContactList', 'SmsText', 'BioKeyFile', 'ShortcutSpec', 'Biometrics']
  .map((n) => join(javaDir, `${n}.java`));

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the capability decisions hold on a JVM', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the capability harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-caps-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, ...sources, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the capability classes failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-cp', out, 'dev.ruu.app0.CapabilitiesHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the capability harness failed:\n${log.slice(-2500)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // The four cases that are easy to get wrong and impossible to see on a phone without a lot of
    // setup, asserted by name so a regression is a named failure and not just a smaller count.
    assert.match(log, /PASS {2}share body round-trips/);
    assert.match(log, /PASS {2}zeros are not a fix either/);
    assert.match(log, /PASS {2}no engine/);
    assert.match(log, /PASS {2}a pipe and a newline survive/);
    assert.match(log, /PASS {2}307 chars is three/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
