// The generated AndroidManifest, read back from the bytes a build produces: rotation without a
// restart, deep links, the <queries> element and the JobScheduler service.
//
// The resource ids matter as much as the values. PackageParser reads a manifest attribute through
// Resources.obtainAttributes, which matches on the attribute's *resource id* from the AXML resource
// map - not on its name. A wrong id is therefore a silently ignored attribute: that is how
// android:screenOrientation spent months writing privateImeOptions. So every test here checks the id
// in the resource map as well as the value on the element.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeManifest, CONFIG_CHANGES_ROTATION, JOB_SERVICE } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { parseLink, parseLinks, parseQueries } from '../compiler/backend/apk/build_android.js';
import { walk, readPool } from './helpers/axml-read.mjs';

const SPEC = {
  pkg: 'dev.ruu.demo', versionCode: 1, versionName: '1.0', label: 'Demo',
  permissions: [], activity: 'dev.ruu.app0.MainActivity',
};

// name -> resource id, from the AXML resource map chunk (0x0180), which is what the platform reads.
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
const el = (els, name) => els.find((e) => e.name === name);
const all = (els, name) => els.filter((e) => e.name === name);

test('rotation is handled by the activity, not by restarting the program', () => {
  const buf = writeManifest(SPEC);
  const els = walk(buf);
  const act = el(els, 'activity');
  assert.ok(act, 'the manifest has an activity');
  // orientation|keyboardHidden|screenLayout|screenSize|smallestScreenSize, from ActivityInfo.
  assert.equal(act.attrs.configChanges.data, 0xDA0);
  assert.equal(act.attrs.configChanges.data, CONFIG_CHANGES_ROTATION);
  assert.equal(resIds(buf).configChanges, 0x0101001f, 'the platform reads configChanges by this id');
});

test('screenOrientation uses the framework id, not privateImeOptions', () => {
  const buf = writeManifest({ ...SPEC, orientation: 'portrait' });
  const act = el(walk(buf), 'activity');
  assert.equal(act.attrs.screenOrientation.data, 1, 'portrait is 1');
  const ids = resIds(buf);
  assert.equal(ids.screenOrientation, 0x0101001e);
  assert.notEqual(ids.screenOrientation, 0x01010227, '0x01010227 is privateImeOptions; orientation never worked with it');
  const land = el(walk(writeManifest({ ...SPEC, orientation: 'landscape' })), 'activity');
  assert.equal(land.attrs.screenOrientation.data, 0);
});

test('a deep link is one VIEW filter with DEFAULT, BROWSABLE and the data element, on a singleTop activity', () => {
  const buf = writeManifest({ ...SPEC, launchMode: 1, links: [{ scheme: 'myapp', host: 'open', pathPrefix: '/detail' }] });
  const els = walk(buf);
  const act = el(els, 'activity');
  assert.equal(act.attrs.launchMode.data, 1, 'singleTop, so a link reaches the running app through onNewIntent');
  assert.equal(resIds(buf).launchMode, 0x0101001d);
  // Document order: the launcher filter first, then the VIEW filter.
  const filters = all(els, 'intent-filter');
  assert.equal(filters.length, 2);
  const start = els.findIndex((e, i) => e.name === 'intent-filter' && els[i + 1]?.name === 'action'
    && els[i + 1].attrs.name.raw === 'android.intent.action.VIEW');
  assert.ok(start >= 0, 'a VIEW filter exists');
  const seq = els.slice(start, start + 5).map((e) => e.name);
  assert.deepEqual(seq, ['intent-filter', 'action', 'category', 'category', 'data']);
  const cats = [els[start + 2].attrs.name.raw, els[start + 3].attrs.name.raw];
  assert.deepEqual(cats, ['android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE']);
  const data = els[start + 4].attrs;
  assert.equal(data.scheme.raw, 'myapp');
  assert.equal(data.host.raw, 'open');
  assert.equal(data.pathPrefix.raw, '/detail');
  const ids = resIds(buf);
  assert.equal(ids.scheme, 0x01010027);
  assert.equal(ids.host, 0x01010028);
  assert.equal(ids.pathPrefix, 0x0101002b);
});

test('no links means no VIEW filter and no launchMode', () => {
  const els = walk(writeManifest(SPEC));
  assert.equal(all(els, 'intent-filter').length, 1);
  assert.equal(el(els, 'data'), undefined);
  assert.equal(el(els, 'activity').attrs.launchMode, undefined);
});

test('a scheme with no host is a scheme-only filter', () => {
  const els = walk(writeManifest({ ...SPEC, launchMode: 1, links: [{ scheme: 'myapp' }] }));
  const data = el(els, 'data');
  assert.equal(data.attrs.scheme.raw, 'myapp');
  assert.equal(data.attrs.host, undefined);
});

