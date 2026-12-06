// One project, two outputs: the APK and the AAB must describe the same app.
//
// The defect this file exists for: buildAab was handed the build options and dropped them. Its
// manifest writer was called with its own inline spec that named neither orientation, minSdk nor
// targetSdk, and it never wrote the full-bleed or report-gate markers. A ruu.json asking for
// landscape and minSdk 21 therefore built one app as an APK and a different app as a bundle, with
// nothing in either output saying so. The manifests now come from one spec (manifestSpec), and these
// tests read both outputs back and compare them attribute by attribute.
//
// What this does NOT prove: a bundle bundletool accepts, and an app that runs on a device. The .so
// needs zig, and installing the result needs an Android device or emulator; neither is on this
// machine. So the llvm backend's emit is stubbed with a fixed library and everything after it - the
// manifest, the assets, the zip, the JAR signature - is the real code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAndroid, androidBuildArgs, keygen } from '../compiler/backend/apk/build_android.js';
import { readZip, buildProjectZip } from '../compiler/backend/apk/project.js';
import { writeZip } from '../compiler/backend/apk/zip.js';
import { manifestOf, resMap, readStoredEntry, walk } from './helpers/axml-read.mjs';
import { readProtoManifest, flatten, attrOf } from './helpers/proto-read.mjs';

const FAKE_SO = Buffer.from('a stand-in for the arm64 library the llvm backend emits\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// The llvm backend is the only step that needs a toolchain. Replacing it keeps every other step -
// the manifest writers, the asset markers, the zip, the signature - the real code under test.
const stubBuild = (p) => ({
  compileFileToIr: () => ({ optimized: { env: { fns: new Map([['main', {}]]) } } }),
  getBackend: () => ({
    available: () => ({ ok: true }),
    emit: () => ({ files: [{ path: 'libprogram.so', contents: FAKE_SO }] }),
  }),
  projectFor: async () => ({}),
  capabilityErrors: async () => [],
  // The program module is the real file on disk, so the channel scan that decides which manifest
  // components an app needs runs for real.
  loadFile: () => ({ modules: new Map([['main', { file: p.appFile }]]) }),
  capList: () => [],
});

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-aab-'));
  const ks = join(dir, 'keystore.json');
  keygen({ out: ks, alias: 'debug', cn: 'Ruu Test' });
  keygen({ out: ks, alias: 'release', cn: 'Ruu Test' });
  const icon = join(dir, 'icon.png');
  writeFileSync(icon, PNG);
  // A program that can reach an alarm call, so the manifest components the wrapper needs are
  // exercised on both paths rather than only the launcher activity.
  const appFile = join(dir, 'main.ruu');
  writeFileSync(appFile, 'fn main() { channel::alarm_set("a", 1); }\n');
  return { dir, ks, icon, appFile };
}

async function build(p, opts) {
  return buildAndroid(androidBuildArgs({
    appFile: p.appFile, pkg: 'dev.ruu.aabopts', label: 'AabOpts', iconPath: p.icon,
    outDir: join(p.dir, 'out'), keystorePath: p.ks, ...stubBuild(p), ...opts,
  }));
}

const aabFiles = (r) => readZip(readFileSync(r.outPath));

// One comparable string per attribute, so the two encodings can be held against each other: a
// number in a binary AXML attribute and a compiled protobuf item are the same fact about the app.
function axmlPairs(apkPath) {
  const T = { 0x03: 'str', 0x01: 'ref', 0x10: 'int', 0x12: 'bool' };
  const out = [];
  for (const el of manifestOf(apkPath, readFileSync)) {
    for (const [name, a] of Object.entries(el.attrs)) {
      const kind = T[a.type] ?? `type${a.type}`;
      const v = kind === 'str' ? a.raw : kind === 'bool' ? (a.data !== 0) : a.data;
      out.push(`${el.name}|${name}=${kind}:${v}`);
    }
  }
  return out;
}

function protoPairs(pbBuf) {
  const out = [];
  for (const el of flatten(readProtoManifest(pbBuf))) {
    for (const a of el.attrs) {
      const [kind, v] = 'int' in a ? ['int', a.int]
        : 'bool' in a ? ['bool', a.bool]
        : 'ref' in a ? ['ref', a.ref]
        : ['str', a.str ?? a.value];
      out.push(`${el.name}|${a.name}=${kind}:${v}`);
    }
  }
  return out;
}

