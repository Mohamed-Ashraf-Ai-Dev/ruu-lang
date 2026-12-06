// The APK and the AAB describe the same app.
//
// Two writers build the manifest: axml.js for the APK (binary XML) and proto.js for the AAB (aapt2's
// protobuf). Both are fed the same build spec, and nothing used to compare the results, so a change
// to one writer could ship a store build that declares a different app than the debug build that was
// tested. This compares what each actually emitted: the permission set with its android:maxSdkVersion
// ceilings, and the elements that decide whether a feature exists at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { CHANNEL_NEEDS, wrapperNeeds } from '../compiler/backend/apk/build_android.js';
import { normalizePermissions, withStorageSplit, MAX_SDK, READ_MEDIA } from '../compiler/backend/apk/permissions.js';
import { walk, resMap } from './helpers/axml-read.mjs';
import { readAabManifest, flatten, aabPermissions } from './helpers/aab-manifest.mjs';

const SPEC = {
  pkg: 'dev.ruu.parity', versionCode: 3, versionName: '3.0', label: 'Parity',
  activity: 'dev.ruu.app0.MainActivity',
  permissions: [
    'android.permission.CAMERA',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  ],
  queries: ['com.android.settings'],
  links: [{ scheme: 'ruudemo', host: 'open' }],
};

// The APK side, in the same shape aabPermissions() returns.
function apkPermissions(buf) {
  const out = [];
  for (const el of walk(buf)) {
    if (el.name !== 'uses-permission') continue;
    const name = el.attrs.name && el.attrs.name.raw;
    const max = el.attrs.maxSdkVersion;
    out.push(max ? { name, maxSdkVersion: max.data } : { name });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

test('the APK and the AAB declare the same permissions, ceilings included', () => {
  const apk = apkPermissions(writeManifest(SPEC));
  const aab = aabPermissions(readAabManifest(writeManifestPb(SPEC)));
  assert.deepEqual(aab, apk);
  // And the ceilings are the ones the platform needs, not zeroes that happen to match.
  const read = apk.find((p) => p.name === 'android.permission.READ_EXTERNAL_STORAGE');
  assert.equal(read.maxSdkVersion, 32);
  const write = apk.find((p) => p.name === 'android.permission.WRITE_EXTERNAL_STORAGE');
  assert.equal(write.maxSdkVersion, 28);
  // A permission with no ceiling carries no attribute at all, in either writer.
  assert.equal(apk.find((p) => p.name === 'android.permission.CAMERA').maxSdkVersion, undefined);
});

// Element name plus its attribute names, in document order. Values are compared where both formats
// encode the same thing (permissions above); this catches the other half, an attribute one writer
// emits and the other does not - the shape of the drift that lost extractNativeLibs from the AAB.
// Each attribute as name=id, because the id is what the platform matches an attribute by: two writers
// that agree on names and disagree on ids ship a bundle that behaves differently from the APK.
function shapeApk(buf) {
  const ids = resMap(buf);
  return walk(buf).map((e) => `${e.name}(${Object.entries(e.attrs).map(([k, v]) => `${k}=0x${(ids[v.nameIdx] ?? 0).toString(16)}`).sort().join(',')})`);
}
function shapeAab(root) {
  return flatten(root).map((e) => `${e.name}(${e.attrs.map((a) => `${a.name}=0x${(a.resId ?? 0).toString(16)}`).sort().join(',')})`);
}

test('the APK and the AAB carry the same elements and the same attributes on each', () => {
  // Structural, not a list: any attribute either writer emits and the other does not fails here,
  // including one added later by someone editing a single writer.
  assert.deepEqual(shapeAab(readAabManifest(writeManifestPb(SPEC))), shapeApk(writeManifest(SPEC)));
  for (const el of ['queries', 'service', 'activity', 'intent-filter', 'data', 'uses-feature']) {
    assert.ok(shapeApk(writeManifest(SPEC)).some((e) => e.startsWith(`${el}(`)), `the APK has <${el}>`);
  }
});

test('storage read access is a split, not a single name', () => {
  // READ_EXTERNAL_STORAGE is not grantable from API 33; READ_MEDIA_* is what replaces it. A project
  // that asks for storage read access and gets only the old name loses the photos on a new device.
  const perms = withStorageSplit(['android.permission.READ_EXTERNAL_STORAGE']);
  const names = perms.map((p) => p.name);
  assert.ok(names.includes('android.permission.READ_EXTERNAL_STORAGE'));
  for (const m of READ_MEDIA) assert.ok(names.includes(m), `adds ${m}`);
  assert.equal(perms.find((p) => p.name === 'android.permission.READ_EXTERNAL_STORAGE').maxSdkVersion, MAX_SDK['android.permission.READ_EXTERNAL_STORAGE']);
  // No storage read, no media permissions: an app that never reads the gallery must not ask for it.
  assert.deepEqual(withStorageSplit(['android.permission.CAMERA']).map((p) => p.name), ['android.permission.CAMERA']);
});

test('an explicit ceiling wins over the table', () => {
  const perms = normalizePermissions([{ name: 'android.permission.READ_EXTERNAL_STORAGE', maxSdkVersion: 29 }]);
  assert.deepEqual(perms, [{ name: 'android.permission.READ_EXTERNAL_STORAGE', maxSdkVersion: 29 }]);
});

test('the location family is declared as a pair', () => {
  // Only FINE leaves no approximate option in the Android 12+ dialog.
  const need = wrapperNeeds(new Set(['gps']));
  assert.ok(need.permissions.includes('android.permission.ACCESS_FINE_LOCATION'));
  assert.ok(need.permissions.includes('android.permission.ACCESS_COARSE_LOCATION'));
});

test('both manifests declare exactly what was asked for plus what a channel needs, and nothing else', () => {
  // not_declared is a state the program can report, so the declaration set has to be exactly the
  // intended one: an accidental extra declaration turns a truthful not_declared into a denial the
  // user is blamed for, and a missing one turns a real denial into our bug.
  const need = wrapperNeeds(new Set(Object.keys(CHANNEL_NEEDS)));
  const asked = ['android.permission.CAMERA'];
  const spec = { ...SPEC, permissions: [...asked, ...need.permissions], services: need.services, receivers: need.receivers };
  const expected = [...new Set([...asked, ...need.permissions])].sort();
  const apk = apkPermissions(writeManifest(spec)).map((p) => p.name);
  const aab = aabPermissions(readAabManifest(writeManifestPb(spec))).map((p) => p.name);
  assert.deepEqual(apk, expected, 'the APK declares the asked-for permissions and the channel needs');
  assert.deepEqual(aab, expected, 'and so does the AAB');
});

test('every permission a channel needs reaches both manifests', () => {
  const need = wrapperNeeds(new Set(Object.keys(CHANNEL_NEEDS)));
  const spec = { ...SPEC, permissions: need.permissions, services: need.services, receivers: need.receivers };
  const apk = apkPermissions(writeManifest(spec)).map((p) => p.name);
  const aab = aabPermissions(readAabManifest(writeManifestPb(spec))).map((p) => p.name);
  for (const p of need.permissions) {
    assert.ok(apk.includes(p), `the APK declares ${p}`);
    assert.ok(aab.includes(p), `the AAB declares ${p}`);
  }
  assert.deepEqual(aab, apk);
});
