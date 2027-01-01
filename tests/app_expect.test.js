// THE CHECKER IS RUN AGAINST THE CAPTURE THAT FOOLED THE STAGE, NOT AGAINST A CAPTURE WRITTEN TO
// PLEASE IT.
//
// tests/fixtures/keyboardprobe-50796155725.capture.txt is the real `adb logcat -d` capture from
// android-emulator run 50796155725 (21 Dec, head 076d90d5, job 156758446315, artifact 17441428037),
// the run whose app stage reported SUCCESS while the keyboard probe had printed five of its lines
// and none of its answers. That capture is the fixture because a matcher tried only against a
// capture written by the same hand as the matcher is a matcher nobody has tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const checker = join(root, 'tools/app_expect.mjs');
const capture = join(root, 'tests/fixtures/keyboardprobe-50796155725.capture.txt');
const expect = join(root, 'tests/fixtures/keyboardprobe-expect.txt');

const run = (...args) => spawnSync('node', [checker, ...args], { encoding: 'utf8' });

test('the real capture that reported success is a red, and it names what is missing', () => {
  const r = run(capture, '7496', expect);
  assert.equal(r.status, 1, 'the capture from run 50796155725 was judged a pass');
  assert.match(r.stdout, /probe keys: 2 of 12/, r.stdout);
  for (const want of ['secret=[', 'text_in_file=[', 'file_has_secret=', 'after_hide_file_has_secret=',
    'sel_first=', 'waited_sel_ms=', 'sel_before=', 'sel_after=', 'after=[', 'secret_err=']) {
    assert.match(r.stderr, new RegExp(`missing: ${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      `the checker did not name ${want} as missing`);
  }
  assert.match(r.stderr, /never printed "program stopped: code 0"/,
    'the checker did not say the program never finished');
});

test('a capture where the program did answer and finish is a pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'appexpect-'));
  try {
    const lines = readFileSync(expect, 'utf8').split('\n')
      .map((l) => l.trim()).filter((l) => l.length && !l.startsWith('#'));
    const body = lines.map((l, i) => `12-21 13:27:4${i % 10}.000  7496  7524 I ruu     : ${l}answer`)
      .concat(['12-21 13:27:59.000  7496  7524 I ruu     : program stopped: code 0'])
      .join('\n');
    const p = join(dir, 'cap.log');
    writeFileSync(p, body + '\n');
    const r = run(p, '7496', expect);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /probe keys: 12 of 12/, r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a line printed by another pid is not this app\'s evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'appexpect-'));
  try {
    // The real capture, with the two lines that DO exist moved to another pid: the count must drop
    // to zero, because the stage runs several apps and a capture holds all of them.
    const text = readFileSync(capture, 'utf8')
      .replace(/^(12-21 \S+ +)7496( +7524 )/gm, '$1 9999 $2');
    const p = join(dir, 'cap.log');
    writeFileSync(p, text);
    const r = run(p, '7496', expect);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /probe keys: 0 of 12/, r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an unreadable capture is a red that says so, not a pass over nothing', () => {
  const r = run(join(root, 'tests/fixtures/does-not-exist.log'), '7496', expect);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no capture at /);
});

test('the stage calls the checker, and the expectation is derived from the entry path', () => {
  const emu = readFileSync(join(root, 'tools/emu.sh'), 'utf8');
  assert.match(emu, /local expect_file="\$\{RUU_APP_EXPECT:-\}"/,
    'tools/emu.sh no longer reads RUU_APP_EXPECT, so the app stage is back to judging on its frame alone');
  // The verdict line, not just any call: the checker has to GATE the stage, so its exit status has to
  // be what the stage branches on. A call whose result is discarded is a call that proves nothing.
  assert.match(emu, /if ! node tools\/app_expect\.mjs "\$cap" "\$pid" "\$expect_file" 2>&1 \| tee -a "\$SHOTS\/taps\.txt"; then/,
    'the app stage does not branch on the checker\'s exit status, so a missing answer would not fail the stage');

  const wf = readFileSync(join(root, '.github/workflows/android-emulator.yml'), 'utf8');
  assert.match(wf, /expect_file="\$\(dirname "\$APP_ENTRY"\)\/expect\.txt"/,
    'the workflow does not derive the expectation from the entry path');
  assert.match(wf, /echo "RUU_APP_EXPECT=\$expect_file" >> "\$GITHUB_ENV"/,
    'the workflow does not export RUU_APP_EXPECT to the stage');
  // An input would be something a dispatch can forget, which is how run 50784933474 measured a font
  // probe while claiming to measure a keyboard.
  const inputs = wf.split(/^on:/m)[1]?.split(/^[a-z]/m)[0] ?? '';
  assert.doesNotMatch(inputs, /RUU_APP_EXPECT/, 'the expectation became a dispatch input');
});