test('the bundle carries the SDK range, the orientation and the theme the project asked for', async () => {
  const p = project();
  const r = await build(p, { type: 'release-aab', orientation: 'landscape', minSdk: 21, targetSdk: 33, fullBleed: true });
  const files = aabFiles(r);
  const els = flatten(readProtoManifest(files.get('base/manifest/AndroidManifest.xml')));
  const sdk = els.find((e) => e.name === 'uses-sdk');
  assert.equal(attrOf(sdk, 'minSdkVersion').int, 21, 'minSdkVersion is the one the project asked for, not the default 24');
  assert.equal(attrOf(sdk, 'targetSdkVersion').int, 33, 'targetSdkVersion is the one the project asked for, not the default 35');
  assert.equal(attrOf(sdk, 'minSdkVersion').resId, 0x0101020c);
  assert.equal(attrOf(sdk, 'targetSdkVersion').resId, 0x01010270);
  const act = els.find((e) => e.name === 'activity');
  const o = attrOf(act, 'screenOrientation');
  assert.ok(o, 'the activity declares an orientation');
  assert.equal(o.int, 0, 'landscape is 0');
  assert.equal(o.resId, 0x0101001e, 'screenOrientation is read by this id, not privateImeOptions');
});

test('the same project produces the same manifest as an APK and as a bundle', async () => {
  const p = project();
  const opts = {
    orientation: 'portrait', minSdk: 21, targetSdk: 33, fullscreen: false, versionCode: 7, versionName: '0.9.1',
    permissions: ['android.permission.INTERNET'],
    links: ['myapp://open/detail'], queries: ['com.whatsapp'],
  };
  // Same type on both sides, so nothing is excused: a release APK and a release bundle of one project
  // have to describe the same app attribute for attribute. (debuggable differs by type by design, and
  // comparing a debug APK with a release bundle would have to wave it through.)
  const aab = await build(p, { ...opts, type: 'release-aab' });
  const apk = await build(p, { ...opts, type: 'release-apk' });
  const fromBundle = protoPairs(aabFiles(aab).get('base/manifest/AndroidManifest.xml'));
  const fromApk = axmlPairs(apk.outPath);
  // Sorted multisets, not sequences: the question is whether the two manifests say the same things,
  // not whether the encoders happened to write the attributes in the same order.
  assert.deepEqual(fromBundle.sort(), fromApk.sort(),
    'every attribute of the bundle manifest is in the APK manifest with the same value');
  // The components the alarm call needs, in both: a receiver declared in one output only is an alarm
  // that fires from the APK and not from the bundle.
  for (const s of ['receiver|name=str:dev.ruu.app0.AlarmReceiver', 'receiver|name=str:dev.ruu.app0.BootReceiver',
    'service|name=str:dev.ruu.app0.RuuJobService', 'uses-permission|name=str:android.permission.SCHEDULE_EXACT_ALARM']) {
    assert.ok(fromBundle.includes(s), `the bundle manifest has ${s}`);
    assert.ok(fromApk.includes(s), `the APK manifest has ${s}`);
  }
});

test('a permission the platform does not define is named in a warning, and the build still succeeds', async () => {
  // A misspelt permission is never granted, never listed in settings, and fails neither the build nor
  // the install: the app quietly lacks the access someone asked for. Naming it is the only signal.
  const p = project();
  const lines = [];
  const r = await buildAndroid(androidBuildArgs({
    appFile: p.appFile, pkg: 'dev.ruu.aabopts', label: 'AabOpts', iconPath: p.icon,
    outDir: join(p.dir, 'out'), keystorePath: p.ks, ...stubBuild(p),
    permissions: ['android.permission.CAMERA', 'android.permission.CAMERA_'],
    log: (m) => lines.push(m),
  }));
  assert.ok(r.outPath, 'the build still produces an APK');
  const warn = lines.find((l) => l.includes('android.permission.CAMERA_'));
  assert.ok(warn, 'the warning names the unknown permission');
  assert.match(warn, /^warning: android\.permission\.CAMERA_ is not a permission/);
  assert.equal(lines.filter((l) => l.includes('is not a permission')).length, 1, 'and names it once');
  // A real permission next to it is not reported.
  assert.ok(!lines.some((l) => l.includes('warning: android.permission.CAMERA ')), 'a known permission is not warned about');
});

