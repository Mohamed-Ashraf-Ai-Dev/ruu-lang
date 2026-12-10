import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The device bug this pins: on Android the app ran and drew but ignored every touch after the first
// activity start of a session. The wrapper numbers its events from zero again on each start (evtSeq
// is an activity field), while chan_evt.txt lives in the app's files directory and survives, so a new
// run replayed the previous session's whole log; channel::poll's module-level last_seq then sat at the
// old maximum and every new event (1, 2, 3, ...) failed "newer than the last one I saw" for the rest
// of the process. The program looked frozen: it kept drawing and no input ever arrived again.
//
// Both directions are asserted, because a fix that simply threw the file away on the first poll would
// also throw away a share or pick event that landed before the program's first poll.

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'tests/channel_evt/replay.ruu');
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const flags = ['--fs-open', '--cap=env'];

function run(backend, initial, mode) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-evt-'));
  if (initial !== null) writeFileSync(join(d, 'chan_evt.txt'), initial);
  const env = { ...process.env, GFX_DIR: d, MODE: mode };
  let r;
  if (backend === 'interpreted') {
    r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', src, ...flags], { encoding: 'utf8', cwd: d, env, timeout: 120000 });
  } else {
    const out = join(d, 'p');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '-o', out, `--backend=${backend}`, ...flags], { encoding: 'utf8', cwd: d, timeout: 180000 });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: d, env, timeout: 60000 });
  }
  assert.equal(r.status, 0, String(r.stderr));
  rmSync(d, { recursive: true, force: true });
  return r.stdout.trim();
}

const STALE = [
  '38 touch down 10 10',
  '39 touch up 11 11',
  '40 share text/plain hello',
  '41 pick image/png',
  '',
].join('\n');

// A stale log, then this session's events numbered from 1 again: nothing from the previous session
// is delivered, and every new event is.
const STALE_EXPECTED = [
  'first=[]',
  'second=[1 touch down 5 5\n2 touch up 6 6]',
  'third=[]',
  'fourth=[3 gps 1 2]',
].join('\n');

test('a stale event log from the previous session is not replayed, and the new events still arrive', () => {
  assert.equal(run('llvm', STALE, 'stale'), STALE_EXPECTED);
});

test('an event that landed before the first poll is delivered, not discarded', () => {
  // The previous session's log, then a share event the new session wrote before the program's first
  // poll. The sequence restart marks where this session begins, so that event survives.
  const t = run('llvm', STALE + '1 share text/plain hello\n', 'fresh');
  assert.equal(t, 'first=[1 share text/plain hello]\nsecond=[]');
});

test('the interpreter agrees with llvm on both cases', () => {
  assert.equal(run('interpreted', STALE, 'stale'), STALE_EXPECTED);
  assert.equal(run('interpreted', STALE + '1 share text/plain hello\n', 'fresh'),
    'first=[1 share text/plain hello]\nsecond=[]');
});

// The device bug this pins: run 47703100706 wrote the swipe's own first events into a chan_evt.txt
// that did not exist when the program started polling, and the first poll that found the file took
// its highest sequence number as the baseline, so the finger-down pair at 1 and 2 was thrown away and
// the program saw fifteen moves and an up with no finger: "7 frames, all count=0".
const BORN_EXPECTED = [
  'first=[]',
  'second=[1 ptouch down 0 200 672\n2 touch down 200 672\n3 ptouch move 0 218 672]',
  'third=[4 touch move 218 672]',
].join('\n');

test('a log that did not exist at the first poll is this session\'s, and its first events arrive', () => {
  assert.equal(run('llvm', null, 'born'), BORN_EXPECTED);
});

// The second arm his device takes: open the app, leave it, open it again in one session. The activity
// start empties the log and this session's tap goes into it, and the new file can be exactly as long as
// the old one - four lines, a tap in the same place - so a size check alone would skip it and the tap
// would never arrive.
const SAME_LENGTH_BEFORE = [
  '1 ptouch down 0 540 234',
  '2 touch down 540 234',
  '3 ptouch up 0 540 234',
  '4 touch up 540 234 0 0',
  '',
].join('\n');
const SAME_LENGTH_EXPECTED = [
  'first=[]',
  'second=[1 ptouch down 0 540 300\n2 touch down 540 300\n3 ptouch up 0 540 300\n4 touch up 540 300 0 0]',
].join('\n');

test('a log rewritten to the same length is read again, not skipped', () => {
  assert.equal(run('interpreted', SAME_LENGTH_BEFORE, 'rewrite'), SAME_LENGTH_EXPECTED);
});

test('a log the first poll found empty is this session\'s, and its events arrive', () => {
  assert.equal(run('interpreted', '', 'empty'),
    'first=[]\nsecond=[1 ptouch down 0 540 234\n2 touch down 540 234]');
});

test('the interpreter delivers the first events of a log it watched being created', () => {
  assert.equal(run('interpreted', null, 'born'), BORN_EXPECTED);
});
