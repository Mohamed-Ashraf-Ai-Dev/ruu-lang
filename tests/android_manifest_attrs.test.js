// The <application> attributes and the declarations around it, in both manifest writers.
//
// Each of these is a declaration whose absence or wrong value is invisible: the app builds, installs
// and starts, and then loses the back button, lays an Arabic UI out left to right, disappears from a
// Play listing, or cannot unpack its own .so files. So each one is asserted against what both writers
// actually emit, not against the table that feeds them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { KNOWN_PERMISSIONS } from '../compiler/backend/apk/platform-permissions.js';
import { walk, resMap } from './helpers/axml-read.mjs';
import { readAabManifest, flatten } from './helpers/aab-manifest.mjs';

const here = new URL('.', import.meta.url).pathname;

const BASE = {
  pkg: 'dev.ruu.attrs', versionCode: 1, versionName: '1.0', label: 'Attrs',
  activity: 'dev.ruu.app0.MainActivity',
  permissions: [],
};

// The two manifests in one shape: [{name, attrs: {name: stringValue}}], so a test reads the same
// fields from either format.
// AXML stores a boolean as type 0x12 with data -1 for true and 0 for false, and leaves raw null, so
// the value has to be decoded rather than read off a string.
function apkValue(v) {
  if (v.raw !== null && v.raw !== undefined) return v.raw;
  if (v.type === 0x12) return v.data ? 'true' : 'false';
  return String(v.data);
}
function apkTree(buf) {
  return walk(buf).map((e) => ({
    name: e.name,
    attrs: Object.fromEntries(Object.entries(e.attrs).map(([k, v]) => [k, apkValue(v)])),
  }));
}
function aabTree(root) {
  return flatten(root).map((e) => ({
    name: e.name,
    attrs: Object.fromEntries(e.attrs.map((a) => [a.name, a.value])),
  }));
}
// The resource id each attribute of an element carries, resolved through the APK's resource map.
// PackageParser matches manifest attributes by this id, so a name that is emitted with no id - or
// the wrong one - is a declaration the platform ignores however right it looks.
function apkAttrIds(buf, element) {
  const ids = resMap(buf);
  const el = walk(buf).find((e) => e.name === element);
  return Object.fromEntries(Object.entries(el.attrs).map(([k, v]) => [k, ids[v.nameIdx]]));
}

const both = (spec) => ({ apk: apkTree(writeManifest(spec)), aab: aabTree(readAabManifest(writeManifestPb(spec))) });
const app = (tree) => tree.find((e) => e.name === 'application').attrs;

test('predictive back is off in both manifests', () => {
  // From API 36 onBackPressed is not called and KEYCODE_BACK is not dispatched, and the wrapper
  // implements back as onBackPressed: without this a targetSdk-36 build loses the back button.
  const { apk, aab } = both(BASE);
  assert.equal(app(apk).enableOnBackInvokedCallback, 'false');
  assert.equal(app(aab).enableOnBackInvokedCallback, 'false');
});

test('RTL is on by default in both manifests, with no option to turn it off', () => {
  const { apk, aab } = both(BASE);
  assert.equal(app(apk).supportsRtl, 'true');
  assert.equal(app(aab).supportsRtl, 'true');
});

test('native libraries are extracted on install in both manifests', () => {
  const { apk, aab } = both(BASE);
  assert.equal(app(apk).extractNativeLibs, 'true');
  assert.equal(app(aab).extractNativeLibs, 'true');
});

test('allowBackup is absent when the spec omits it, and follows the project when set', () => {
  // At THIS level absent means absent: these two writers emit what the spec carries and nothing
  // else. The default that matters for a Ruu app is applied one level up, in androidBuildArgs, and
  // is asserted there: false unless the project asks for true, because the wrapper publishes the
  // keyboard's text to a file in the app's files directory and Auto Backup would take it.
  const plain = both(BASE);
  assert.equal(app(plain.apk).allowBackup, undefined);
  assert.equal(app(plain.aab).allowBackup, undefined);
  for (const v of [true, false]) {
    const t = both({ ...BASE, allowBackup: v });
    assert.equal(app(t.apk).allowBackup, String(v), `APK allowBackup=${v}`);
    assert.equal(app(t.aab).allowBackup, String(v), `AAB allowBackup=${v}`);
  }
});

test('largeHeap and windowSoftInputMode are opt-in', () => {
  const plain = both(BASE);
  assert.equal(app(plain.apk).largeHeap, undefined);
  assert.equal(app(plain.aab).largeHeap, undefined);
  assert.equal(app(plain.apk).windowSoftInputMode, undefined);
  assert.equal(app(plain.aab).windowSoftInputMode, undefined);
  const t = both({ ...BASE, largeHeap: true, windowSoftInputMode: 0x10 });
  assert.equal(app(t.apk).largeHeap, 'true');
  assert.equal(app(t.aab).largeHeap, 'true');
  assert.equal(app(t.apk).windowSoftInputMode, '16');
  assert.equal(app(t.aab).windowSoftInputMode, '16');
});

