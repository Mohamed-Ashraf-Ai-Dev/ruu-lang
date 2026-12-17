// The caret and the selection, the half that can be proved without a phone.
//
// The design point: the wrapper writes the selection in the SAME atomic write as the text it is an
// offset into, so a caret can never be published against a text it does not belong to. The seq in
// the header is what lets a program tell whether the caret it just read still belongs to the copy of
// the text it is holding. Two runs here, one before a text replacement and one after, assert that
// the seq moves with the text and the caret is an offset into the text in that same file.
//
// What this cannot prove: that the platform's keyboard moves the caret into that file when the user
// taps. That needs a device run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const program = join(root, 'tests/lifecycle/keyboard_sel.ruu');
const activity = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');

const runWith = (dir) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', program, '--fs-open', '--cap=env'],
  { env: { ...process.env, GFX_DIR: dir }, encoding: 'utf8', timeout: 120000 });

test('the caret is read with the sequence number of the text it is an offset into', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbdsel-'));
  writeFileSync(join(d, 'kbd_text.txt'), '5 0 text 1 3\nabcd');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^seq=5$/m);
  assert.match(r.stdout, /^start=1$/m);
  assert.match(r.stdout, /^end=3$/m, 'the selection is a range, not just the caret');
  assert.match(r.stdout, /^set=true$/m, 'the request to move it was written');
  const req = readFileSync(join(d, 'kbd_req.txt'), 'utf8').trim();
  assert.match(req, /^[0-9]+ sel 2 4$/, `the request is "<id> sel <start> <end>", got: ${req}`);
});

test('after the app replaces the whole text the seq moves, so a cached copy knows the caret is not its own', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbdsel-'));
  writeFileSync(join(d, 'kbd_text.txt'), '5 0 text 1 3\nabcd');
  const before = runWith(d);
  assert.match(before.stdout, /^seq=5$/m);
  // The wrapper's next write after a replacement: new text, caret at its end, new seq.
  writeFileSync(join(d, 'kbd_text.txt'), '6 0 text 5 5\nhello');
  const after = runWith(d);
  assert.match(after.stdout, /^seq=6$/m, 'the seq is what tells the two versions apart');
  assert.match(after.stdout, /^start=5$/m, 'the caret is an offset into the text in this file, not the old one');
  assert.match(after.stdout, /^end=5$/m);
});

test('an old wrapper publishes no caret, and says so instead of answering 0,0', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbdsel-'));
  writeFileSync(join(d, 'kbd_text.txt'), '5 0 text\nabcd');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^err=android::no_sel$/m);
});

test('the wrapper publishes the selection in the same write as the text, and applies a requested one', () => {
  assert.match(activity, /kb\.getSelectionStart\(\)/, 'the caret must be published');
  assert.match(activity, /kb\.setSelection\(a, z\)/, 'a requested caret must be applied');
  const write = activity.slice(activity.indexOf('private void kbWrite'), activity.indexOf('private String kbTypeName'));
  assert.match(write, /kb\.getSelectionStart\(\)[\s\S]*kb\.getText\(\)/, 'the text and the selection are one write');
  assert.match(activity, /\n    pollSelection\(\);/, 'a caret the user moves has to be published too: the call, not just the method');
});
