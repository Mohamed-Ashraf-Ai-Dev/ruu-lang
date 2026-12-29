// An independent reader for a .zp archive: node's own zlib inflates what zpack's miniz wrote,
// and node's own sha256 hashes the result. Nothing here shares code with the Ruu program, so a
// green run says the archive is real deflate with real digests, not that zpack agrees with itself.
//
//   node apps/zpack/oracle.mjs <archive.zp>
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const path = process.argv[2];
if (!path) {
  console.error('usage: node oracle.mjs <archive.zp>');
  process.exit(2);
}
const buf = readFileSync(path);
const sha = (b) => createHash('sha256').update(b).digest('hex');

const magic = buf.subarray(0, 4).toString('latin1');
if (magic !== 'ZPK1') {
  console.error(`oracle: not a ZPK1 archive (magic ${JSON.stringify(magic)})`);
  process.exit(1);
}
let at = 4;
const count = buf.readUInt32LE(at);
at += 4;
console.log(`oracle: ${count} records, ${buf.length} bytes, archive sha256 ${sha(buf)}`);

let raw = 0;
let packed = 0;
let bad = 0;
for (let i = 0; i < count; i++) {
  if (at + 2 > buf.length) {
    console.error(`oracle: record ${i} starts past the end`);
    process.exit(1);
  }
  const nameLen = buf.readUInt16LE(at);
  at += 2;
  const name = buf.subarray(at, at + nameLen).toString('utf8');
  at += nameLen;
  const method = buf[at];
  at += 1;
  const rawLen = Number(buf.readBigUInt64LE(at));
  at += 8;
  const packedLen = Number(buf.readBigUInt64LE(at));
  at += 8;
  const digest = buf.subarray(at, at + 32).toString('hex');
  at += 32;
  const data = buf.subarray(at, at + packedLen);
  at += packedLen;
  const out = method === 1 ? inflateRawSync(data) : data;
  const ok = method <= 1 && out.length === rawLen && sha(out) === digest;
  if (!ok) bad += 1;
  raw += rawLen;
  packed += packedLen;
  console.log(`  ${ok ? 'ok ' : 'BAD'} ${name} method=${method} ${rawLen} bytes, node inflated ${out.length}`);
}
if (at !== buf.length) {
  console.error(`oracle: ${buf.length - at} bytes after the last record`);
  process.exit(1);
}
console.log(`oracle: raw ${raw}, packed ${packed}, ${bad} bad`);
process.exit(bad === 0 ? 0 : 1);
