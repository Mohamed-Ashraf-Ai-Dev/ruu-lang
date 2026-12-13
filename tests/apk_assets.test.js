// A project's own files, packaged: `assets/` beside the entry program ships as assets/ in the APK,
// and the check is both directions - a file on disk that did not reach the package is a failure,
// and a packaged name that did not come from disk is a failure. The full APK build needs zig and an
// Android SDK (for the wrapper dex), so the packing logic is tested directly here; the packaged
// result is what apps/dictionary ships and what its workflow builds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectAssets, aabAssetPayload, verifyProjectAssets } from '../compiler/backend/apk/build_android.js';

function fixture() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-assets-'));
  const a = join(d, 'assets');
  mkdirSync(join(a, 'data'), { recursive: true });
  writeFileSync(join(a, 'index.json'), '{"count":2}');
  writeFileSync(join(a, 'data', 'defs.ndjson'), '"a"\n"b"\n');
  return { d, a };
}

test('every file under assets/ becomes an APK entry at the same path', () => {
  const { a } = fixture();
  const got = projectAssets(a).map((e) => ({ name: e.name, size: e.data.length }));
  assert.deepEqual(got, [
    { name: 'assets/data/defs.ndjson', size: 8 },
    { name: 'assets/index.json', size: 11 },
  ]);
});

test('no assets directory is not an error, it is an app with no assets', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-assets-none-'));
  assert.deepEqual(projectAssets(join(d, 'assets')), []);
  assert.deepEqual(verifyProjectAssets([], join(d, 'assets')), { count: 0 });
});

test('both directions: a file that did not reach the package fails', () => {
  const { a } = fixture();
  const all = projectAssets(a);
  const short = all.slice(0, 1); // one file left out
  assert.throws(() => verifyProjectAssets(short, a), /assets\/index\.json is on disk but not in the package/);
});

test('both directions: a packaged asset that is not on disk fails', () => {
  const { a } = fixture();
  const all = projectAssets(a);
  all.push({ name: 'assets/ghost.bin', data: Buffer.from('x') });
  assert.throws(() => verifyProjectAssets(all, a), /assets\/ghost\.bin is in the package but not on disk/);
});

test('the wrapper\'s own asset names are the only exceptions, and they are named', () => {
  const { a } = fixture();
  const all = projectAssets(a);
  // the build's markers are allowed in the package without being on disk
  const withMarker = [...all, { name: 'assets/ruu_gate', data: Buffer.from('gate\n') }];
  assert.deepEqual(verifyProjectAssets(withMarker, a), { count: 2 });
});

test('the AAB writer maps the same files to the base module, and is checked the same way', () => {
  const { a } = fixture();
  const assets = projectAssets(a);
  const payload = aabAssetPayload(assets);
  assert.deepEqual(payload.map((e) => e.name), ['base/assets/data/defs.ndjson', 'base/assets/index.json']);
  // both directions, with the AAB's prefix: this is the check buildAab now runs on its own payload
  assert.deepEqual(verifyProjectAssets(payload, a, 'base/assets/'), { count: 2 });
  // a base module that lost one of them fails rather than shipping a bundle with no data
  assert.throws(() => verifyProjectAssets(payload.slice(0, 1), a, 'base/assets/'),
    /base\/assets\/index\.json is on disk but not in the package/);
  // and one that gained something the project does not have fails too
  assert.throws(() => verifyProjectAssets([...payload, { name: 'base/assets/ghost.bin', data: Buffer.from('x') }], a, 'base/assets/'),
    /base\/assets\/ghost\.bin is in the package but not on disk/);
  // the APK's check must not accept the AAB's names, or the two prefixes would be interchangeable:
  // with the APK prefix, every base/assets/... entry is an extra and every project file is missing
  assert.throws(() => verifyProjectAssets(payload, a),
    /assets\/data\/defs\.ndjson is on disk but not in the package/);
});

test('a project file may not shadow a name the wrapper reads', () => {
  const { a } = fixture();
  writeFileSync(join(a, 'ruu_gate'), 'not a marker');
  assert.throws(() => projectAssets(a), /assets\/ruu_gate collides with a name the wrapper reserves/);
});
