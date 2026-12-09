// The manifest side of the call watch: a program that calls channel::call_watch has to ship both
// permissions, and only such a program ships them.
//
// Two permissions for one feature, and they answer different questions. READ_PHONE_STATE is what
// makes PhoneStateListener fire at all (listen() throws SecurityException without it for an app
// targeting API 31+). READ_CALL_LOG is what puts the calling number in the callback: the platform's
// documentation for onCallStateChanged says an app without it "will be passed an empty string". A
// build that declared only the first would look finished and never answer the question the app
// exists to ask, so this test pins the pair, the platform-35 names, the scan that finds the call,
// and the required="false" feature that keeps the app in the Play listing on a device with no SIM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANNEL_NEEDS, channelUses, wrapperNeeds } from '../compiler/backend/apk/build_android.js';
import { usesFeatures } from '../compiler/backend/apk/manifest-attrs.js';

const here = dirname(fileURLToPath(import.meta.url));
const PLATFORM = new Set(
  readFileSync(join(here, 'fixtures/android-permissions-35.txt'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#')),
);

test('the call watch needs both permissions, and both are platform constants', () => {
  const need = CHANNEL_NEEDS.call_watch;
  assert.ok(need, 'CHANNEL_NEEDS must have a row for call_watch, or the build adds nothing');
  assert.deepEqual([...need.permissions].sort(), [
    'android.permission.READ_CALL_LOG',
    'android.permission.READ_PHONE_STATE',
  ]);
  for (const p of need.permissions) {
    assert.ok(PLATFORM.has(p), `${p} is not in the platform-35 list, so it would be granted nothing`);
  }
  // A component or a query would be wrong here: a call-state watch needs neither.
  assert.equal(need.services, undefined, 'a call-state watch binds no service');
  assert.equal(need.receivers, undefined, 'a call-state watch registers no receiver');
});

test('a program that calls it gets both permissions; one that does not gets neither', () => {
  const got = wrapperNeeds(new Set(['call_watch']));
  assert.deepEqual(got.permissions, [
    'android.permission.READ_CALL_LOG',
    'android.permission.READ_PHONE_STATE',
  ]);
  // The feature rows: a tablet with no radio still runs the rest of the app, and saying so keeps
  // the listing from being filtered to devices with a SIM.
  assert.deepEqual(usesFeatures(got.permissions), ['android.hardware.telephony']);

  assert.deepEqual(wrapperNeeds(new Set(['ping'])).permissions, []);
  assert.deepEqual(usesFeatures(wrapperNeeds(new Set(['ping'])).permissions), []);
});

test('the source scan recognises channel::call_watch in a program', () => {
  // The row is keyed by the Ruu function name, and the build only adds it when the program's own
  // sources name that function (the scan skips compiler/stdruu, so the library defining it declares
  // nothing). A rename on either side would otherwise ship an APK with no permissions at all.
  const d = mkdtempSync(join(tmpdir(), 'ruu-callscan-'));
  try {
    const f = join(d, 'app.ruu');
    writeFileSync(f, `import channel;

fn main() {
  match channel::call_watch(7) { Ok(t) => { print(t); } Err(e) => { print(e.code); } }
}
`);
    const used = channelUses(new Map([['app', { file: f }]]));
    assert.ok(used.has('call_watch'), 'channel::call_watch must be found by channelUses');

    // A program that only mentions it in a comment must not get the permissions: the scan blanks
    // comments before it looks, which is the difference between an app that watches calls and one
    // that mentions watching them.
    const g = join(d, 'comment.ruu');
    writeFileSync(g, `import channel;

// channel::call_watch(7) is the thing this program does not call
fn main() { print("hello"); }
`);
    const quiet = channelUses(new Map([['app', { file: g }]]));
    assert.ok(!quiet.has('call_watch'), 'a mention inside a comment must not declare a permission');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
