// The device gate decides whether a device run lets a release through, and it has four answers:
// GREEN measured and passed, INVALID the emulator refused and we make no claim, RED measured and the
// product failed, PRECONDITION our own wiring was wrong so nothing was measured. Only the first two
// may pass, and INVALID must never be reported as if it were a green.
//
// Two things are under test, and neither is a copy of the thing it tests:
//  - the mapping in .github/workflows/ci.yml, run from the exact text between its BEGIN and END
//    markers, so a change to the shipped mapping is a change to this test;
//  - the verdict writer in tools/ci-device-run.sh, driven through its real early exits, so "every
//    exit point writes a verdict" is a fact and not a comment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The gate's shell, exactly as ci.yml ships it.
function gateScript() {
  const yml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const begin = yml.indexOf('# DEVICE GATE BEGIN');
  assert.ok(begin >= 0, 'ci.yml must carry a # DEVICE GATE BEGIN marker');
  const end = yml.indexOf('# DEVICE GATE END', begin);
  assert.ok(end > begin, 'ci.yml must carry a # DEVICE GATE END marker');
  const body = yml.slice(begin, end)
    .split('\n')
    .slice(1)
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
  assert.ok(body.includes('GREEN'), 'the gate block must name the GREEN state');
  return body;
}

function runGate(verdict) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-gate-'));
  const out = join(d, 'device');
  mkdirSync(out);
  if (verdict !== null) writeFileSync(join(out, 'verdict.txt'), verdict + '\n');
  const summary = join(d, 'summary.md');
  const r = spawnSync('bash', ['-c', gateScript()], {
    env: { ...process.env, OUT: out, RUNNER_TEMP: d, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  });
  const text = existsSync(summary) ? readFileSync(summary, 'utf8') : '';
  rmSync(d, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), summary: text };
}

test('GREEN passes the gate and says it measured', () => {
  const r = runGate('GREEN 2 device script(s) ran, and every one passed');
  assert.equal(r.code, 0);
  assert.match(r.summary, /Device gate: GREEN/);
  assert.match(r.summary, /Measured, and the product passed/);
});

test('INVALID passes the gate, and says in words that it measured nothing', () => {
  const r = runGate('INVALID a not-responding dialog is on screen');
  assert.equal(r.code, 0);
  assert.match(r.summary, /Device gate: INVALID/);
  assert.match(r.summary, /makes no claim about the product/);
  assert.match(r.summary, /not a green measurement/);
});

test('RED fails the gate', () => {
  const r = runGate('RED 4 device script(s) failed');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Device gate: RED/);
  assert.match(r.summary, /Measured, and the product failed/);
});

test('PRECONDITION fails the gate and is named as our wiring, not the product', () => {
  const r = runGate('PRECONDITION DEVICE_APK and DEVICE_PKG must both be set');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Device gate: PRECONDITION/);
  assert.match(r.summary, /defect in our wiring, not a product failure/);
});

test('an unknown state fails the gate rather than passing it', () => {
  const r = runGate('OK-ish something new');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Unknown verdict state/);
});

test('no verdict at all fails the gate: the script died before it decided', () => {
  const r = runGate(null);
  assert.equal(r.code, 1);
  assert.match(r.summary, /NO VERDICT/);
  assert.match(r.summary, /died before it decided/);
});

// The other half: the script must write a verdict at every exit point, including the ones that
// happen before any device command runs. These drive the real early exits.
function runScript(env) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-run-'));
  const r = spawnSync('bash', [join(root, 'tools/ci-device-run.sh')], {
    env: { ...process.env, RUNNER_TEMP: d, ...env },
    encoding: 'utf8',
    timeout: 60000,
  });
  const inOut = env.OUT ? join(env.OUT, 'verdict.txt') : null;
  const fallback = join(d, 'device-verdict.txt');
  const verdict = inOut && existsSync(inOut) ? readFileSync(inOut, 'utf8')
    : existsSync(fallback) ? readFileSync(fallback, 'utf8') : null;
  rmSync(d, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), verdict };
}

test('a missing DEVICE_APK exits 2 as a PRECONDITION and still writes a verdict', () => {
  const r = runScript({ DEVICE_APK: '', DEVICE_PKG: '' });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION DEVICE_APK and DEVICE_PKG must both be set/);
  assert.match(r.out, /VERDICT: PRECONDITION/);
});

test('an APK path that does not exist exits 2 as a PRECONDITION and still writes a verdict', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const r = runScript({ DEVICE_APK: join(d, 'nope.apk'), DEVICE_PKG: 'dev.ruu.x', OUT: join(d, 'device') });
  rmSync(d, { recursive: true, force: true });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION the APK .* does not exist/);
});

test('an evidence directory that cannot be created exits 2 as a PRECONDITION with a verdict', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-out-'));
  const blocker = join(d, 'blocker');
  writeFileSync(blocker, 'a regular file where the evidence directory should be\n');
  const apk = join(d, 'app.apk');
  writeFileSync(apk, 'not really an apk\n');
  const r = runScript({ DEVICE_APK: apk, DEVICE_PKG: 'dev.ruu.x', OUT: join(blocker, 'device') });
  rmSync(d, { recursive: true, force: true });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION cannot create the evidence directory/);
});