test('a project that asks for nothing gets the documented defaults in both outputs', async () => {
  const p = project();
  const aab = await build(p, { type: 'release-aab' });
  const apk = await build(p, { type: 'debug-apk' });
  const els = flatten(readProtoManifest(aabFiles(aab).get('base/manifest/AndroidManifest.xml')));
  const sdk = els.find((e) => e.name === 'uses-sdk');
  assert.equal(attrOf(sdk, 'minSdkVersion').int, 24);
  assert.equal(attrOf(sdk, 'targetSdkVersion').int, 35);
  assert.equal(attrOf(els.find((e) => e.name === 'activity'), 'screenOrientation'), undefined, 'no orientation means no attribute');
  const axmlAct = manifestOf(apk.outPath, readFileSync).find((e) => e.name === 'activity');
  assert.equal(axmlAct.attrs.screenOrientation, undefined);
  const axmlSdk = manifestOf(apk.outPath, readFileSync).find((e) => e.name === 'uses-sdk');
  assert.equal(axmlSdk.attrs.minSdkVersion.data, 24);
  assert.equal(axmlSdk.attrs.targetSdkVersion.data, 35);
});

test('RUU_TARGET_SDK moves the target SDK in both outputs, and an explicit value wins over it', async () => {
  const p = project();
  const before = process.env.RUU_TARGET_SDK;
  process.env.RUU_TARGET_SDK = '34';
  try {
    const aab = await build(p, { type: 'release-aab' });
    const apk = await build(p, { type: 'debug-apk' });
    const pbSdk = flatten(readProtoManifest(aabFiles(aab).get('base/manifest/AndroidManifest.xml'))).find((e) => e.name === 'uses-sdk');
    const axmlSdk = manifestOf(apk.outPath, readFileSync).find((e) => e.name === 'uses-sdk');
    assert.equal(attrOf(pbSdk, 'targetSdkVersion').int, 34);
    assert.equal(axmlSdk.attrs.targetSdkVersion.data, 34);
    const chosen = await build(p, { type: 'release-aab', targetSdk: 33 });
    const chosenSdk = flatten(readProtoManifest(aabFiles(chosen).get('base/manifest/AndroidManifest.xml'))).find((e) => e.name === 'uses-sdk');
    assert.equal(attrOf(chosenSdk, 'targetSdkVersion').int, 33, 'a targetSdk from the project beats the environment');
  } finally {
    if (before === undefined) delete process.env.RUU_TARGET_SDK; else process.env.RUU_TARGET_SDK = before;
  }
});

test('the build-time markers ship in both outputs, under the name the wrapper reads', async () => {
  const p = project();
  const opts = { fullBleed: true, gate: true };
  const aab = await build(p, { ...opts, type: 'release-aab' });
  const apk = await build(p, { ...opts, type: 'debug-apk' });
  const bundle = aabFiles(aab);
  assert.ok(bundle.has('base/assets/ruu_fullbleed'), 'the bundle carries the full-bleed marker');
  assert.ok(bundle.has('base/assets/ruu_gate'), 'the bundle carries the report-gate marker');
  const apkBytes = readFileSync(apk.outPath).toString('latin1');
  assert.ok(apkBytes.includes('assets/ruu_fullbleed'));
  assert.ok(apkBytes.includes('assets/ruu_gate'));
  // Absent when not asked for, in both: a marker that is always there says nothing.
  const plain = await build(p, { type: 'release-aab' });
  const plainFiles = aabFiles(plain);
  assert.ok(!plainFiles.has('base/assets/ruu_fullbleed'));
  assert.ok(!plainFiles.has('base/assets/ruu_gate'));
});

test('the bundle is a signed JAR with the base module bundletool needs', async () => {
  const p = project();
  const r = await build(p, { type: 'release-aab' });
  const files = aabFiles(r);
  for (const name of ['META-INF/MANIFEST.MF', 'META-INF/RUU.SF', 'META-INF/RUU.RSA',
    'BundleConfig.pb', 'base/manifest/AndroidManifest.xml', 'base/dex/classes.dex',
    'base/lib/arm64-v8a/libprogram.so', 'base/resources.pb', 'base/res/mipmap-xxxhdpi/ic_launcher.png']) {
    assert.ok(files.has(name), `the bundle has ${name}`);
  }
  assert.equal(r.outPath, join(p.dir, 'out', 'dev.ruu.aabopts-release.aab'));
  assert.match(r.sha256, /^[0-9a-f]{64}$/);
  assert.ok(existsSync(r.outPath));
});

