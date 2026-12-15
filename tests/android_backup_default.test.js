// The one manifest default a Ruu app cannot inherit from the platform.
//
// android:allowBackup defaults to true, and Auto Backup takes the app's files directory off the
// device. The wrapper publishes the keyboard's text to kbd_text.txt in that directory on every
// keystroke - that is how a Ruu program receives text at all - so the platform default would carry
// what the user typed to a backup. A project that wants its state to follow the user to a new phone
// sets allowBackup: true and gets it; every other project gets false without asking.
//
// This is asserted on the spec the build actually passes to the two manifest writers, and on the
// manifests those writers produce from it, so the default cannot drift at either end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { androidBuildArgs } from '../compiler/backend/apk/build_android.js';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { walk } from './helpers/axml-read.mjs';

const BASE = { appFile: 'app.ruu', pkg: 'dev.ruu.backup', type: 'debug-apk' };

const valueOf = (buf, attr) => {
  const app = walk(buf).find((e) => e.name === 'application');
  const v = app?.attrs?.[attr];
  if (!v) return undefined;
  if (v.raw !== null && v.raw !== undefined) return v.raw;
  if (v.type === 0x12) return v.data ? 'true' : 'false';
  return String(v.data);
};

test('a project that says nothing about backup gets false, not the platform default', () => {
  const spec = androidBuildArgs({ ...BASE });
  assert.equal(spec.allowBackup, false, 'the spec must carry false, not undefined');
  assert.equal(valueOf(writeManifest({ ...spec, activity: 'dev.ruu.app0.MainActivity', permissions: [], versionCode: 1, versionName: '1', label: 'x' }), 'allowBackup'), 'false',
    'and the manifest the build writes must say so');
});

test('a project that asks for backup gets true, so the default is a default and not a ban', () => {
  const spec = androidBuildArgs({ ...BASE, allowBackup: true });
  assert.equal(spec.allowBackup, true);
  assert.equal(valueOf(writeManifest({ ...spec, activity: 'dev.ruu.app0.MainActivity', permissions: [], versionCode: 1, versionName: '1', label: 'x' }), 'allowBackup'), 'true');
});
