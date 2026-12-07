// The capture provider, in both manifest writers.
//
// ACTION_IMAGE_CAPTURE needs an output the camera app can write. On API 30+ a MediaStore item that
// is still pending is refused to anyone but the app that inserted it - the camera app dies with
// "Only owner is able to interact with pending item" and no photo ever comes back - so the wrapper
// hands the camera a content:// URI from its own provider instead. That only works if the provider
// is really in the manifest, under an authority that is the app's own:
//
//   - a provider with no android:authorities is a component the platform ignores, and the camera
//     call then fails at the moment it is used, long after a build that looked fine;
//   - an authority that does not carry the package name collides. Two apps built with this
//     toolchain would declare the same provider, and the second one fails to install with
//     "Provider already installed". A user building two of their own apps must be able to install
//     both.
//
// So this asserts the emitted bytes, in the APK and in the bundle, and the attribute resource ids
// PackageParser actually matches on (a name with no id is a declaration that does nothing).
//
// What the writer tests cannot cover, and what the sixth test is for: the first five hand a writer a
// spec this file built itself, so they would all stay green if the build stopped deriving the
// authority from the package and wrote a constant instead - they would be testing this file's own
// input. Only "the authority is computed from the package at build time" calls the function the
// build calls, and it was watched go red with the authority hardcoded before it was kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { wrapperNeeds, providerAuthorities, channelUses, CHANNEL_NEEDS } from '../compiler/backend/apk/build_android.js';
import { walk, resMap } from './helpers/axml-read.mjs';
import { readAabManifest, flatten } from './helpers/aab-manifest.mjs';

const BASE = {
  pkg: 'com.example.capture', versionCode: 1, versionName: '1.0', label: 'Capture',
  activity: 'dev.ruu.app0.MainActivity',
  permissions: [],
};

const provider = (authorities) => ({
  name: 'dev.ruu.app0.RuuFileProvider',
  authorities,
  exported: false,
  grantUriPermissions: true,
});

function apkValue(v) {
  if (v.raw !== null && v.raw !== undefined) return v.raw;
  if (v.type === 0x12) return v.data ? 'true' : 'false';
  return String(v.data);
}

function apkProvider(spec) {
  const buf = writeManifest(spec);
  const el = walk(buf).find((e) => e.name === 'provider');
  assert.ok(el, 'the APK manifest has no <provider> element at all');
  const ids = resMap(buf);
  return {
    attrs: Object.fromEntries(Object.entries(el.attrs).map(([k, v]) => [k, apkValue(v)])),
    ids: Object.fromEntries(Object.entries(el.attrs).map(([k, v]) => [k, ids[v.nameIdx]])),
  };
}

function aabProvider(spec) {
  const tree = flatten(readAabManifest(writeManifestPb(spec)));
  const el = tree.find((e) => e.name === 'provider');
  assert.ok(el, 'the bundle manifest has no <provider> element at all');
  return Object.fromEntries(el.attrs.map((a) => [a.name, a.value]));
}

test('the APK manifest declares the capture provider with its authority and the grant attribute', () => {
  const { attrs, ids } = apkProvider({ ...BASE, providers: [provider('com.example.capture.ruufileprovider')] });
  assert.equal(attrs.name, 'dev.ruu.app0.RuuFileProvider');
  assert.equal(attrs.authorities, 'com.example.capture.ruufileprovider');
  assert.equal(attrs.exported, 'false');
  assert.equal(attrs.grantUriPermissions, 'true');
  // PackageParser matches manifest attributes by resource id; a name with no id is invisible.
  assert.equal(ids.name, 0x01010003);
  assert.equal(ids.authorities, 0x01010018);
  assert.equal(ids.exported, 0x01010010);
  assert.equal(ids.grantUriPermissions, 0x0101001b);
});

test('the bundle manifest carries the same provider, with the same values', () => {
  const attrs = aabProvider({ ...BASE, providers: [provider('com.example.capture.ruufileprovider')] });
  assert.equal(attrs.name, 'dev.ruu.app0.RuuFileProvider');
  assert.equal(attrs.authorities, 'com.example.capture.ruufileprovider');
  assert.equal(attrs.exported, 'false');
  assert.equal(attrs.grantUriPermissions, 'true');
});