test('a project file can ask for full bleed, and both outputs honour it', async () => {
  const p = project();
  const zipOf = (manifest, type) => {
    const { zip } = writeZip([
      { name: 'ruu.json', data: Buffer.from(JSON.stringify({ name: 'Proj', package: 'dev.ruu.proj', ...manifest, type })) },
      { name: 'main.ruu', data: Buffer.from('fn main() { }\n') },
    ]);
    const file = join(p.dir, `proj-${type}-${Math.random().toString(36).slice(2)}.zip`);
    writeFileSync(file, zip);
    return file;
  };
  // The zip route reads the project file, so this is the path a build from a config file takes:
  // --full-bleed exists only as a flag, and an option that lives only on the command line
  // disappears the moment the project is built from its own manifest.
  const buildZip = (manifest, type) => buildProjectZip({
    zipPath: zipOf(manifest, type), outDir: join(p.dir, 'out'), keystorePath: p.ks,
    keyAlias: type === 'release-aab' ? 'release' : 'debug',
    ...stubBuild({ appFile: p.appFile }), loadFile: () => ({ modules: new Map() }),
  });
  const bundle = await buildZip({ fullBleed: true }, 'release-aab');
  assert.ok(aabFiles(bundle).has('base/assets/ruu_fullbleed'), 'the bundle honours fullBleed from ruu.json');
  const apk = await buildZip({ fullBleed: true }, 'debug-apk');
  assert.ok(readFileSync(apk.outPath).toString('latin1').includes('assets/ruu_fullbleed'), 'the APK honours it too');
  const plain = await buildZip({}, 'release-aab');
  assert.ok(!aabFiles(plain).has('base/assets/ruu_fullbleed'), 'and a project that does not ask for it does not get it');
  await assert.rejects(() => buildZip({ fullBleed: 'yes' }, 'release-aab'), /manifest\.bad_full_bleed/);
});

// The three opt-in <application> attributes: android:allowBackup, android:largeHeap and
// android:windowSoftInputMode. Each was accepted by the command line and by ruu.json from the day it
// was added, documented as opt-in, and dropped in buildAndroid before the spec was assembled, so
// neither output carried it and neither output said anything. A project asking for a large heap got
// the same app as one that did not.
test('the opt-in application attributes reach both outputs', async () => {
  const p = project();
  const opts = { allowBackup: true, largeHeap: true, windowSoftInputMode: 'adjustResize' };
  const aab = await build(p, { ...opts, type: 'release-aab' });
  const apk = await build(p, { ...opts, type: 'release-apk' });
  const fromBundle = flatten(readProtoManifest(aabFiles(aab).get('base/manifest/AndroidManifest.xml')))
    .find((e) => e.name === 'application');
  const fromApk = manifestOf(apk.outPath, readFileSync).find((e) => e.name === 'application');
  for (const [name, want] of [['allowBackup', true], ['largeHeap', true]]) {
    assert.equal(attrOf(fromBundle, name).bool, want, `the bundle carries ${name}`);
    assert.notEqual(fromApk.attrs[name]?.data, 0, `the APK carries ${name}`);
  }
  // The name a project writes, encoded as the int Android reads: adjustResize is 0x10.
  assert.equal(attrOf(fromBundle, 'windowSoftInputMode').int, 0x10, 'the bundle carries the soft-input mode as Android reads it');
  assert.equal(fromApk.attrs.windowSoftInputMode.data, 0x10, 'the APK carries the same int');
  assert.equal(attrOf(fromBundle, 'windowSoftInputMode').resId, 0x0101022b);
});

test('an attribute nobody asked for is in neither output, and --no-allow-backup says so out loud', async () => {
  const p = project();
  const plain = await build(p, { type: 'release-aab' });
  const plainEls = flatten(readProtoManifest(aabFiles(plain).get('base/manifest/AndroidManifest.xml')));
  const plainApp = plainEls.find((e) => e.name === 'application');
  assert.equal(attrOf(plainApp, 'allowBackup'), undefined, 'the platform default stands when nothing is asked');
  assert.equal(attrOf(plainApp, 'largeHeap'), undefined);
  assert.equal(attrOf(plainApp, 'windowSoftInputMode'), undefined);
  const off = await build(p, { allowBackup: false, type: 'release-aab' });
  const offApp = flatten(readProtoManifest(aabFiles(off).get('base/manifest/AndroidManifest.xml')))
    .find((e) => e.name === 'application');
  assert.equal(attrOf(offApp, 'allowBackup').bool, false, 'false is written, not left to the platform default of true');
});

