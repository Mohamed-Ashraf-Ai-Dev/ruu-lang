// <uses-permission> as it ships: the names, and the shape PackageParser actually reads.
//
// A permission name that is not a platform constant is granted nothing, and a <uses-permission> whose
// android:name is not the attribute PackageParser looks for is not read at all. Both failures are
// silent: the feature it belongs to just stops working, on a device, with no error anywhere. So the
// names are checked against the constants in platform-35's android.jar (tests/fixtures/
// android-permissions-35.txt) and the element is checked for the resource id 0x01010003.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { CHANNEL_NEEDS, wrapperNeeds } from '../compiler/backend/apk/build_android.js';
import { walk, readPool } from './helpers/axml-read.mjs';
import { cases, reportCases } from './helpers/cases.js';

const here = dirname(fileURLToPath(import.meta.url));
const PLATFORM = new Set(
  readFileSync(join(here, 'fixtures/android-permissions-35.txt'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#')),
);

const SPEC = {
  pkg: 'dev.ruu.demo', versionCode: 1, versionName: '1.0', label: 'Demo',
  permissions: [], activity: 'dev.ruu.app0.MainActivity',
};

// name -> resource id, from the AXML resource map chunk (0x0180): the table PackageParser reads an
// attribute through, instead of matching on the attribute's name.
function resIds(buf) {
  let off = 8, pool = null;
  const out = {};
  while (off + 8 <= buf.length) {
    const type = buf.readUInt16LE(off), hsize = buf.readUInt16LE(off + 2), size = buf.readUInt32LE(off + 4);
    if (size <= 0) break;
    if (type === 0x0001) pool = readPool(buf, off, hsize);
    if (type === 0x0180 && pool) {
      const n = (size - 8) / 4;
      for (let i = 0; i < n; i++) out[pool[i]] = buf.readUInt32LE(off + 8 + i * 4);
    }
    off += size;
  }
  return out;
}

const tablePermissions = () => {
  const all = new Set();
  for (const [fn, need] of Object.entries(CHANNEL_NEEDS)) {
    for (const p of need.permissions ?? []) all.add(p);
  }
  return [...all].sort();
};

test('the permission names the wrapper needs are platform constants', () => {
  // The fixture was extracted from platform-35's android.jar, not typed in: 316 names. A name that
  // is not in it is a permission the platform never grants, so the feature behind it is broken in a
  // way nothing reports.
  assert.ok(PLATFORM.size > 300, `fixture should carry the platform list, got ${PLATFORM.size}`);
  const unknown = tablePermissions().filter((p) => !PLATFORM.has(p));
  assert.deepEqual(unknown, [], `not platform permissions: ${unknown.join(', ')}`);
  // Every one of them is in the android namespace; a bare name like "CAMERA" is granted nothing.
  for (const p of cases('android_manifest_permissions', tablePermissions())) assert.match(p, /^android\.permission\.[A-Z0-9_]+$/);
  // The table is where a typo would hide, so name the ones this build actually relies on.
  for (const p of ['android.permission.POST_NOTIFICATIONS', 'android.permission.CAMERA']) {
    assert.ok(PLATFORM.has(p), `${p} is a platform constant`);
  }
});

test('<uses-permission> carries android:name as the resource id PackageParser reads', () => {
  const perms = tablePermissions();
  const buf = writeManifest({ ...SPEC, permissions: perms });
  const els = walk(buf);
  const ups = els.filter((e) => e.name === 'uses-permission');
  assert.equal(ups.length, perms.length, 'one element per permission');

  // 0x01010003 is android.R.attr.name. With any other id the element is skipped in silence.
  assert.equal(resIds(buf).name, 0x01010003, 'android:name in the resource map');

  const T_STRING = 0x03;
  const seen = ups.map((e) => e.attrs.name?.raw);
  assert.deepEqual([...seen].sort(), [...perms].sort(), 'every permission, spelled exactly once');
  for (const e of ups) {
    assert.ok(e.attrs.name, 'the element has a name attribute');
    assert.equal(e.attrs.name.type, T_STRING, `${e.attrs.name.raw} is a string, not a reference`);
    // The typed value and the raw value are both the permission string.
    assert.equal(e.attrs.name.raw, e.attrs.name.raw.trim());
    assert.ok(e.attrs.name.raw.startsWith('android.permission.'), 'android namespace');
  }

  // <uses-permission> must be a direct child of <manifest>, before <application>: the platform reads
  // them while it parses the manifest, and anything after <application> is not a manifest child.
  const names = els.map((e) => e.name);
  const appAt = names.indexOf('application');
  for (let i = 0; i < names.length; i++) {
    if (names[i] === 'uses-permission') assert.ok(appAt === -1 || i < appAt, 'before <application>');
  }
});

test('a channel that needs the same permission twice declares it once', () => {
  // notify and alarm_set both want POST_NOTIFICATIONS. Two <uses-permission> elements for one name is
  // harmless at runtime but it makes the manifest say the app asked twice, and it hides the case where
  // two different strings were meant.
  const need = wrapperNeeds(new Set(['notify', 'alarm_set']));
  const posts = need.permissions.filter((p) => p === 'android.permission.POST_NOTIFICATIONS');
  assert.equal(posts.length, 1, 'deduplicated');
  assert.deepEqual(need.permissions, [...need.permissions].sort(), 'stable order');
  const buf = writeManifest({ ...SPEC, permissions: need.permissions });
  const ups = walk(buf).filter((e) => e.name === 'uses-permission');
  assert.equal(ups.length, need.permissions.length);
  assert.equal(new Set(ups.map((e) => e.attrs.name.raw)).size, ups.length, 'no duplicates in the bytes');
});

test('the permission a program does not use is not declared', () => {
  // The scan decides; an app that never calls channel::camera_open must not ask for the camera.
  const need = wrapperNeeds(new Set(['toast', 'battery', 'open']));
  assert.deepEqual(need.permissions, []);
  const buf = writeManifest({ ...SPEC, permissions: need.permissions });
  assert.equal(walk(buf).filter((e) => e.name === 'uses-permission').length, 0);
});
test.after(() => reportCases('android_manifest_permissions'));
