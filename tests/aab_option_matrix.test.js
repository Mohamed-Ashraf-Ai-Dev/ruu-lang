// Every option `ruu build android` takes, one row each: build the APK and the AAB with that option
// set, and show that the option has the same effect in both artifacts.
//
// The parity test beside this one sets every option at once and compares the two manifests, which
// catches drift between the writers. This one answers a different question, the one the audit asked:
// for this option, does the bundle carry it at all? A single row going red names the option that
// stopped travelling instead of leaving "the manifests differ" for someone to bisect.
//
// The llvm emit is stubbed (see aab_options.test.js): the manifest writers, the asset markers, the
// zip and the signatures are the real code, the native compile is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAndroid, androidBuildArgs, keygen } from '../compiler/backend/apk/build_android.js';
import { readZip } from '../compiler/backend/apk/project.js';
import { manifestOf } from './helpers/axml-read.mjs';
import { readProtoManifest, flatten, attrOf } from './helpers/proto-read.mjs';

const FAKE_SO = Buffer.from('a stand-in for the arm64 library the llvm backend emits\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const stubBuild = (p) => ({
  compileFileToIr: () => ({ optimized: { env: { fns: new Map([['main', {}]]) } } }),
  getBackend: () => ({ available: () => ({ ok: true }), emit: () => ({ files: [{ path: 'libprogram.so', contents: FAKE_SO }] }) }),
  projectFor: async () => ({}),
  capabilityErrors: async () => [],
  loadFile: () => ({ modules: new Map([['main', { file: p.appFile }]]) }),
  capList: () => [],
});

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-mx-'));
  const ks = join(dir, 'ks.json');
  keygen({ out: ks, alias: 'debug', cn: 'Ruu Test' });
  keygen({ out: ks, alias: 'release', cn: 'Ruu Test' });
  const passFile = join(dir, 'pass.txt');
  writeFileSync(passFile, 'hunter2\n');
  const enc = join(dir, 'enc.json');
  keygen({ out: enc, alias: 'release', cn: 'Ruu Test', passFile });
  const icon = join(dir, 'icon.png');
  writeFileSync(icon, PNG);
  const appFile = join(dir, 'main.ruu');
  writeFileSync(appFile, 'fn main() { print("hi"); }\n');
  const lib = join(dir, 'libaudit.a');
  writeFileSync(lib, 'a stand-in archive\n');
  return { dir, ks, enc, passFile, icon, appFile, lib };
}

const build = (p, opts, type) => buildAndroid(androidBuildArgs({
  appFile: p.appFile, pkg: 'dev.ruu.mx', label: 'Mx', outDir: join(p.dir, 'out-' + Math.random().toString(36).slice(2)),
  keystorePath: p.ks, ...stubBuild(p), ...opts, type,
}));

const T = { 0x03: 'str', 0x01: 'ref', 0x10: 'int', 0x12: 'bool' };
function axmlPairs(apkPath) {
  const out = [];
  for (const el of manifestOf(apkPath, readFileSync)) {
    for (const [name, a] of Object.entries(el.attrs)) {
      const kind = T[a.type] ?? `type${a.type}`;
      out.push(`${el.name}|${name}=${kind}:${kind === 'str' ? a.raw : kind === 'bool' ? (a.data !== 0) : a.data}`);
    }
  }
  return out;
}
function protoPairs(pbBuf) {
  const out = [];
  for (const el of flatten(readProtoManifest(pbBuf))) {
    for (const a of el.attrs) {
      const [kind, v] = 'int' in a ? ['int', a.int] : 'bool' in a ? ['bool', a.bool] : 'ref' in a ? ['ref', a.ref] : ['str', a.str ?? a.value];
      out.push(`${el.name}|${a.name}=${kind}:${v}`);
    }
  }
  return out;
}

const aabManifest = (r) => protoPairs(readZip(readFileSync(r.outPath)).get('base/manifest/AndroidManifest.xml'));
const aabFiles = (r) => readZip(readFileSync(r.outPath));
const apkBytes = (r) => readFileSync(r.outPath).toString('latin1');

