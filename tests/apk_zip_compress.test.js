// The APK's zip writer used to store every entry, which is why a 23 MB dictionary produced a 26.8 MB
// APK: nothing in it was deflated, including a classes.dex that compresses 2.2x. It now deflates an
// entry when the caller asks for it and deflating actually saves something, and these tests are the
// rule rather than a description of it:
//
// - a compressible entry is written deflated, and the bytes read back are the bytes that went in;
// - an incompressible entry is written stored, because deflating random bytes makes them bigger;
// - the CRC is over the uncompressed bytes, whichever way the entry was written, or every reader
//   (including Android) rejects the file;
// - asking for both compression and alignment is an error, because alignment only means anything
//   for a stored entry and a silent choice between them is how a loader breaks on a device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeZip } from '../compiler/backend/apk/zip.js';
import { readZip } from '../compiler/backend/apk/project.js';

const TEXT = Buffer.from('the same line of dictionary text, repeated, over and over.\n'.repeat(4000));

test('a compressible entry is deflated and reads back byte for byte', () => {
  const { zip, entries } = writeZip([{ name: 'assets/definitions.ndjson', data: TEXT, compress: true }]);
  const written = entries.find((e) => e.name === 'assets/definitions.ndjson');
  assert.equal(written.method, 8, `expected deflate, got ${written.reason}`);
  assert.ok(written.written < written.stored / 2, `deflate should more than halve this text: ${written.reason}`);
  const got = readZip(zip).get('assets/definitions.ndjson');
  assert.equal(got.length, TEXT.length, 'the uncompressed size is what the reader must see');
  assert.ok(got.equals(TEXT), 'the bytes read back are not the bytes that went in');
});

test('an incompressible entry is stored, not deflated into something bigger', () => {
  const noise = randomBytes(20000);
  const { zip, entries } = writeZip([{ name: 'lib/arm64-v8a/libprogram.so', data: noise, compress: true }]);
  const written = entries.find((e) => e.name === 'lib/arm64-v8a/libprogram.so');
  assert.equal(written.method, 0, `random bytes should stay stored: ${written.reason}`);
  assert.ok(readZip(zip).get('lib/arm64-v8a/libprogram.so').equals(noise));
});

test('an entry the caller does not mark is stored, so nothing changes for a caller that never asked', () => {
  const { entries } = writeZip([{ name: 'assets/note.txt', data: TEXT }]);
  assert.equal(entries[0].method, 0);
  assert.match(entries[0].reason, /stored by the caller/);
});

test('resources.arsc stays stored and aligned, and asking for both is refused', () => {
  const arsc = Buffer.alloc(588, 7);
  const { entries } = writeZip([{ name: 'resources.arsc', data: arsc, align: 4 }]);
  assert.equal(entries[0].method, 0, 'the platform reads the table in place');
  assert.throws(() => writeZip([{ name: 'resources.arsc', data: arsc, align: 4, compress: true }]),
    /asks to be compressed and aligned/);
});

test('a compressed entry is smaller in the file than the bytes it holds', () => {
  const { zip } = writeZip([{ name: 'assets/dictionary.json', data: TEXT, compress: true }]);
  assert.ok(zip.length < TEXT.length, `the zip is ${zip.length} bytes for ${TEXT.length} of text`);
});
