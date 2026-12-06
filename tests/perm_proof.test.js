import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The app that goes to the phone asks four permission questions and prints four answers. The first
// run on a real phone showed "granted" four times after the microphone was allowed instead of
// denied, and nothing on the screen said the taps had not matched the labels. The wrapper was
// right; the app was the thing that could not tell a mis-tap from a proof.
//
// These tests drive the app's own sequence (examples/perm-proof/sequence.ruu) against a fake
// wrapper that answers the way the real one does, including its early return for a permission that
// is already granted, and check two things a device run cannot check cheaply:
//
//   1. the four words arrive in the right order for the taps the screen asks for, and
//   2. a tap that does not match the label is named on the screen instead of being printed as if
//      it were the expected result.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-permproof-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The words the wrapper answers, in the order the sequence asks. A declared permission starts
// denied; allowing the camera answers granted; contacts denied twice answers denied and then
// denied_permanently, and from then on the state is denied_permanently with no dialog.
const GOOD = {
  'permstate mic': 'ok not_declared',
  'permstate camera': 'ok denied',
  'permstate contacts': ['ok denied', 'ok denied_permanently'],
  'permreq camera': 'ok granted',
  'permreq contacts': ['ok denied', 'ok denied_permanently', 'ok denied_permanently'],
};

// The microphone case that started this, moved to contacts: the person allowed the permission the
// screen said to deny. The wrapper then answers granted for every later contacts question, because
// there is no dialog left to show.
const MIS_TAP = {
  'permstate mic': 'ok not_declared',
  'permstate camera': 'ok denied',
  'permstate contacts': ['ok denied', 'ok granted'],
  'permreq camera': 'ok granted',
  'permreq contacts': ['ok granted', 'ok granted', 'ok granted'],
};

function run(replies) {
  const d = join(dir, 'p' + Math.random().toString(36).slice(2));
  mkdirSync(d, { recursive: true });
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify(replies));
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build',
    join(process.cwd(), 'tests/perm_proof/run.ruu'),
    '--backend=llvm', '--cap=env', '--fs-open',
    `--module-root=${join(process.cwd(), 'examples/perm-proof')}`,
    '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '20000'], { stdio: 'ignore' });
  try {
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n').filter((l) => l.includes('|')).map((l) => {
      const [step, expected, got, verdict] = l.split('|');
      return { step, expected, got, verdict };
    });
  } finally { p.kill(); }
}

test('the taps the screen asks for produce the four words in order', opts, () => {
  const rows = run(GOOD);
  assert.deepEqual(rows.map((r) => [r.step, r.got]), [
    ['mic_undeclared', 'not_declared'],
    ['camera_before', 'denied'],
    ['contacts_before', 'denied'],
    ['ask_camera', 'granted'],
    ['ask_contacts_1', 'denied'],
    ['ask_contacts_2', 'denied_permanently'],
    ['contacts_state', 'denied_permanently'],
    ['ask_contacts_3', 'denied_permanently'],
  ]);
  for (const r of rows) assert.equal(r.verdict, 'as expected', `${r.step} should read as expected`);
});

test('a tap that does not match the label is named, not printed as a proof', opts, () => {
  const rows = run(MIS_TAP);
  const first = rows.find((r) => r.step === 'ask_contacts_1');
  assert.equal(first.got, 'granted');
  assert.equal(first.verdict, 'EXPECTED denied, GOT granted',
    'allowing a permission the screen said to deny must be named on the screen');
  // The other three proofs are unaffected: one wrong tap does not poison the camera or the
  // undeclared permission.
  for (const step of ['mic_undeclared', 'camera_before', 'ask_camera']) {
    const r = rows.find((x) => x.step === step);
    assert.equal(r.verdict, 'as expected', `${step} must still read as expected`);
  }
});