test('<queries> lists exactly the packages the app declared', () => {
  const els = walk(writeManifest({ ...SPEC, queries: ['com.whatsapp', 'com.android.settings'] }));
  const q = el(els, 'queries');
  assert.ok(q, 'the queries element is emitted');
  const pkgs = els.filter((e) => e.name === 'package' && e.attrs.name);
  assert.deepEqual(pkgs.map((e) => e.attrs.name.raw), ['com.whatsapp', 'com.android.settings']);
  // It must sit before <application>: package visibility is read from the manifest as a whole, but
  // aapt2 writes it there and some tooling assumes it.
  assert.ok(els.findIndex((e) => e.name === 'queries') < els.findIndex((e) => e.name === 'application'));
  // No declaration, no element.
  assert.equal(el(walk(writeManifest(SPEC)), 'queries'), undefined);
});

test('the JobScheduler service is in every manifest, with BIND_JOB_SERVICE', () => {
  const buf = writeManifest(SPEC);
  const svc = all(walk(buf), 'service').find((e) => e.attrs.name.raw === JOB_SERVICE.name);
  assert.ok(svc, 'RuuJobService is declared even for an app that schedules nothing');
  assert.equal(svc.attrs.name.raw, 'dev.ruu.app0.RuuJobService', 'the wrapper package, never the app package');
  assert.equal(svc.attrs.exported.data, 0);
  assert.equal(svc.attrs.permission.raw, 'android.permission.BIND_JOB_SERVICE');
  assert.equal(resIds(buf).permission, 0x01010006);
  // A service the app does need (the foreground service) is declared beside it, unchanged.
  const withWork = walk(writeManifest({ ...SPEC, services: [{ name: 'dev.ruu.app0.WorkService', exported: false, foregroundServiceType: 1 }] }));
  const names = all(withWork, 'service').map((e) => e.attrs.name.raw);
  assert.deepEqual(names, ['dev.ruu.app0.WorkService', 'dev.ruu.app0.RuuJobService']);
  assert.equal(all(withWork, 'service')[0].attrs.foregroundServiceType.data, 1);
});

test('link specs: what is accepted, and what is refused by name', () => {
  assert.deepEqual(parseLink('myapp://open/detail'), { scheme: 'myapp', host: 'open', pathPrefix: '/detail' });
  assert.deepEqual(parseLink('myapp:'), { scheme: 'myapp', host: undefined, pathPrefix: undefined });
  assert.deepEqual(parseLink('MyApp://Open'), { scheme: 'myapp', host: 'Open', pathPrefix: undefined });
  assert.deepEqual(parseLinks(['a1://x,b2://y']), [{ scheme: 'a1', host: 'x', pathPrefix: undefined }, { scheme: 'b2', host: 'y', pathPrefix: undefined }]);
  assert.throws(() => parseLink('https://example.com'), /cannot claim http or https/);
  assert.throws(() => parseLink('http://example.com'), /cannot claim http or https/);
  assert.throws(() => parseLink('a://x'), /too short/);
  assert.throws(() => parseLink('not a link'), /is not a link/);
  assert.throws(() => parseLink('myapp://bad host'), /is not a link|not a host name/);
});

test('query specs: package names only, comma separated', () => {
  assert.deepEqual(parseQueries(['com.whatsapp,com.android.settings', 'com.whatsapp']), ['com.whatsapp', 'com.android.settings']);
  assert.deepEqual(parseQueries([]), []);
  assert.throws(() => parseQueries(['whatsapp']), /not a package name/);
  assert.throws(() => parseQueries(['com.whatsapp; rm -rf']), /not a package name/);
});

test('the AAB manifest carries the same rotation, link, queries and job-service entries', () => {
  const pb = writeManifestPb({
    ...SPEC, configChanges: CONFIG_CHANGES_ROTATION, launchMode: 1, orientation: 'portrait',
    links: [{ scheme: 'myapp', host: 'open' }], queries: ['com.whatsapp'],
  });
  for (const s of ['configChanges', 'launchMode', 'queries', 'package', 'data', 'scheme',
    'android.intent.action.VIEW', 'android.intent.category.BROWSABLE', 'com.whatsapp',
    JOB_SERVICE.name, 'android.permission.BIND_JOB_SERVICE', 'permission']) {
    assert.ok(pb.includes(Buffer.from(s, 'utf8')), `the proto manifest mentions ${s}`);
  }
  // The attribute id the platform matches on travels with the name.
  const varint = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return Buffer.from(out); };
  assert.ok(pb.includes(varint(0x0101001f)), 'configChanges carries its resource id');
  assert.ok(pb.includes(varint(0x0101001e)), 'screenOrientation carries its resource id');
});
