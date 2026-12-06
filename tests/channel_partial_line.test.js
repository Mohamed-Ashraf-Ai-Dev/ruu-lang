// A claim that lands in the middle of a write must not cost the event.
//
// The wrapper appends one line at a time to chan_evt.txt, so a reader can catch a half-written last
// line. The cursor used to advance past that line's number, and the finished line then looked older
// than the cursor and was never delivered: the event was lost for good, silently. A device run lost a
// gesture's pointer-down this way - 57 events in the file, 56 in the program's hands - and with no
// down every later frame read a pointer count of zero.
//
// The rule these tests hold: the cursor stays on the incomplete line and is consumed when that line
// completes. Not "do not advance" and not "re-read from the start", either of which turns a lost event
// into a duplicated one - and a duplicated down reads as a double tap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(program) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-partial-'));
  const r = spawnSync(process.execPath,
    [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle', program), '--fs-open', '--cap=env'],
    { encoding: 'utf8', env: { ...process.env, GFX_DIR: d }, timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return r.stdout;
}

test('a line caught half written is delivered once, when it completes', () => {
  const out = run('chan_partial.ruu');
  assert.match(out, /^first=\[1 ptouch down 0 200 672\]$/m);
  assert.match(out, /^partial=\[\]$/m, 'a half-written line is not an event and must not be delivered');
  assert.match(out, /^complete=\[2 ptouch move 0 210 672\]$/m,
    'the finished line arrives exactly as the wrapper wrote it');
  assert.match(out, /^again=\[\]$/m, 'and not a second time');
  assert.match(out, /^empty=\[\]$/m, 'an empty file is not an event');
  assert.match(out, /^two=\[3 ptouch move 0 220 672\n4 ptouch up 0 230 672\]$/m,
    'two events written while nobody claimed arrive once each, in order');
  assert.match(out, /^after=\[\]$/m);
});

test('a read between the digits of a sequence number delivers the event once, as 57', () => {
  // The nastiest case of the same defect: the file holds "5" while the claim runs, and the line turns
  // out to be 57. If "5" sets the cursor the real event is dropped, because 57 is not greater than 5.
  const out = run('chan_partial_digits.ruu');
  assert.match(out, /^digits=\[\]$/m, 'a lone digit is not an event');
  assert.match(out, /^whole=\[57 ptouch down 0 200 672\]$/m, 'the event arrives whole, with its own number');
  assert.match(out, /^again=\[\]$/m, 'and exactly once');
});

test('a half-written line at the very first read does not hide the finished line', () => {
  const out = run('chan_partial_first.ruu');
  assert.match(out, /^partial=\[\]$/m);
  assert.match(out, /^complete=\[1 ptouch down 0 200 672\]$/m,
    'the first read takes its cursor from the file, and a partial tail must not raise it');
  assert.match(out, /^again=\[\]$/m);
});
