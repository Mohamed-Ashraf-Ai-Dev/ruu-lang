// The signing step refuses by name when the delivery keystore is missing.
//
// The step used to be `if [ -n "${{ secrets.RUU_KEYSTORE_JSON }}" ]; then ...; fi` with no else, so a
// run without the secret fell through to the cached debug key and, when that cache missed too, to a
// key generated for that run. The APK it produced could not install over the copy on the phone, and
// nothing said so - the only thing that ever caught it was a cert assertion three steps later. A
// build that quietly invents a signing identity is the worst shape of that defect, because it
// succeeds.
//
// This drives the step's own block, between the SIGNING STEP markers in the workflow, so the refusal
// proved here is the refusal that ships - the same pattern tests/device_gate.test.js uses for the
// device gate. Both directions are pinned: no secret must fail by name, and a secret must still write
// the keystore at mode 600.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, statSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = join(root, '.github', 'workflows', 'android-emulator.yml');
const workflow = readFileSync(workflowPath, 'utf8');

const BEGIN = '# SIGNING STEP BEGIN';
const END = '# SIGNING STEP END';
const beginAt = workflow.indexOf(BEGIN);
const endAt = workflow.indexOf(END);
assert.ok(beginAt !== -1 && endAt > beginAt, 'the signing step must carry its SIGNING STEP markers, or this test is proving nothing');

// The block is indented inside the YAML; strip the common indent so it is a script bash can run.
const block = workflow.slice(beginAt + BEGIN.length, endAt);
const script = block.split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n');

function run(env, home) {
  const e = { ...process.env, HOME: home };
  delete e.RUU_KEYSTORE_JSON;
  if (env.RUU_KEYSTORE_JSON !== undefined) e.RUU_KEYSTORE_JSON = env.RUU_KEYSTORE_JSON;
  return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: e });
}

function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'ruu-signing-'));
  try { return fn(home); } finally { rmSync(home, { recursive: true, force: true }); }
}

test('a run with neither a secret nor a cached key refuses by name instead of inventing a key', () => {
  withHome((home) => {
    const r = run({}, home);
    assert.equal(r.status, 1, `the step has to fail rather than fall through: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /no signing keystore is available for this run/);
    assert.match(r.stdout, /secrets\.RUU_KEYSTORE_JSON is not set and the ruu-debug-keystore-v1 cache did not restore/);
    assert.match(r.stdout, /could not install over the copy on the phone/);
    assert.equal(existsSync(join(home, '.ruu', 'keystore', 'debug.json')), false, 'nothing may be written when it refuses');
  });
});

// THE MIDDLE CASE, AND IT IS THE ONE A REAL RUN FOUND. The first version of this guard tested only
// the secret, so it refused a dispatch whose cached keystore had just been restored (run 50770848515)
// and would have redded the nightly battery over a key that was not missing. The cached key is a
// stable identity - the same one every run of this repository signs with - so the step uses it and
// says which key it used.
test('a run with a cached key and no secret signs with the cached key and says so', () => {
  withHome((home) => {
    const cached = join(home, '.ruu', 'keystore', 'debug.json');
    mkdirSync(join(home, '.ruu', 'keystore'), { recursive: true });
    writeFileSync(cached, '{"key":"from-the-cache"}');
    const r = run({}, home);
    assert.equal(r.status, 0, `the cached key is a stable identity and must not be refused: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /signing with the cached debug key/);
    assert.equal(readFileSync(cached, 'utf8'), '{"key":"from-the-cache"}', 'the cached key is left as it is');
  });
});

test('a run with the keystore writes it, mode 600, and says which key it is signing with', () => {
  withHome((home) => {
    const payload = '{"key":"dummy-for-the-test"}';
    const r = run({ RUU_KEYSTORE_JSON: payload }, home);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /signing with the persistent device key/);
    const file = join(home, '.ruu', 'keystore', 'debug.json');
    assert.equal(readFileSync(file, 'utf8'), payload, 'the keystore is written byte for byte');
    assert.equal(statSync(file).mode & 0o777, 0o600, 'the keystore is not readable by anyone else');
  });
});

test('the secret reaches the step through env, not interpolated into the script text', () => {
  // A secret written into the script text is part of a shell command line and lands in the log if
  // anything echoes it; env keeps it out of the text. This also is what makes the block runnable by
  // the two tests above.
  assert.match(workflow, /RUU_KEYSTORE_JSON: \$\{\{ secrets\.RUU_KEYSTORE_JSON \}\}/, 'the step must pass the secret through env');
  assert.doesNotMatch(script, /\$\{\{ secrets\./, 'the block itself must not carry the secret expression');
});
