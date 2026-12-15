// Asking the keyboard for a kind of field: the half that can be proved without a phone.
//
// The wrapper's hidden EditText carries the kind it applied in kbd_text.txt's third header field, so
// a program can tell a wrapper that understands "type" from one that ignores it. The three claims
// here are separate on purpose:
//   1. the request a program writes is the one the wrapper parses ("<id> type <kind>"),
//   2. a wrapper that applied it is reported as applied (true),
//   3. an old wrapper - two header fields, request ignored - is reported as NOT applied (false), so
//      a program cannot mistake prose for a password field.
// What this cannot prove: that the platform stops learning a password typed into a NO_SUGGESTIONS
// password field. That needs a device run, and the wrapper sets the flag rather than trusting
// Android's password variation to do it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const program = join(root, 'tests/lifecycle/keyboard_type.ruu');
const activity = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');

const runWith = (dir) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', program, '--fs-open', '--cap=env'],
  { env: { ...process.env, GFX_DIR: dir }, encoding: 'utf8', timeout: 120000 });

test('a wrapper that applied the kind is reported as applied, and the request is the one it parses', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbdtype-'));
  // The wrapper has already applied "number" and published the header; the program asks for it.
  writeFileSync(join(d, 'kbd_text.txt'), '4 0 number\n123');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^number=true$/m, 'the wrapper said it applied the numeric field');
  const req = readFileSync(join(d, 'kbd_req.txt'), 'utf8').trim();
  assert.match(req, /^[0-9]+ type password$/, `the last request is "<id> type <kind>", got: ${req}`);
});

test('an old wrapper is reported as NOT applied, so a program never mistakes prose for a password field', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kbdtype-'));
  // Two header fields: a wrapper from before this command existed.
  writeFileSync(join(d, 'kbd_text.txt'), '4 0\nsecret');
  const r = runWith(d);
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.match(r.stdout, /^number=false$/m, 'an old wrapper ignores the request, so the answer is false');
  assert.match(r.stdout, /^password=false$/m);
});

test('the wrapper maps each kind to a platform input type, and turns suggestions off where text is not prose', () => {
  assert.match(activity, /kb\.setInputType\(t\)/, 'the kind must reach the hidden field');
  assert.match(activity, /TYPE_TEXT_VARIATION_PASSWORD/, 'a password field must be a password field');
  assert.match(activity, /TYPE_CLASS_NUMBER/, 'a numeric field must be numeric');
  assert.match(activity, /TYPE_TEXT_FLAG_NO_SUGGESTIONS/, 'the dictionary must not learn a password or an address');
});
