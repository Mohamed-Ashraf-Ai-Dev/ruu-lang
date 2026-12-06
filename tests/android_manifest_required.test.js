// What Android requires of a manifest element, checked on the host instead of on a phone.
//
// Run 47612820049 installed a debug APK and reported "Scheduled service
// ComponentInfo{dev.ruu.bridgedevice/dev.ruu.app0.RuuJobService} does not require
// android.permission.BIND_JOB_SERVICE permission", while the manifest the build wrote plainly
// contained that attribute. The attribute was there and Android could not see it: AXML attributes
// are read through a binary search that needs them in ascending resource-id order, and the service
// wrote android:permission (0x01010006) after android:exported (0x01010010). aapt has always sorted
// them; our writer did not.
//
// So there are two ways to catch this class of failure before a device, and both are here:
//   - the writer's output is read back and every attribute is checked against the id and the order
//     the platform reads it with (the tests below walk the bytes, never the spec);
//   - manifestViolations() states what each element requires, and the build refuses to package a
//     manifest that breaks it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeManifest, JOB_SERVICE, withJobService } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { manifestSpec, manifestPermissions, networkUses, mergeComponents } from '../compiler/backend/apk/build_android.js';
import { manifestViolations } from '../compiler/backend/apk/manifest-attrs.js';
import { walk, resMap } from './helpers/axml-read.mjs';
import { readAabManifest, flatten } from './helpers/aab-manifest.mjs';

const SPEC = {
  pkg: 'dev.ruu.demo', versionCode: 1, versionName: '1.0', label: 'Demo',
  permissions: [], activity: 'dev.ruu.app0.MainActivity',
};
const WORK_SERVICE = { name: 'dev.ruu.app0.WorkService', exported: false, foregroundServiceType: 1 };
const FGS_PERMS = ['android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_DATA_SYNC'];

const els = (buf, name) => walk(buf).filter((e) => e.name === name);

// Every <service> whose name is the JobScheduler service must carry the permission the platform
// checks, with the id PackageParser reads it by.
test('every JobService element requires BIND_JOB_SERVICE', () => {
  const specs = [
    SPEC,                                                     // no services in the spec at all
    { ...SPEC, services: [] },
    { ...SPEC, services: [JOB_SERVICE] },                      // the wrapper's own entry
    { ...SPEC, services: [WORK_SERVICE] },                     // something else, plus the job service
  ];
  for (const spec of specs) {
    const buf = writeManifest(spec);
    const ids = resMap(buf);
    const jobServices = els(buf, 'service').filter((e) => /RuuJobService$/.test(e.attrs.name?.raw ?? ''));
    assert.equal(jobServices.length, 1, `exactly one JobService element for ${JSON.stringify(spec.services ?? null)}`);
    const svc = jobServices[0];
    assert.ok(svc.attrs.permission, 'the service declares android:permission');
    assert.equal(svc.attrs.permission.raw, 'android.permission.BIND_JOB_SERVICE');
    assert.equal(ids[svc.attrs.permission.nameIdx], 0x01010006, 'android:permission, the id the platform reads');
    assert.equal(svc.attrs.exported.raw, null, 'not exported: only the system binds it');
  }
});

test('the AAB manifest carries the same JobService permission', () => {
  const root = readAabManifest(writeManifestPb(SPEC));
  const svc = flatten(root).find((e) => e.name === 'service');
  assert.ok(svc, 'the bundle declares the service');
  const perm = svc.attrs.find((a) => a.name === 'permission');
  assert.ok(perm, 'the bundle declares android:permission on it');
  assert.equal(perm.value, 'android.permission.BIND_JOB_SERVICE');
  assert.equal(perm.resId, 0x01010006);
});

// The bug that cost a device run: right attribute, right id, wrong position in the element.
test('attributes are written in ascending resource-id order, as aapt writes them', () => {
  const spec = {
    ...SPEC,
    permissions: FGS_PERMS,
    services: [WORK_SERVICE, JOB_SERVICE],
    receivers: [{ name: 'dev.ruu.app0.BootReceiver', exported: true, actions: ['android.intent.action.BOOT_COMPLETED'] }],
    links: [{ scheme: 'demo', host: 'open' }],
    queries: ['com.android.settings'],
    allowBackup: false,
    largeHeap: true,
  };
  const buf = writeManifest(spec);
  const ids = resMap(buf);
  for (const e of walk(buf)) {
    // An attribute with no resource id is not an android: attribute at all (the manifest's own
    // `package`), and the platform reads those by name.
    const order = Object.values(e.attrs).map((a) => ids[a.nameIdx]).filter((id) => id !== undefined);
    for (let k = 1; k < order.length; k++) {
      assert.ok(order[k - 1] <= order[k],
        `<${e.name}> writes 0x${order[k - 1].toString(16)} before 0x${order[k].toString(16)}; ` +
        'Android binary-searches attributes and an out-of-order one is invisible');
    }
  }
});

