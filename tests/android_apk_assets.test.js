// A PROJECT'S OWN assets/ DIRECTORY SHIPS IN THE APK.
//
// Until this existed the package carried two build-time markers and nothing else, so a model, a
// font or any other data file had to be pushed into the app's files directory by hand after
// install - which is why "the model runs on your phone" was not true of the APK alone. The walk is
// recursive, the names are the project's, and the entries are STORED: a stored entry's payload sits
// at a fixed offset, which is what makes asset::read_range's seek work, so an "optimisation" that
// deflated a 19 MB model would break the read path on a phone with no obvious cause.
//
// This test builds a real APK, reads its central directory back, asserts the entries are there and
// stored, then extracts them and reads one through the same stand-in bridge
// tests/android_asset.test.js uses. So the bytes asserted at the end are the bytes that were in the
// package, not the bytes that went into the build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = process.env.RUU_ZIG;
const skip = !zig ? 'no zig to build an APK' : false;

// ---- a zip reader, only as much as this test needs: the central directory, then one payload ----
function zipEntries(buf) {
  // End of central directory: the last 22 bytes plus any archive comment.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 65535; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'no end-of-central-directory record: this is not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50, `central directory entry ${i} has the wrong signature`);
    const method = buf.readUInt16LE(at + 10);
    const csize = buf.readUInt32LE(at + 20);
    const usize = buf.readUInt32LE(at + 24);
    const nlen = buf.readUInt16LE(at + 28);
    const xlen = buf.readUInt16LE(at + 30);
    const clen = buf.readUInt16LE(at + 32);
    const lho = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nlen);
    out.push({ name, method, csize, usize, lho });
    at += 46 + nlen + xlen + clen;
  }
  return out;
}

function zipPayload(buf, e) {
  assert.equal(buf.readUInt32LE(e.lho), 0x04034b50, `local header for ${e.name} has the wrong signature`);
  const nlen = buf.readUInt16LE(e.lho + 26);
  const xlen = buf.readUInt16LE(e.lho + 28);
  const start = e.lho + 30 + nlen + xlen;
  return buf.subarray(start, start + e.csize);
}

test('a project assets/ directory is packaged, stored, and reads back through the bridge', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-apk-assets-'));
  // The bridge's locked.bin fixture leaves a directory at mode 0555, so the cleanup has to open it
  // again before it can be removed. A test that passes and then fails in its own teardown is a test
  // that reports the wrong thing.
  test.after?.(() => { const ro = join(dir, 'appdir', 'ro'); if (existsSync(ro)) chmodSync(ro, 0o755); rmSync(dir, { recursive: true, force: true }); });
  const proj = join(dir, 'proj');
  mkdirSync(join(proj, 'assets', 'fonts'), { recursive: true });
  writeFileSync(join(proj, 'main.ruu'), 'fn main() {\n  print("assets project");\n}\n');
  writeFileSync(join(proj, 'assets', 'hello.txt'), 'hello, world');
  writeFileSync(join(proj, 'assets', 'fonts', 'face.bin'), 'TTF!');
  // a stand-in for a model: large enough that its entry size is unambiguous in the table
  const model = Buffer.alloc(256 * 1024);
  for (let i = 0; i < model.length; i++) model[i] = (i * 7 + 3) & 0xff;
  writeFileSync(join(proj, 'assets', 'model.bin'), model);

  const out = join(dir, 'apk');
  const b = spawnSync('node', ['bin/ruu.js', 'build', 'android', join(proj, 'main.ruu'),
    '--package=dev.ruu.assets', '--name=Ruu Assets', `--out=${out}`], { cwd: root, encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, `${b.stdout ?? ''}\n${b.stderr ?? ''}`);
  const apkName = readdirSync(out).find((f) => f.endsWith('.apk'));
  assert.ok(apkName, `no APK in ${out}: ${readdirSync(out).join(', ')}`);
  const apkPath = join(out, apkName);
  const buf = readFileSync(apkPath);
  const entries = zipEntries(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));

  for (const want of ['assets/hello.txt', 'assets/fonts/face.bin', 'assets/model.bin']) {
    assert.ok(byName.has(want), `${want} is not in the APK; entries are ${entries.map((e) => e.name).join(', ')}`);
    assert.equal(byName.get(want).method, 0, `${want} is not STORED: a deflated entry breaks asset::read_range's seek, and the failure on a phone has no obvious cause`);
  }
  assert.equal(byName.get('assets/hello.txt').usize, 12);
  assert.equal(byName.get('assets/model.bin').usize, model.length);
  // stored means the payload is the file, byte for byte, at a fixed offset
  assert.deepEqual(zipPayload(buf, byName.get('assets/hello.txt')), Buffer.from('hello, world'));
  assert.deepEqual(zipPayload(buf, byName.get('assets/model.bin')), model);

  // AND READ IT BACK THROUGH THE BRIDGE the app actually uses: extract what the package carries,
  // then run asset::read against a stand-in for the wrapper that serves that directory.
  const app = join(dir, 'appdir');
  mkdirSync(join(app, 'assets', 'fonts'), { recursive: true });
  for (const e of entries) {
    if (!e.name.startsWith('assets/')) continue;
    const rel = e.name.slice('assets/'.length);
    writeFileSync(join(app, 'assets', rel), zipPayload(buf, e));
  }
  const fake = join(root, 'tests/android_asset/fake_asset.js');
  const src = join(root, 'tests/android_asset/asset_check.ruu');
  const outText = await new Promise((res) => {
    const fw = spawn('node', [fake, app]);
    let acc = '';
    setTimeout(() => {
      const p = spawn('node', ['bin/ruu.js', 'run', src, '--cap=env', '--fs-open'], { cwd: root, env: { ...process.env, GFX_DIR: app } });
      p.stdout.on('data', (x) => { acc += x; });
      p.stderr.on('data', (x) => { acc += x; });
      p.on('close', () => { fw.kill(); res(acc); });
      setTimeout(() => { p.kill(); fw.kill(); res(acc); }, 60000);
    }, 400);
  });
  assert.match(outText, /whole hello, world/, outText);
  assert.match(outText, /range world/, outText);
});

test('a project asset whose name is a build-time marker is refused, not silently doubled', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-apk-assets-collide-'));
  const proj = join(dir, 'proj');
  mkdirSync(join(proj, 'assets'), { recursive: true });
  writeFileSync(join(proj, 'main.ruu'), 'fn main() {\n  print("collide");\n}\n');
  writeFileSync(join(proj, 'assets', 'ruu_gate'), 'mine\n');
  const out = join(dir, 'apk');
  const b = spawnSync('node', ['bin/ruu.js', 'build', 'android', join(proj, 'main.ruu'),
    '--package=dev.ruu.assets2', '--name=Ruu Assets 2', '--report-gate', `--out=${out}`], { cwd: root, encoding: 'utf8', env: process.env });
  const all = `${b.stdout ?? ''}${b.stderr ?? ''}`;
  assert.notEqual(b.status, 0, `the build must refuse a duplicated asset name, it exited 0:\n${all}`);
  assert.match(all, /assets\/ name collision/, all);
  rmSync(dir, { recursive: true, force: true });
});