// Every documented build option, in one project, in two outputs. The parity assertion above is
// necessary and not sufficient: it also holds if both writers drop an option together, which is
// exactly what happened to allowBackup, largeHeap and windowSoftInputMode. So each option's effect
// is asserted in each output on its own, by name, and then the two manifests are held against each
// other for everything else.
test('one project with every documented option carries all of them in both outputs', async () => {
  const p = project();
  const passFile = join(p.dir, 'pass.txt');
  writeFileSync(passFile, 'hunter2\n');
  const ks = join(p.dir, 'enc.json');
  keygen({ out: ks, alias: 'release', cn: 'Ruu Test', passFile });
  const lib = join(p.dir, 'libaudit.a');
  writeFileSync(lib, 'a stand-in for a static archive --link would add\n');
  const opts = {
    pkg: 'dev.ruu.everything', label: 'Everything', iconPath: p.icon,
    permissions: ['android.permission.INTERNET', 'android.permission.CAMERA'],
    versionCode: 42, versionName: '1.2.3', fullscreen: false, orientation: 'landscape',
    minSdk: 26, targetSdk: 34, keystorePath: ks, keyAlias: 'release', passFile,
    netAllow: ['api.example.com'], gate: true, fullBleed: true, link: [lib],
    links: ['myapp://open/detail'], queries: ['com.whatsapp'],
    allowBackup: true, largeHeap: true, windowSoftInputMode: 'adjustResize',
  };
  const aab = await build(p, { ...opts, type: 'release-aab' });
  const apk = await build(p, { ...opts, type: 'release-apk' });
  const files = aabFiles(aab);
  const fromBundle = protoPairs(files.get('base/manifest/AndroidManifest.xml'));
  const fromApk = axmlPairs(apk.outPath);

  // Each option, in each output, by the name Android reads.
  const expected = [
    'manifest|package=str:dev.ruu.everything',
    'manifest|versionCode=int:42',
    'manifest|versionName=str:1.2.3',
    'application|label=str:Everything',
    'application|allowBackup=bool:true',
    'application|largeHeap=bool:true',
    'application|windowSoftInputMode=int:16',
    // fullscreen:false is the non-fullscreen theme (0x01030129), the other branch of the pair.
    'application|theme=ref:16974121',
    'uses-sdk|minSdkVersion=int:26',
    'uses-sdk|targetSdkVersion=int:34',
    'activity|screenOrientation=int:0',
    'uses-permission|name=str:android.permission.INTERNET',
    'uses-permission|name=str:android.permission.CAMERA',
    'data|scheme=str:myapp', 'data|host=str:open', 'data|pathPrefix=str:/detail',
    'package|name=str:com.whatsapp',
  ];
  for (const want of expected) {
    assert.ok(fromApk.includes(want), `the APK manifest is missing ${want}`);
    assert.ok(fromBundle.includes(want), `the bundle manifest is missing ${want}`);
  }
  // The markers and the icon are files, not attributes, so they are checked as files in both.
  for (const entry of ['base/assets/ruu_gate', 'base/assets/ruu_fullbleed', 'base/res/mipmap-xxxhdpi/ic_launcher.png']) {
    assert.ok(files.has(entry), `the bundle has ${entry}`);
  }
  const apkBytes = readFileSync(apk.outPath).toString('latin1');
  for (const entry of ['assets/ruu_gate', 'assets/ruu_fullbleed', 'res/mipmap-xxxhdpi/ic_launcher.png']) {
    assert.ok(apkBytes.includes(entry), `the APK has ${entry}`);
  }
  // The signing options: a release build under an encrypted key, in both outputs.
  assert.ok(files.has('META-INF/RUU.RSA'), 'the bundle is signed with the key the project named');
  // An APK from this toolchain carries only the v2 scheme, so the signature is the signing block
  // rather than a META-INF entry: its magic is what proves the encrypted key was opened and used.
  assert.ok(apkBytes.includes('APK Sig Block 42'), 'the APK is signed with it too');
  // And then everything else, attribute for attribute.
  assert.deepEqual(fromBundle.sort(), fromApk.sort(),
    'with every option set at once, the bundle and the APK still describe the same app');
});

