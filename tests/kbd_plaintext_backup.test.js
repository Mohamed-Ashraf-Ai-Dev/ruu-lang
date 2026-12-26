// The keyboard bridge file must not leave the device, and it must not survive the field.
//
// The defect, recorded 14 December and verified again on 26 December at 783e2f6f: the wrapper writes
// the field's text to kbd_text.txt in the app's files directory on every change (afterTextChanged ->
// kbWrite -> atomicWrite("kbd_text.txt", ...)), with no password branch and nothing deleting it, and
// the build left android:allowBackup at the platform default of true - so that file was Auto Backup
// material. A password typed into a Ruu app was written in the clear, keystroke by keystroke, and
// could follow the user to a new phone.
//
// Two halves are proved here, both on a build machine:
//   1. the manifest the build writes carries allowBackup="false" unless the project asks for true;
//   2. the wrapper deletes kbd_text.txt when the field is hidden or cleared.
//
// What is NOT proved here, and is not claimed: that a device's files directory lacks the file after
// typing. That needs a run, and the probe for it must read the FILE, not the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { walk } from './helpers/axml-read.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
const noBuild = !process.env.RUU_ZIG ? 'no RUU_ZIG in this environment, so no APK can be built' : false;

function project(extra) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-backup-'));
  writeFileSync(join(d, 'main.ruu'), 'fn main() { print("hi"); }\n');
  writeFileSync(join(d, 'ruu.json'), JSON.stringify({
    name: 'ruu_backup_probe', package: 'dev.ruu.backupprobe', version: '1.0.0', versionCode: 1,
    entry: 'main.ruu', minSdk: 24, targetSdk: 35, sign: 'debug', fullscreen: false, ...extra,
  }, null, 2));
  return d;
}

function build(dir) {
  const out = join(dir, 'out');
  mkdirSync(out);
  const r = spawnSync('node', [ruu, 'build', 'android', join(dir, 'main.ruu'), '--type=debug-apk', `--out=${out}`],
    { encoding: 'utf8', timeout: 600000, env: process.env });
  assert.equal(r.status, 0, `build failed:\n${r.stdout}\n${r.stderr}`);
  const apk = join(out, readdirSync(out).find((f) => f.endsWith('-debug.apk')));
  const xml = spawnSync('unzip', ['-p', apk, 'AndroidManifest.xml'], { maxBuffer: 8 << 20 }).stdout;
  const app = walk(xml).find((e) => e.name === 'application');
  const v = app?.attrs?.allowBackup;
  return v === undefined ? 'absent' : (v.raw !== null && v.raw !== undefined ? String(v.raw) : (v.data ? 'true' : 'false'));
}

test('a project that says nothing about backup ships allowBackup="false"', { skip: noBuild }, () => {
  const d = project({});
  assert.equal(build(d), 'false', 'the manifest did not carry allowBackup="false": the keyboard bridge file is backup material again');
  rmSync(d, { recursive: true, force: true });
});

test('a project that asks for backup gets it', { skip: noBuild }, () => {
  const d = project({ allowBackup: true });
  assert.equal(build(d), 'true', 'a project that asked for allowBackup: true did not get it');
  rmSync(d, { recursive: true, force: true });
});

test('the wrapper deletes kbd_text.txt when the field is hidden and when it is cleared', () => {
  assert.match(java, /private void kbForget\(\)/, 'kbForget is missing');
  assert.match(java, /deleteFile\("kbd_text\.txt"\)/, 'nothing deletes kbd_text.txt');
  const hide = java.split('\n').find((l) => l.includes('equals("hide")')) ?? '';
  const clear = java.split('\n').find((l) => l.includes('equals("clear")') && l.includes('kbWrite')) ?? '';
  assert.match(hide, /kbForget\(\)/, 'hide does not forget the text');
  assert.match(clear, /kbForget\(\)/, 'clear does not forget the text');
});
