// The PhysLab APK's signing key is pinned in tools/apk-fingerprint.mjs, and the workflow that builds
// the APK runs that tool. This file is what makes the tool a check rather than a sentence: it signs
// an APK here with a key it just made, and proves the tool reads the certificate out of the APK, that
// a different pin fails and prints both fingerprints, and that an APK with no signing block fails
// instead of passing quietly.
//
// Why a synthetic APK and not the real one: the real PhysLab APK is 3.7 MB, it needs zig and the
// android vendor archives to build, and the keystore that signs it lives on the CI runner. None of
// that is needed to prove the parser or the failure path. The real APK is checked where it is built.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRsaKey, makeSelfSignedCert, signApkV2 } from '../compiler/backend/apk/sign.js';
import { writeZip } from '../compiler/backend/apk/zip.js';
import { PIN, formatFingerprint } from '../tools/apk-fingerprint.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-apkfp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const tool = (...args) => spawnSync(process.execPath, ['tools/apk-fingerprint.mjs', ...args], { cwd: root, encoding: 'utf8' });
const out = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}`;

const key = generateRsaKey();
const cert = makeSelfSignedCert(key, 'Ruu Test');
const { zip, cdStart, cdEnd } = writeZip([{ name: 'AndroidManifest.xml', data: Buffer.from('<manifest/>', 'utf8') }]);
const signedApk = join(dir, 'signed.apk');
const unsignedApk = join(dir, 'unsigned.apk');
writeFileSync(signedApk, signApkV2(zip, cdStart, cdEnd, key, cert));
writeFileSync(unsignedApk, zip);
const fingerprint = formatFingerprint(cert);

test('the pin is a whole certificate identity, not a loose number', () => {
  assert.match(PIN.sha256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, `the pinned fingerprint is not 32 colon-separated bytes: ${PIN.sha256}`);
  assert.match(PIN.notBefore, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, `the pinned notBefore is not an ISO instant: ${PIN.notBefore}`);
  assert.match(PIN.subject, /^CN = .+$/, `the pinned subject does not name a CN: ${PIN.subject}`);
});

test('the tool reads the certificate out of the APK and passes it against its own fingerprint', () => {
  const r = tool(`--expect=${fingerprint}`, signedApk);
  assert.equal(r.status, 0, `the tool did not pass an APK signed with the key it was told to expect:\n${out(r)}`);
  assert.match(r.stdout, new RegExp(`PASS ${signedApk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `no PASS line for the APK:\n${r.stdout}`);
  assert.ok(r.stdout.includes(fingerprint), `the report does not print the fingerprint it read:\n${r.stdout}`);
  assert.ok(r.stdout.includes('CN = Ruu Test'), `the report does not name the certificate's subject:\n${r.stdout}`);
});

test('a different pin fails, and the message carries BOTH fingerprints', () => {
  const r = tool(`--expect=${PIN.sha256}`, signedApk);
  assert.equal(r.status, 1, `the tool passed an APK signed by a key that is not the pin:\n${out(r)}`);
  assert.ok(r.stdout.includes(PIN.sha256), `the failure does not print the expected fingerprint:\n${r.stdout}`);
  assert.ok(r.stdout.includes(fingerprint), `the failure does not print the actual fingerprint:\n${r.stdout}`);
  assert.match(r.stdout, /INSTALL_FAILED_UPDATE_INCOMPATIBLE/, `the failure does not say what the mismatch costs:\n${r.stdout}`);
});

test('an APK with no signing block fails instead of passing quietly', () => {
  const r = tool(`--expect=${fingerprint}`, unsignedApk);
  assert.equal(r.status, 1, `an unsigned APK passed the pin check:\n${out(r)}`);
  assert.match(r.stdout, /no APK signing block/, `the failure does not say the APK is unsigned:\n${r.stdout}`);
});

test('a path that was never built fails, so a renamed output cannot look like a pass', () => {
  const r = tool(`--expect=${fingerprint}`, join(dir, 'not-built.apk'));
  assert.equal(r.status, 1, `a missing APK passed:\n${out(r)}`);
  assert.match(r.stdout, /does not exist/, `the failure does not say the file is missing:\n${r.stdout}`);
});

test('no APK at all is a usage error, not a pass', () => {
  const r = tool();
  assert.equal(r.status, 2, `the tool exited ${r.status} with no APK to check:\n${out(r)}`);
  assert.match(out(r), /no APK given/, `the usage error does not say what is wrong:\n${out(r)}`);
});