test('the authority carries the package name, so two apps do not collide', () => {
  const a = apkProvider({ ...BASE, pkg: 'com.example.one', providers: [provider('com.example.one.ruufileprovider')] });
  const b = apkProvider({ ...BASE, pkg: 'com.example.two', providers: [provider('com.example.two.ruufileprovider')] });
  assert.equal(a.attrs.authorities, 'com.example.one.ruufileprovider');
  assert.equal(b.attrs.authorities, 'com.example.two.ruufileprovider');
  assert.notEqual(a.attrs.authorities, b.attrs.authorities);
});

test('a program that can call camcap declares the provider, and one that cannot does not', () => {
  const withCam = wrapperNeeds(new Set(['camera_capture']));
  assert.equal(withCam.providers.length, 1);
  assert.equal(withCam.providers[0].name, 'dev.ruu.app0.RuuFileProvider');
  assert.equal(withCam.providers[0].authoritySuffix, '.ruufileprovider');
  assert.equal(withCam.providers[0].grantUriPermissions, true);
  assert.equal(withCam.providers[0].exported, false);
  // A calculator does not advertise a provider: it is a component with an authority, and an app
  // that cannot take a photo has no reason to carry one.
  const withoutCam = wrapperNeeds(new Set(['toast']));
  assert.deepEqual(withoutCam.providers, []);
});

test('the provider class is the one the wrapper dex carries', () => {
  // A declared provider with no class is a component the platform fails to instantiate when the
  // camera call reaches for it. The wrapper's package is fixed, so this is a name check, not a
  // guess: the class has to exist in wrapper/dev/ruu/app0.
  const files = readdirSync(new URL('../compiler/backend/apk/wrapper/dev/ruu/app0/', import.meta.url));
  assert.ok(files.includes('RuuFileProvider.java'), 'RuuFileProvider.java is not in the wrapper');
});

test('the authority is computed from the package at build time, not written into the build', () => {
  // The two tests above hand a spec to a writer. This one calls the function the build itself calls,
  // so a constant authority - the failure that makes the second app fail to install - turns it red.
  const one = providerAuthorities('com.example.one', { authoritySuffix: '.ruufileprovider' });
  const two = providerAuthorities('com.example.two', { authoritySuffix: '.ruufileprovider' });
  assert.equal(one, 'com.example.one.ruufileprovider');
  assert.equal(two, 'com.example.two.ruufileprovider');
  assert.notEqual(one, two);
});

test('every needs-table key is a function a program can actually call', () => {
  // The needs table is matched against the program's own source, so its keys are the Ruu function
  // names a program writes - `channel::camera_capture` - and not the wrapper's service names. The
  // row for the capture provider was keyed `camcap`, the service name, so it matched nothing and
  // the provider was never declared: run 47748729459 died with "No content provider:
  // content://dev.ruu.alarm.ruufileprovider/capture-...jpg" while the fix sat in the tree. This
  // reads every key back out of the module that defines the functions, so a mis-keyed row is a
  // failing test instead of a red emulator run.
  const src = readFileSync(new URL('../compiler/stdruu/channel.ruu', import.meta.url), 'utf8');
  const missing = Object.keys(CHANNEL_NEEDS).filter((k) => !new RegExp(`pub fn ${k}\\(`).test(src));
  assert.deepEqual(missing, [], `these needs-table keys are not functions a program can call: ${missing.join(', ')}`);
});

test('a program whose own source calls the capture channel ends up with the provider declared', () => {
  // The end of the chain the emulator run exercised: program text in, manifest components out. The
  // two tests above start from a spec this file builds; this one starts from a .ruu file.
  const dir = mkdtempSync(join(tmpdir(), 'ruu-chan-'));
  try {
    const f = join(dir, 'cam.ruu');
    writeFileSync(f, 'fn main() { match channel::camera_capture("/data/x.jpg") { Ok(_) => { }, Err(_) => { } } }\n');
    const used = channelUses(new Map([['cam', { file: f }]]));
    assert.ok(used.has('camera_capture'), `the call in the source must reach the needs table, saw: ${[...used].join(',') || 'nothing'}`);
    const needs = wrapperNeeds(used);
    assert.equal(needs.providers.length, 1, 'a program that takes a photo must declare the provider');
    assert.equal(needs.providers[0].name, 'dev.ruu.app0.RuuFileProvider');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