test('requestLegacyExternalStorage follows WRITE_EXTERNAL_STORAGE, in both manifests', () => {
  // 29 is the one level where WRITE_EXTERNAL_STORAGE needs the legacy flag (it carries maxSdkVersion
  // 28). An app without that permission has nothing for the flag to mean.
  const withWrite = both({ ...BASE, permissions: ['android.permission.WRITE_EXTERNAL_STORAGE'] });
  assert.equal(app(withWrite.apk).requestLegacyExternalStorage, 'true');
  assert.equal(app(withWrite.aab).requestLegacyExternalStorage, 'true');
  const without = both({ ...BASE, permissions: ['android.permission.CAMERA'] });
  assert.equal(app(without.apk).requestLegacyExternalStorage, undefined);
  assert.equal(app(without.aab).requestLegacyExternalStorage, undefined);
});

test('hardware implied by a permission is declared optional, in both manifests', () => {
  // Play filters listings by required hardware, and infers requirements from permissions: an app
  // that uses the camera when there is one disappears from most listings unless it says optional.
  const spec = { ...BASE, permissions: ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.ACCESS_FINE_LOCATION'] };
  const { apk, aab } = both(spec);
  const features = (tree) => tree.filter((e) => e.name === 'uses-feature').map((e) => `${e.attrs.name}=${e.attrs.required}`);
  assert.deepEqual(features(apk), [
    'android.hardware.camera=false',
    'android.hardware.location=false',
    'android.hardware.location.gps=false',
    'android.hardware.microphone=false',
  ]);
  assert.deepEqual(features(aab), features(apk));
  // No permissions, no feature declarations: an app that touches no hardware declares none.
  assert.deepEqual(both(BASE).apk.filter((e) => e.name === 'uses-feature'), []);
});

test('the channels a program reaches put the implicit intents it fires in <queries>', () => {
  // Package visibility filters implicit resolution too: a camera app the user has can still throw
  // ActivityNotFoundException for IMAGE_CAPTURE if the intent is not covered here.
  // The spec carries the Ruu functions the source scan found, not the wrapper's service names.
  const spec = { ...BASE, channels: ['camera_capture', 'pick', 'share', 'open_url'] };
  const { apk, aab } = both(spec);
  assert.ok(apk.some((e) => e.name === 'queries'), 'the APK has <queries>');
  assert.ok(aab.some((e) => e.name === 'queries'), 'the AAB has <queries>');
  // Every action in the document: the activity's own launcher filter (MAIN) is one of them.
  const acts = (tree) => tree.filter((e) => e.name === 'action').map((e) => e.attrs.name);
  const apkActs = acts(apkTree(writeManifest(spec)));
  for (const a of [
    'android.media.action.IMAGE_CAPTURE',
    'android.intent.action.GET_CONTENT',
    'android.intent.action.SEND',
    'android.intent.action.VIEW',
  ]) assert.ok(apkActs.includes(a), `the APK covers ${a}`);
  // VIEW twice: http and https are separate data schemes.
  assert.equal(apkActs.filter((a) => a === 'android.intent.action.VIEW').length, 2);
  assert.deepEqual(acts(aabTree(readAabManifest(writeManifestPb(spec)))), apkActs);
  // A channel with no implicit intent behind it adds nothing.
  assert.deepEqual(both({ ...BASE, channels: ['gps'] }).apk.filter((e) => e.name === 'queries'), []);
});

test('every attribute carries the resource id the platform matches it by', () => {
  // A name is not enough: the APK resolves attributes through its resource map, and an attribute
  // whose name index has no id there is silently ignored - the exact failure the audit is about.
  const spec = { ...BASE, permissions: ['android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.CAMERA'], allowBackup: true, largeHeap: true, windowSoftInputMode: 0x10, channels: ['camera_capture'] };
  const buf = writeManifest(spec);
  const app = apkAttrIds(buf, 'application');
  assert.equal(app.enableOnBackInvokedCallback, 0x0101066c);
  assert.equal(app.supportsRtl, 0x010103af);
  assert.equal(app.allowBackup, 0x01010280);
  assert.equal(app.largeHeap, 0x0101035a);
  assert.equal(app.requestLegacyExternalStorage, 0x01010603);
  assert.equal(app.windowSoftInputMode, 0x0101022b);
  assert.equal(app.extractNativeLibs, 0x010104ea);
  assert.equal(apkAttrIds(buf, 'uses-feature').required, 0x0101028e);
  // The AAB names its ids directly; they have to be the same ids.
  const aabApp = Object.fromEntries(
    flatten(readAabManifest(writeManifestPb(spec)))
      .filter((e) => e.name === 'application')
      .flatMap((e) => e.attrs.map((a) => [a.name, a.resId])),
  );
  for (const [k, v] of Object.entries(app)) assert.equal(aabApp[k], v, `the AAB carries ${k} as 0x${v.toString(16)}`);
});

test('the known-permission list is the audited platform list', () => {
  // The build warns about a --permission that is not in this set, so the set has to be the platform's
  // own list, not a hand-kept one that drifts.
  const fixture = readFileSync(join(here, 'fixtures/android-permissions-35.txt'), 'utf8')
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.equal(KNOWN_PERMISSIONS.size, fixture.length);
  for (const p of fixture) assert.ok(KNOWN_PERMISSIONS.has(p), `knows ${p}`);
  // The typos this is meant to catch.
  for (const bad of ['android.permission.CAMERA_', 'android.permission.READ_MEDIA', 'android.permission.INTERNETS']) {
    assert.equal(KNOWN_PERMISSIONS.has(bad), false, `${bad} is not a platform permission`);
  }
});
