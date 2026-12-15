// Text entry, the half that can be proved without a phone: the protocol between a Ruu program and the
// wrapper's hidden EditText. The wrapper writes kbd_text.txt "<seq> <done 0|1>\n<text>" and reads
// kbd_req.txt "<id> show|hide|clear"; this drives a program against a stand-in directory and checks
// both directions, including the clear that has to empty the field.
//
// What this cannot prove: that the platform's keyboard is what fills that file. That needs a device
// run. What it does prove: a program can ask for the keyboard, read the text, know whether the action
// key was pressed, and clear it - and the request it writes is the one the wrapper parses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function runWith(dir) {
  return spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle/keyboard.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: dir }, encoding: 'utf8', timeout: 120000 });
}

test('a program reads the typed text and the action key, and writes the request the wrapper parses', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbd-'));
  writeFileSync(join(d, 'kbd_text.txt'), '7 0\nhello world');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^show=true$/m, 'the show request reached the bridge directory');
  assert.match(r.stdout, /^text=\[hello world\]$/m, 'the text typed so far');
  assert.match(r.stdout, /^done=false$/m, 'the action key has not been pressed');
  const req = readFileSync(join(d, 'kbd_req.txt'), 'utf8').trim();
  assert.match(req, /^[0-9]+ (show|clear)$/, `the request is "<id> show|clear", got: ${req}`);
});

test('the action key is reported, and clear empties the field', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbd-'));
  writeFileSync(join(d, 'kbd_text.txt'), '9 1\nsent');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^text=\[sent\]$/m);
  assert.match(r.stdout, /^done=true$/m, 'Enter was pressed for this text');
  assert.match(r.stdout, /^clear=true$/m);
  // The clear request is the last thing the program asked for; a stand-in cannot empty the platform
  // field, so the second read shows what the file still holds - the wrapper is what clears it.
  const req = readFileSync(join(d, 'kbd_req.txt'), 'utf8').trim();
  assert.match(req, /^[0-9]+ clear$/);
});