test('a soft-input mode Android does not define is refused, not encoded', async () => {
  const p = project();
  assert.throws(
    () => androidBuildArgs({ appFile: p.appFile, pkg: 'dev.ruu.aabopts', keystorePath: p.ks, ...stubBuild(p), windowSoftInputMode: 'adjustResise' }),
    /--soft-input 'adjustResise' is not a mode Android defines: use stateUnspecified, .*adjustResize/,
    'a misspelt mode names the ones that exist instead of writing an int that means something else',
  );
  assert.equal(androidBuildArgs({ appFile: p.appFile, pkg: 'dev.ruu.aabopts', keystorePath: p.ks, ...stubBuild(p), windowSoftInputMode: 0x20 }).windowSoftInputMode, 0x20,
    'a number is taken as the flags Android reads');
});

test('the capabilities added on 6 December reach both outputs, and reach them identically', async () => {
  // One project that reads a share, watches location and sends an SMS: the three capabilities with a
  // manifest consequence that is not a component. What must hold is that the APK and the bundle say
  // the same thing - the audit that added these found the two writers had drifted before (an
  // attribute the AAB carried and the APK dropped, and a mimeType id the APK never wrote), and a
  // capability that works from one output and not the other is the same defect wearing a new name.
  const dir = mkdtempSync(join(tmpdir(), 'ruu-caps-aab-'));
  const ks = join(dir, 'keystore.json');
  keygen({ out: ks, alias: 'debug', cn: 'Ruu Test' });
  keygen({ out: ks, alias: 'release', cn: 'Ruu Test' });
  const appFile = join(dir, 'main.ruu');
  writeFileSync(appFile, 'import channel;\nfn main() {\n  let s = channel::share_seq();\n  let w = channel::loc_watch(1000, 0);\n  let m = channel::sms_send("+201000000000", "hi");\n}\n');
  const p = { dir, ks, icon: '', appFile };
  const opts = { type: 'release-aab' };
  const aab = await build(p, { ...opts });
  const apk = await build(p, { ...opts, type: 'release-apk' });
  const fromBundle = protoPairs(aabFiles(aab).get('base/manifest/AndroidManifest.xml'));
  const fromApk = axmlPairs(apk.outPath);
  assert.deepEqual(fromBundle.sort(), fromApk.sort(),
    'every attribute of the bundle manifest is in the APK manifest with the same value');
  for (const s of [
    'uses-permission|name=str:android.permission.ACCESS_FINE_LOCATION',
    'uses-permission|name=str:android.permission.ACCESS_COARSE_LOCATION',
    'uses-permission|name=str:android.permission.SEND_SMS',
    'action|name=str:android.intent.action.SEND',
    'category|name=str:android.intent.category.DEFAULT',
    'data|mimeType=str:text/plain',
  ]) {
    assert.ok(fromBundle.includes(s), `the bundle manifest has ${s}`);
    assert.ok(fromApk.includes(s), `the APK manifest has ${s}`);
  }
  // And the launch mode that keeps a share on the running activity, in both.
  for (const pairs of [fromBundle, fromApk]) {
    assert.ok(pairs.some((x) => x.startsWith('activity|launchMode=int:1')), 'the activity is singleTop in both outputs');
  }
  // The mimeType must carry its resource id in both encodings: an attribute with a name and no id
  // is one the platform ignores, which is how the APK's <queries> entries were dead for months.
  const els = flatten(readProtoManifest(aabFiles(aab).get('base/manifest/AndroidManifest.xml')));
  const data = els.find((e) => e.name === 'data' && attrOf(e, 'mimeType'));
  assert.equal(attrOf(data, 'mimeType').resId, 0x01010026, 'the bundle writes android:mimeType with its id');
  const apkBuf = readFileSync(apk.outPath);
  const apkXml = readStoredEntry(apkBuf, 'AndroidManifest.xml');
  const apkData = walk(apkXml).find((e) => e.name === 'data' && e.attrs.mimeType);
  assert.ok(apkData, 'the APK manifest has a data element with a mimeType');
  assert.equal(resMap(apkXml)[apkData.attrs.mimeType.nameIdx], 0x01010026, 'the APK writes android:mimeType with its id');
});
