// THE WINDOW, CLOSED ON PURPOSE.
//
// tests/android_keystore_race.test.js races two real builds and catches the whole path, but it can
// only fail when the two builds happen to land inside a window that is microseconds wide - which is
// why it was found by CI on a loaded runner and not by the other 855 tests around it. A test that
// only fails when a race is lost is a coin flip: it reports the bug on the unlucky run and says
// nothing on the lucky one.
//
// So this test closes the window deliberately. The build path checks that the default keystore is
// absent, and then asks keygen for one. Another build can create that keystore in between - that is
// the whole race - so this test puts the keystore there first and then calls keygen exactly the way
// the build path does. Without join, the loser of that race refuses and the build dies with
// "already has a key for alias 'debug'"; with it, the build signs with the key that is already in
// the file, which is what the app needs to be updatable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keygen } from '../compiler/backend/apk/build_android.js';

test('a build that finds the default keystore created underneath it signs with the key already there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-ksjoin-'));
  try {
    const out = join(dir, 'debug.json');
    const first = keygen({ out, alias: 'debug', cn: 'Ruu Debug' });
    const bytes = readFileSync(out);
    // Exactly what the build path does when its existsSync said "absent" and another build won.
    const second = keygen({ out, alias: 'debug', cn: 'Ruu Debug', join: true });
    assert.equal(second.certSha256, first.certSha256, 'the build path must sign with the key already in the keystore');
    assert.deepEqual(readFileSync(out), bytes, 'joining must not rewrite the keystore, so the key the first APK was signed with is still the key in the file');
    assert.throws(
      () => keygen({ out, alias: 'debug', cn: 'Ruu Debug' }),
      /refusing to replace it/,
      'an explicit keygen still refuses an existing alias: a person asking for a key wants to know it is there',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