// A permission the build must add because the program reaches for the network.
test('INTERNET follows the program: net:: and android::http both need it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-net-'));
  const mods = (body) => {
    const file = join(dir, `m${Math.random().toString(36).slice(2)}.ruu`);
    writeFileSync(file, body);
    return new Map([['m', { file }]]);
  };
  assert.equal(networkUses(mods('fn main() { print("hi") }')), false, 'a program that never mentions the network');
  assert.equal(networkUses(mods('// net::http_get in a comment is not a call\nfn main() { }')), false, 'comments do not count');
  assert.equal(networkUses(mods('fn main() { match net::http_get("http://example.test") { Ok(t) => { print(t) } Err(e) => { print(e.code) } } }')), true);
  assert.equal(networkUses(mods('fn main() { match android::http_get("http://example.test") { Ok(t) => { print(t) } Err(e) => { print(e.code) } } }')), true);

  const withNet = manifestPermissions([], [], true, () => {});
  assert.ok(withNet.includes('android.permission.INTERNET'), 'INTERNET is added when the program can reach the network');
  assert.deepEqual(manifestPermissions([], [], false, () => {}), [], 'and not otherwise: a calculator asks for nothing');
  assert.deepEqual(manifestPermissions(['android.permission.INTERNET'], [], true, () => {}), ['android.permission.INTERNET'], 'declared twice, kept once');

  const spec = manifestSpec({ pkg: 'dev.ruu.demo', permissions: withNet, network: true });
  const ids = resMap(writeManifest(spec));
  const internet = els(writeManifest(spec), 'uses-permission').find((e) => e.attrs.name?.raw === 'android.permission.INTERNET');
  assert.ok(internet, 'the generated manifest declares INTERNET');
  assert.equal(ids[internet.attrs.name.nameIdx], 0x01010003, 'android:name');
});

// The build gate: what would otherwise be a refusal on a phone is a failed build here.
test('the build refuses a manifest the platform would refuse', () => {
  const bad = (spec) => manifestViolations(manifestSpec({ ...SPEC, ...spec }));

  const noPerm = bad({ services: [{ name: 'dev.ruu.app0.RuuJobService', exported: false }] });
  assert.ok(noPerm.some((m) => /BIND_JOB_SERVICE/.test(m)), 'a JobService without its permission');
  assert.deepEqual(bad({ services: [JOB_SERVICE] }), [], 'the wrapper entry passes');

  const fgs = bad({ services: [WORK_SERVICE], permissions: [] });
  assert.ok(fgs.some((m) => /FOREGROUND_SERVICE/.test(m)), 'a foreground service without its permissions');
  assert.deepEqual(bad({ services: [WORK_SERVICE], permissions: FGS_PERMS }), [], 'with them, it passes');

  assert.ok(bad({ network: true, permissions: [] }).some((m) => /INTERNET/.test(m)), 'the network without INTERNET');
  assert.deepEqual(bad({ network: true, permissions: ['android.permission.INTERNET'] }), []);

  const rc = bad({ receivers: [{ name: 'dev.ruu.app0.BootReceiver', actions: ['android.intent.action.BOOT_COMPLETED'] }] });
  assert.ok(rc.some((m) => /exported/.test(m)), 'a receiver with a filter and no android:exported (API 31)');
  assert.deepEqual(bad({ receivers: [{ name: 'dev.ruu.app0.BootReceiver', exported: true, actions: ['android.intent.action.BOOT_COMPLETED'] }] }), []);
});

// withJobService is what makes the JobService unconditional; a spec that names it without the
// permission must not be able to shadow the correct entry.
test('a service declared without the permission cannot shadow the wrapper entry', () => {
  const spec = manifestSpec({ ...SPEC, services: withJobService([{ name: JOB_SERVICE.name, exported: false }]) });
  const svc = els(writeManifest(spec), 'service').find((e) => e.attrs.name?.raw === JOB_SERVICE.name);
  assert.equal(svc.attrs.permission?.raw, 'android.permission.BIND_JOB_SERVICE');
  assert.ok(manifestViolations({ ...spec, services: [{ name: JOB_SERVICE.name, exported: false }] }).length > 0,
    'and the build gate still catches the hand-written one');
});

