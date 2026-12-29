// tools/device-tests-llm.sh against a stand-in adb (tests/fixtures/fake-adb-llm.sh). What is under
// test is the script: that a phone which generated tokens passes, and that each way the runner can
// fail is reported as its own named failure instead of as a generic "no measurement".
//
// The device run itself is the CI job. This proves the script would notice if the device misbehaved,
// which is the half that can be checked without a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stub = join(root, 'tests/fixtures/fake-adb-llm.sh');

function run(mode, pkg = 'dev.ruu.llm') {
  const d = mkdtempSync(join(tmpdir(), `ruu-llm-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), readFileSync(stub, 'utf8'));
  chmodSync(join(bin, 'adb'), 0o755);
  const state = join(d, 'state');
  mkdirSync(state);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-llm.sh')], {
    cwd: root,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_ADB_STATE: state,
      FAKE_MODE: mode,
      FAKE_ADB_PKG: pkg,
      PACKAGE: pkg,
      OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
    },
    encoding: 'utf8',
    timeout: 120000,
  });
  return { ...r, out: String(r.stdout) + String(r.stderr) };
}

test('a phone that generated tokens: every assertion passes, exit 0', () => {
  const r = run('good');
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^PASS: the fixture arrived on the device whole: 1185376 bytes in files\/model\.gguf$/m);
  assert.match(r.out, /^PASS: the weights loaded \(file\)$/m);
  assert.match(r.out, /^PASS: the loader accepted the fixture's 1185376 bytes$/m);
  assert.match(r.out, /^PASS: the model's own shape: layers 5 width 64 vocab 512$/m);
  assert.match(r.out, /^PASS: the runner generated 8 tokens in 1603 ms \(200 ms each\)$/m);
  assert.match(r.out, /^PASS: the tokens decoded to text: ' there was a little girl named'$/m);
  assert.match(r.out, /^== 6 assertions, 0 failed, 0 skipped, 0 unproven$/m);
});

test('no model: the weights never loaded, and it says so by name', () => {
  const r = run('nomodel');
  assert.notEqual(r.status, 0, 'a phone with no model must not pass');
  assert.match(r.out, /^FAIL: no model: gguf_load answered 'fs::not_found model\.gguf', so nothing was generated$/m);
});

test('model loaded but no tokens: its own failure, not "no measurement"', () => {
  const r = run('notokens');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^PASS: the weights loaded \(file\)$/m);
  assert.match(r.out, /^FAIL: the model loaded and the runner produced no tokens \(no llm_tokens line in 2s\)$/m);
  assert.doesNotMatch(r.out, /UNPROVEN/, 'a load was measured, so this is a failure and not an unproven row');
});

test('tokens and no text: generated, decoded nothing', () => {
  const r = run('notext');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^PASS: the runner generated 8 tokens/m);
  assert.match(r.out, /^FAIL: the runner produced tokens and printed no llm_text= line, so no text was generated$/m);
});

test('empty text: tokens decoded to nothing', () => {
  const r = run('emptytext');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the runner produced tokens and they decoded to an empty string$/m);
});

test('a truncated model: the size is checked before the program runs', () => {
  const r = run('shortfile');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the file on the device is 65536 bytes, not the fixture's 1185376: the model is truncated$/m);
});

test('a program that printed nothing: unproven, not green', () => {
  const r = run('silent');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^UNPROVEN the program printed none of its llm_ lines in 2s, so no token was generated$/m);
});

test('pointed at another example: it skips instead of blaming that app', () => {
  const r = run('good', 'dev.ruu.assetprobe');
  assert.equal(r.status, 0);
  assert.match(r.out, /^SKIP: dev\.ruu\.assetprobe is not dev\.ruu\.llm, so this suite has nothing to assert: it drives examples\/android-llm$/m);
});
