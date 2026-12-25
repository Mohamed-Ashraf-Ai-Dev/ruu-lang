// A password field's characters never reach a file, held to its wiring.
//
// The wrapper publishes the keyboard's text to kbd_text.txt in the app's files directory on every
// keystroke - that is how a Ruu program receives text at all - so before this change a password was
// written to disk character by character, and Auto Backup would have carried the file off the
// device. The fix has three parts and this file holds each one by name:
//   1. the wrapper writes the file's TEXT empty for a password field (the header still moves),
//   2. the characters are answered from memory over the direct bridge, through Bridge's "S" op,
//   3. android::keyboard_secret refuses rather than fall back to the file channel, because a wrong
//      answer here is a password on disk.
//
// What this cannot prove: that a device's kbd_text.txt really lacks the characters after typing.
// That is the probe's job - tests/android-probe/android_keyboard_password_probe.ruu asserts the FILE,
// including after a hide and a show again, and it is the only check that counts for this item.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const activity = read('compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java');
const bridge = read('compiler/backend/apk/wrapper/dev/ruu/app0/Bridge.java');
const android = read('compiler/stdruu/android.ruu');
const probe = read('tests/android-probe/android_keyboard_password_probe.ruu');

test('the wrapper writes no characters to kbd_text.txt for a password field', () => {
  const kb = activity.slice(activity.indexOf('private void kbWrite'), activity.indexOf('private String kbTypeName'));
  assert.match(kb, /"password"\.equals\(kbTypeName\) \? "" : text/, 'the body must be empty for a password field');
  assert.match(kb, /atomicWrite\("kbd_text\.txt"/, 'and the header must still be written, so the seq, done, kind and selection move');
});

test('the characters come from memory through the bridge, and only for a password field', () => {
  assert.match(bridge, /default String secretText\(\) \{ return null; \}/, 'the host answers it, defaulting to null');
  assert.match(bridge, /if \(op\.equals\("S"\)\)/, 'one op, in the same protocol androidapi already speaks');
  assert.match(bridge, /return "ok s" \+ esc\(secret\)/, 'a string answer, encoded the way every other string answer is');
  assert.match(bridge, /throw new Bad\("no_secret"/, 'no field open is an error, not an empty string that looks like an empty password');
  const impl = activity.slice(activity.indexOf('public String secretText()'));
  assert.match(impl.slice(0, 200), /"password"\.equals\(kbTypeName\)/, 'the wrapper answers only for a password field');
});

test('keyboard_secret refuses the file channel rather than writing the characters to one', () => {
  const fn = android.slice(android.indexOf('pub fn keyboard_secret'));
  assert.match(fn, /androidapi::transport\(\) != "direct"/, 'the transport must be checked');
  assert.match(fn, /android::no_bridge/, 'and the refusal named');
  assert.match(fn, /refusing rather than writing the characters to a file/, 'with the reason, in the message a programmer reads');
  assert.match(android, /keyboard_text\(\) answers "" for one/, 'and the file\'s emptiness documented where a reader looks');
});

test('the probe checks the FILE, before and after a hide, not the screen', () => {
  assert.match(probe, /file_has_secret=/, 'the file is read and searched for the typed characters');
  assert.match(probe, /after_hide_file_has_secret=/, 'and again after hiding and showing the field');
  assert.match(probe, /A screenshot proves nothing here/, 'the probe says which evidence counts');
});
