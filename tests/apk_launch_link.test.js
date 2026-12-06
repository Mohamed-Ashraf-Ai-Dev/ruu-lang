// A cold start wrote files/link.txt in onCreate, before init() had set the files directory. With a
// null parent, new File(dir, name) is a path relative to the process's working directory, the write
// failed, and atomicWrite swallowed it - so a program launched by a deep link never saw the link,
// and back.txt did not appear at launch either. A warm start worked because onNewIntent runs after
// init(). These tests pin the ordering and the loud failure, because the failure was silent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const activity = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
const dexPath = join(root, 'compiler/backend/apk/wrapper/classes.dex');

test('the launch link and back.txt are written after the files directory exists', () => {
  const dirSet = activity.indexOf('dir = getFilesDir();');
  assert.ok(dirSet > 0, 'init() must set dir from getFilesDir()');
  for (const name of ['atomicWrite("back.txt", "0")', 'atomicWrite("link.txt", "1 " + launch)']) {
    const at = activity.indexOf(name);
    assert.ok(at > 0, `the launch writes must exist: ${name}`);
    assert.ok(at > dirSet, `${name} must come after dir = getFilesDir(), or the write goes to a relative path and is dropped`);
  }
});

test('a write with no files directory says so instead of vanishing', () => {
  const at = activity.indexOf('private void atomicWrite(String name, String s) {');
  assert.ok(at > 0, 'atomicWrite must exist');
  const body = activity.slice(at, at + 1400);
  assert.match(body, /if \(dir == null\) \{[\s\S]*appendLog\("atomicWrite " \+ name \+ ": no files directory yet/,
    'atomicWrite must name a write it cannot place, not swallow it');
  assert.doesNotMatch(body, /catch \(Throwable ignored\) \{ \}/,
    'a failed write must be logged, not ignored');
});

test('the shipped dex carries the loud failure, so the guard is in the binary and not only the source', () => {
  const strings = new Set();
  let cur = '';
  for (const b of readFileSync(dexPath)) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else { if (cur.length >= 4) strings.add(cur); cur = ''; }
  }
  // A dex string can run into the printable bytes next to it, so this looks for the message inside a
  // run rather than for an exact match.
  assert.ok([...strings].some((s) => s.includes(': no files directory yet (dir is null) - the write was dropped')),
    'the dex must contain the dropped-write message: rebuild with tools/build-wrapper.sh');
});
