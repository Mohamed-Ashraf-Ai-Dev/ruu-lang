// What a program that uses call screening actually ships, read back out of the built APK.
//
// The source side of this is easy to get right and useless if wrong: the system binds a
// CallScreeningService by class name, found through the android.telecom.CallScreeningService action,
// and it binds from the telecom process, which is another app - so the service has to be exported
// and protected by BIND_SCREENING_SERVICE. Two of those three were missing when this test was
// written: the manifest writer emitted no intent-filter for services at all, and the entry was
// exported=false. Neither shows in a diff of the source; both show in `aapt2 dump xmltree`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { nothingToCount } from './helpers/cases.js';

const root = new URL('..', import.meta.url).pathname;
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
const aapt2 = (() => {
  if (!sdk || !existsSync(sdk)) return null;
  const found = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'system-images') walk(p); }
      else if (e.name === 'aapt2') found.push(p);
    }
  };
  try { walk(sdk); } catch { }
  found.sort();
  return found.length ? found[found.length - 1] : null;
})();

test('the APK declares the screening service the platform binds', { timeout: 300000, skip: (!aapt2 || !process.env.RUU_ZIG) && 'set ANDROID_HOME and RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-csmanifest-'));
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', 'android', join(root, 'tests/call_screen/main.ruu'),
    '--package=dev.ruu.cstest', '--name=RuuCSTest', '--type=debug-apk', `--out=${d}`], { encoding: 'utf8', env: { ...process.env, ANDROID_HOME: sdk } });
  assert.equal(b.status, 0, `the APK did not build:\n${b.stdout}${b.stderr}`);
  const apk = join(d, 'dev.ruu.cstest-debug.apk');
  assert.ok(statSync(apk).size > 0, 'the build reported success and wrote no APK');
  const dump = spawnSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], { encoding: 'utf8' });
  const xml = String(dump.stdout) + String(dump.stderr);
  assert.match(xml, /E: service/);
  assert.match(xml, /android:name\(0x01010003\)="dev\.ruu\.app0\.RuuCallScreen"/, 'the service is not in the manifest');
  assert.match(xml, /android:permission\(0x01010006\)="android\.permission\.BIND_SCREENING_SERVICE"/, 'the platform binds only a service that requires BIND_SCREENING_SERVICE');
  assert.match(xml, /android:exported\(0x01010010\)=true/, 'the telecom process is another app: a non-exported service can never be bound by it');
  assert.match(xml, /android\.telecom\.CallScreeningService/, 'without the action the system never finds the service');
});
test.after(() => nothingToCount('call_screen_manifest', 'builds one APK and inspects one manifest; there is no collection to iterate'));
