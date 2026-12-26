import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeZip } from '../compiler/backend/apk/zip.js';
import { signApkV2, makeSelfSignedCert, generateRsaKey } from '../compiler/backend/apk/sign.js';
import { apkDigests } from '../compiler/backend/apk/build_android.js';

// An APK's own sha256 is a function of the signing key, so two machines building one commit write
// different bytes for it: the key is per machine by construction (the default keystore is created
// on the first build from a locally generated key). Measured on one tree, one app, one machine: two
// builds with the same keystore were byte-identical, and a build with a fresh keystore changed
// exactly 1,027 bytes, all inside the APK Signing Block. What has to travel between machines is the
// content digest, which covers the entries, the central directory and the EOCD and no signing
// block; and the cert digest, which names the signer and is checked separately. This holds the
// three apart, so a build cannot start reporting one of them under another's name.

// A minimal archive with the same shape the builder writes: entries, then the central directory.
function sampleArchive() {
  const entries = [
    { name: 'AndroidManifest.xml', data: Buffer.from('manifest bytes') },
    { name: 'classes.dex', data: Buffer.alloc(4096, 0x7a) },
    { name: 'lib/arm64-v8a/libprogram.so', data: Buffer.alloc(8192, 0x5c), align: 16384 },
  ];
  return writeZip(entries);
}

function signedWith(archive, cn) {
  const key = generateRsaKey();
  const cert = makeSelfSignedCert(key, cn);
  const apk = signApkV2(archive.zip, archive.cdStart, archive.cdEnd, key, cert);
  return { apk, cert };
}

test('two keys give one content digest, two APK sha256 values and two cert sha256 values', () => {
  const archive = sampleArchive();
  const a = signedWith(archive, 'Ruu Debug A');
  const b = signedWith(archive, 'Ruu Debug B');
  const da = apkDigests(archive.zip, a.apk, a.cert);
  const db = apkDigests(archive.zip, b.apk, b.cert);

  assert.equal(da.contentSha256, db.contentSha256, 'the content digest must not depend on the key that signed the APK');
  assert.notEqual(da.sha256, db.sha256, 'the APK sha256 must change with the signing key, which is the property this exists to state');
  assert.notEqual(da.certSha256, db.certSha256, 'two keys must report two signer identities');
});

test('the content digest is over the unsigned archive and excludes the signing block', () => {
  const archive = sampleArchive();
  const a = signedWith(archive, 'Ruu Debug');
  const d = apkDigests(archive.zip, a.apk, a.cert);

  // Restating the definition here on purpose: if the builder ever folded the signing block into the
  // content digest, this test would still pass on equality above and this line would fail.
  assert.equal(d.contentSha256, createHash('sha256').update(archive.zip).digest('hex'));
  assert.ok(a.apk.length > archive.zip.length, 'the signed APK carries a signing block the content digest does not cover');
  // The signing block sits between the entries and the central directory: the entries prefix is
  // untouched, the block follows it, and the signed APK's EOCD points past the block. That last part
  // is why the digest is taken over the unsigned archive, whose EOCD carries the offset the block
  // moved: hashing the signed bytes with the block cut out would still differ from it.
  const blockLen = a.apk.length - archive.zip.length;
  assert.deepEqual(a.apk.subarray(0, archive.cdStart), archive.zip.subarray(0, archive.cdStart), 'the entries are identical with and without the signature');
  assert.equal(a.apk.subarray(archive.cdStart + blockLen - 16, archive.cdStart + blockLen).toString('latin1'), 'APK Sig Block 42', 'the bytes between the entries and the central directory are the signing block');
  const cd = archive.cdEnd - archive.cdStart;
  assert.deepEqual(a.apk.subarray(archive.cdStart + blockLen, archive.cdStart + blockLen + cd), archive.zip.subarray(archive.cdStart, archive.cdEnd), 'the central directory follows the block unchanged');
  // The EOCD is the one part of the tail that moves: its central-directory offset points past the
  // block in the signed APK. Every other byte of it is the same.
  const signedEocd = a.apk.subarray(archive.cdStart + blockLen + cd);
  const plainEocd = archive.zip.subarray(archive.cdEnd);
  assert.equal(signedEocd.length, plainEocd.length);
  assert.notEqual(signedEocd.readUInt32LE(16), plainEocd.readUInt32LE(16), 'the signed APK EOCD records the shifted central directory offset');
  assert.equal(signedEocd.readUInt32LE(16) - plainEocd.readUInt32LE(16), blockLen, 'and the shift is exactly the signing block');
  assert.deepEqual(Buffer.concat([signedEocd.subarray(0, 16), signedEocd.subarray(20)]), Buffer.concat([plainEocd.subarray(0, 16), plainEocd.subarray(20)]), 'nothing else in the EOCD changes');
});

test('the same key signs two archives of the same entries to the same bytes', () => {
  const key = generateRsaKey();
  const cert = makeSelfSignedCert(key, 'Ruu Debug');
  const one = sampleArchive();
  const two = sampleArchive();
  const apkOne = signApkV2(one.zip, one.cdStart, one.cdEnd, key, cert);
  const apkTwo = signApkV2(two.zip, two.cdStart, two.cdEnd, key, cert);
  assert.deepEqual(apkOne, apkTwo, 'with one key the build is byte-reproducible, so the APK sha256 identifies (tree, toolchain, key)');
  assert.equal(apkDigests(one.zip, apkOne, cert).sha256, apkDigests(two.zip, apkTwo, cert).sha256);
});