test('every build option has the same effect in the APK and the bundle', async () => {
  const p = project();
  const rows = [];
  // Each row: the option, the value it is set to, and the facts that must be true of BOTH artifacts.
  const cases = [
    ['--package', { pkg: 'dev.ruu.mx2' }, ['manifest|package=str:dev.ruu.mx2']],
    ['--name', { label: 'Matrix' }, ['application|label=str:Matrix']],
    ['--icon', { iconPath: p.icon }, ['application|icon']],
    ['--permission', { permissions: ['android.permission.CAMERA'] }, ['uses-permission|name=str:android.permission.CAMERA']],
    ['--version-code', { versionCode: 9 }, ['manifest|versionCode=int:9']],
    ['--version-name', { versionName: '2.0.0' }, ['manifest|versionName=str:2.0.0']],
    ['--no-fullscreen', { fullscreen: false }, ['application|theme=ref:16974121']],
    ['orientation', { orientation: 'landscape' }, ['activity|screenOrientation=int:0']],
    ['minSdk', { minSdk: 21 }, ['uses-sdk|minSdkVersion=int:21']],
    ['targetSdk', { targetSdk: 33 }, ['uses-sdk|targetSdkVersion=int:33']],
    ['--links', { links: ['mx://open/detail'] }, ['data|scheme=str:mx', 'data|host=str:open', 'data|pathPrefix=str:/detail']],
    ['--queries', { queries: ['com.whatsapp'] }, ['package|name=str:com.whatsapp']],
    ['--allow-backup', { allowBackup: true }, ['application|allowBackup=bool:true']],
    ['--large-heap', { largeHeap: true }, ['application|largeHeap=bool:true']],
    ['--soft-input', { windowSoftInputMode: 'adjustResize' }, ['application|windowSoftInputMode=int:16']],
    ['--link', { link: [p.lib] }, []],
    ['--net-allow', { netAllow: ['api.example.com'], permissions: ['android.permission.INTERNET'] }, ['uses-permission|name=str:android.permission.INTERNET']],
    ['--no-allow-backup', { allowBackup: false }, ['application|allowBackup=bool:false']],
  ];
  for (const [name, opts, expected] of cases) {
    const apk = await build(p, opts, 'release-apk');
    const aab = await build(p, opts, 'release-aab');
    const fromApk = axmlPairs(apk.outPath);
    const fromBundle = aabManifest(aab);
    for (const want of expected) {
      const inApk = fromApk.some((x) => x === want || (want.endsWith('|icon') && x.startsWith('application|icon=')));
      const inBundle = fromBundle.some((x) => x === want || (want.endsWith('|icon') && x.startsWith('application|icon=')));
      assert.ok(inApk, `${name}: the APK does not carry ${want}`);
      assert.ok(inBundle, `${name}: the bundle does not carry ${want}`);
    }
    // An option with no manifest fact still has to leave the two outputs describing the same app.
    assert.deepEqual(fromBundle.sort(), fromApk.sort(), `${name}: the two manifests disagree`);
    rows.push(`${name.padEnd(16)} apk=${apk.outPath.split('/').pop()} aab=${aab.outPath.split('/').pop()} ${expected.join(' ') || '(no manifest attribute)'}`);
  }

  // The markers are files, not attributes.
  for (const [name, opts, entry] of [['--full-bleed', { fullBleed: true }, 'ruu_fullbleed'], ['--report-gate', { gate: true }, 'ruu_gate']]) {
    const apk = await build(p, opts, 'release-apk');
    const aab = await build(p, opts, 'release-aab');
    assert.ok(aabFiles(aab).has(`base/assets/${entry}`), `${name}: the bundle has the marker`);
    assert.ok(apkBytes(apk).includes(`assets/${entry}`), `${name}: the APK has the marker`);
    rows.push(`${name.padEnd(16)} marker ${entry} in both`);
  }

  // Signing: the keystore, the alias and a passphrase-protected key.
  const signed = await build(p, { keystorePath: p.enc, keyAlias: 'release', passFile: p.passFile }, 'release-aab');
  assert.ok(aabFiles(signed).has('META-INF/RUU.RSA'), 'the bundle is signed with the encrypted key');
  const signedApk = await build(p, { keystorePath: p.enc, keyAlias: 'release', passFile: p.passFile }, 'release-apk');
  assert.ok(apkBytes(signedApk).includes('APK Sig Block 42'), 'the APK is signed with it');
  rows.push(`${'--keystore'.padEnd(16)} encrypted key + alias: signed JAR and v2 block`);

  // --net-allow refuses the same way in both formats, because the check is in the shared assembly.
  for (const type of ['release-apk', 'release-aab']) {
    assert.throws(() => androidBuildArgs({ appFile: p.appFile, pkg: 'dev.ruu.mx', keystorePath: p.ks, ...stubBuild(p), netAllow: ['api.example.com'], type }),
      /no android\.permission\.INTERNET/, `--net-allow without INTERNET is refused for ${type}`);
  }
  rows.push(`${'--net-allow'.padEnd(16)} refused without INTERNET in both formats`);

  // --type is the one option that selects the format instead of travelling into it: it decides
  // which artifact is written, and the only manifest difference it makes is by design.
  const dbg = await build(p, {}, 'debug-apk');
  const rel = await build(p, {}, 'release-apk');
  const relAab = await build(p, {}, 'release-aab');
  assert.ok(axmlPairs(dbg.outPath).includes('application|debuggable=bool:true'), 'a debug APK is debuggable');
  // The attribute is written either way, so the value is what distinguishes them: -1 for a debug
  // build, 0 for a release one, and the bundle has to agree with the APK of the same type.
  assert.ok(axmlPairs(rel.outPath).includes('application|debuggable=bool:false'), 'a release APK is not debuggable');
  assert.ok(aabManifest(relAab).includes('application|debuggable=bool:false'), 'and neither is the release bundle');
  rows.push(`${'--type'.padEnd(16)} selects the artifact; debuggable follows the type in both formats`);

  // --out decides where the artifact goes, and both formats honour it.
  for (const type of ['release-apk', 'release-aab']) {
    const r = await build(p, {}, type);
    assert.ok(r.outPath.startsWith(p.dir), `--out is honoured for ${type}`);
  }
  rows.push(`${'--out'.padEnd(16)} honoured by both`);
  console.log('\noption matrix\n' + rows.join('\n'));
});
