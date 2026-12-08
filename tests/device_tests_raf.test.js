// The APK Raf device script, run against a fake adb.
//
// The device lane is the only place this app actually runs, and nothing in our sandboxes can boot an
// emulator, so what is proved here is the part that decides whether that lane means anything: that
// the script reads the app's own lines, passes when the app did the work, and fails when it did not.
//
// The three cases this file exists for are the three ways the script's first device run accused a
// working app of being broken - a package list that lagged the install, a surface origin that was not
// zero, and a completion marker that arrived after the grep would have run. Each is a mode of
// tests/fixtures/fake-adb-raf.sh, and each one failed against the script as it was before 624c046d
// and passes against the script as it is. Setting RUU_RAF_SCRIPT points every test below at another
// copy of the script, which is how that was proved: run it against the pre-624c046d file and the
// three cases fail with exactly the sentences the device run printed.
//
// The fixture carries three negative controls - a package that never appears, a scan that finishes
// empty, and a crash after the scan - so the waiting and the reading cannot pass by being lenient.
// The crash case found a fourth defect of the same family while this file was being written: every
// `grep -q` at the end of a pipeline in the script read as a failed check under `set -o pipefail`,
// because grep exits on its first match and the command feeding it takes the SIGPIPE. That is fixed
// in the script, and the three checks it touched are exercised below.
//
// The APK this file installs is built here, not taken from the tree: the assertion needs a file that
// is a zip carrying an AndroidManifest.xml with a digest recorded beside it, and a fixture built in
// the test is a fixture that can live wherever the script lives. The real artifact is the device
// lane's business, not this file's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname;
const script = process.env.RUU_RAF_SCRIPT || join(root, 'tools/device-tests-raf.sh');
const fake = join(root, 'tests/fixtures/fake-adb-raf.sh');

const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// A stored-entry zip holding one AndroidManifest.xml: what the script's "is this a real APK" check
// actually asks for. Built here so the test carries no binary and no branch-only path.
function zipBytes() {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const name = Buffer.from('AndroidManifest.xml', 'utf8');
  const data = Buffer.from('\x03\x00\x08\x00fixture-manifest', 'latin1');
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0x21, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(0x21, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt16LE(0, 30);
  central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34);
  central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38);
  central.writeUInt32LE(0, 42);
  const localBlock = Buffer.concat([local, name, data]);
  const cdBlock = Buffer.concat([central, name]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdBlock.length, 12);
  eocd.writeUInt32LE(localBlock.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localBlock, cdBlock, eocd]);
}

function makeApk(dir, { digest = null } = {}) {
  const apk = join(dir, 'apk-raf-fixture.apk');
  const bytes = zipBytes();
  writeFileSync(apk, bytes);
  const sha = digest ?? createHash('sha256').update(bytes).digest('hex');
  writeFileSync(`${apk}.sha256`, `${sha}  apk-raf-fixture.apk\n`);
  return apk;
}

function run(mode, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), `ruu-raf-${mode}-`));
  dirs.push(dir);
  const out = join(dir, 'evidence');
  mkdirSync(out, { recursive: true });
  const apk = makeApk(dir, opts);
  const r = spawnSync('bash', [script], {
    encoding: 'utf8',
    timeout: 120000,
    cwd: root,
    env: {
      ...process.env,
      ADB: fake,
      FAKE_ADB_STATE: join(dir, 'state'),
      FAKE_MODE: mode,
      FAKE_ADB_APK: apk,
      SHOTS_DIR: out,
      RUU_RAF_APK: apk,
      RUU_RAF_START_S: '10',
      RUU_RAF_WAIT_S: '10',
      RUU_RAF_INSTALL_S: '3',
    },
  });
  const state = (name) => {
    try { return readFileSync(join(dir, 'state', name), 'utf8').trim(); } catch { return ''; }
  };
  return { status: r.status, log: (r.stdout ?? '') + (r.stderr ?? ''), state };
}

test('a device where the app did the work passes every assertion', () => {
  const r = run('good');
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /PASS: apk: the file's sha256 is [0-9a-f]{64}, the value .* records/);
  assert.match(r.log, /PASS: installed: dev\.raf\.apkraf is in the package list/);
  assert.match(r.log, /PASS: calibration: the app's surface is at \(0,0\) on the screen, 1080x2208, logical 736/);
  assert.match(r.log, /PASS: tap: the first row tap landed in the row \(logical y=192, /);
  assert.match(r.log, /PASS: tap: the extract tap landed in the sheet's button row \(logical y=707, /);
  assert.match(r.log, /PASS: list: the app read 228 packages/);
  assert.match(r.log, /PASS: downloads: the extracted file is a real APK \(a zip carrying AndroidManifest\.xml/);
  assert.match(r.log, /== result: \d+ passed, 0 failed/);
  assert.doesNotMatch(r.log, /FAIL/);
});

test('a package list that lags the install by seconds is waited for, not called missing', () => {
  const r = run('lag');
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /PASS: installed: dev\.raf\.apkraf is in the package list/);
  assert.doesNotMatch(r.log, /FAIL: installed/);
  assert.ok(
    Number(r.state('pm_calls')) > 1,
    `the check has to ask again rather than trust one answer; it asked ${r.state('pm_calls') || 0} time(s)`,
  );
});

test('a surface origin below the top of the screen does not turn a tap that landed into one that missed', () => {
  const r = run('origin');
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /PASS: calibration: the app's surface is at \(0,128\) on the screen/);
  assert.match(r.log, /PASS: tap: the first row tap landed in the row \(logical y=192, /);
  assert.match(r.log, /PASS: tap: the extract tap landed in the sheet's button row \(logical y=707, /);
  // The number this used to print: the local y with the origin left in, 704 px / 3 = 234.
  assert.doesNotMatch(r.log, /logical y=234/);
});

test('a done marker that arrives after the start line is waited for', () => {
  const r = run('latemarker');
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /PASS: list: the app read 228 packages/);
  assert.doesNotMatch(r.log, /never finished/);
});

test('a package that never appears still fails, and the message carries the device\'s own line', () => {
  const r = run('nopkg');
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: installed: dev\.raf\.apkraf is not in the package list 3s after an install that reported success/);
  assert.match(r.log, /Start proc 29136:dev\.raf\.apkraf/);
});

test('a scan that finishes with no entries fails', () => {
  const r = run('zeroscan');
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: list: the scan finished with 0 entries/);
});

test('a crash the log carries fails the run, and the message quotes the block', () => {
  const r = run('crash');
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: crash: /);
  assert.match(r.log, /Process: dev\.raf\.apkraf/);
  assert.doesNotMatch(r.log, /PASS: crash: no fatal exception/);
});

test('an APK whose recorded digest is not the file\'s digest is refused, and the run is red', () => {
  const r = run('good', { digest: '0'.repeat(64) });
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: apk: sha256 [0-9a-f]{64} does not match 0{64} in .*; the tree is not carrying the bytes that were built/);
});
