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
  writeFileSync(join(d, 'chan_evt.txt'), initial);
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

// A previous session's log, and then the marker the wrapper writes at the next activity start. The
// marker is what makes those four lines a previous session instead of this one's first events: the
// reader delivers from the last marker it finds, and there is nothing after this one yet.
const STALE = [
  '0 session-start 1000 11',
  '38 touch down 10 10',
  '39 touch up 11 11',
  '40 share text/plain hello',
  '41 pick image/png',
  '0 session-start 2000 12',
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
