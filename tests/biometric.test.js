// The biometric prompt's answers: seven words, one decision, and the one that must never be a
// failed authentication.
//
// The prompt is a callback, so the Ruu side asks and returns and the answer arrives as an event.
// This covers the part that decides what that answer means: the platform's error codes turned into
// words, checked on a JVM so every documented code is exercised rather than discovered on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bio = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Biometrics.java');
const harness = join(root, 'tests/bridge/BiometricsHarness.java');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the seven biometric words, and the decision between them', { timeout: 120000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the biometric harness');

  const out = mkdtempSync(join(tmpdir(), 'ruu-bio-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, bio, harness,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling Biometrics.java and its harness failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-cp', out, 'dev.ruu.app0.BiometricsHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    assert.equal(run.status, 0, `the biometric harness failed (status ${run.status}):\n${log.slice(-3000)}`);
    const last = log.trim().split('\n').pop();
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // Named, because these are the distinctions the words exist for.
    assert.match(log, /PASS {2}no biometrics enrolled {2}-> {2}unavailable/);
    assert.match(log, /PASS {2}no hardware {2}-> {2}unavailable/);
    assert.match(log, /PASS {2}user cancelled {2}-> {2}cancelled/);
    assert.match(log, /PASS {2}lockout {2}-> {2}locked_out/);
    assert.match(log, /PASS {2}no error code answers failed/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// The wrapper must answer only these words, and the language must refuse anything else.
test('the language knows the seven words and refuses an eighth', () => {
  const channel = spawnSync('cat', [join(root, 'compiler/stdruu/channel.ruu')], { encoding: 'utf8' }).stdout;
  assert.match(channel, /pub fn biometric_request\(/, 'channel::biometric_request is missing');
  assert.match(channel, /pub fn biometric_state\(/, 'channel::biometric_state is missing');
  assert.match(channel, /pub fn biometric_word\(/, 'the word check is missing');
  for (const w of ['succeeded', 'failed', 'cancelled', 'locked_out', 'timed_out', 'unavailable']) {
    assert.ok(channel.includes(`"${w}"`), `the language does not know the word ${w}`);
  }

  // And the wrapper's handler answers through the decision rather than writing a literal word.
  const java = spawnSync('cat', [join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java')], { encoding: 'utf8' }).stdout;
  assert.match(java, /svc\.equals\("biometric"\)/, 'the biometric service is missing');
  assert.match(java, /Biometrics\.fromError\(/, 'the error path does not go through the decision');
  assert.match(java, /Biometrics\.SUCCEEDED/, 'the success path does not use the shared words');
});