// The device lane drives the bridge's net op directly (tools/device-tests-bridge.sh, `req net`), so
// the APK it installs must declare ACCESS_NETWORK_STATE even though the example's own program never
// calls channel::net(). That is a property of the project file the job builds.
test('the bridge-device project declares what the device lane drives', async () => {
  const { readFileSync } = await import('node:fs');
  const cfg = JSON.parse(readFileSync(new URL('../examples/bridge-device/ruu.json', import.meta.url), 'utf8'));
  assert.ok(cfg.permissions.includes('android.permission.ACCESS_NETWORK_STATE'),
    'ConnectivityManager.getActiveNetworkInfo() throws SecurityException without it, which is how the net check failed on the device');
});

// The one class of component no source scan can infer: what the project declares for itself in
// ruu.json. The shadowing bug lived exactly here, so these go through the project file's own parser
// and then the same gate and writer as everything else.
test('a component the project declares itself is written, and held to the same rules', async () => {
  const { parseBesideManifest } = await import('../compiler/backend/apk/project.js');
  const cfg = (extra) => parseBesideManifest(JSON.stringify({ name: 't', package: 'dev.ruu.t', entry: 'main.ruu', ...extra }), 't');

  const proj = cfg({
    services: [{ name: 'dev.ruu.t.SyncService', exported: false, foregroundServiceType: 1 }],
    receivers: [{ name: 'dev.ruu.t.Rx', exported: true, actions: ['android.intent.action.BOOT_COMPLETED'] }],
    permissions: FGS_PERMS,
  });
  const spec = manifestSpec({
    pkg: proj.pkg, permissions: proj.permissions, network: false,
    services: mergeComponents([JOB_SERVICE], proj.services, 'service'),
    receivers: mergeComponents([], proj.receivers, 'receiver'),
  });
  assert.deepEqual(manifestViolations(spec), [], 'a complete declaration passes the gate');

  const buf = writeManifest(spec);
  const ids = resMap(buf);
  const rx = els(buf, 'receiver').find((e) => e.attrs.name?.raw === 'dev.ruu.t.Rx');
  assert.ok(rx, 'the project receiver is in the manifest');
  assert.equal(rx.attrs.exported.data, 0xffffffff, 'exported=true');
  assert.equal(ids[rx.attrs.exported.nameIdx], 0x01010010, 'android:exported');
  const svc = els(buf, 'service').find((e) => e.attrs.name?.raw === 'dev.ruu.t.SyncService');
  assert.ok(svc, 'the project service is in the manifest');
  assert.equal(svc.attrs.foregroundServiceType.data, 1, 'dataSync');
  assert.equal(ids[svc.attrs.foregroundServiceType.nameIdx], 0x01010599, 'android:foregroundServiceType');

  // The same declarations with the required attributes left out are refused, not shipped.
  const missing = cfg({ receivers: [{ name: 'dev.ruu.t.Rx', actions: ['android.intent.action.BOOT_COMPLETED'] }] });
  const bad = manifestSpec({ pkg: missing.pkg, receivers: mergeComponents([], missing.receivers, 'receiver') });
  assert.ok(manifestViolations(bad).some((m) => /exported/.test(m)), 'a filtered receiver without android:exported');

  const fgs = cfg({ services: [{ name: 'dev.ruu.t.SyncService', exported: false, foregroundServiceType: 1 }] });
  const noPerms = manifestSpec({ pkg: fgs.pkg, services: mergeComponents([], fgs.services, 'service') });
  assert.ok(manifestViolations(noPerms).some((m) => /FOREGROUND_SERVICE/.test(m)), 'an FGS without its permissions');
});

test('a project cannot redeclare a component the wrapper owns', () => {
  assert.throws(() => mergeComponents([JOB_SERVICE], [{ name: JOB_SERVICE.name, exported: false }], 'service'),
    /the wrapper also declares/);
  assert.equal(mergeComponents([JOB_SERVICE], [{ name: 'dev.ruu.t.Rx' }], 'service').length, 2, 'a different name is fine');
});
