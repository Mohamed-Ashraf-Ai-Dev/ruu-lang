// The PhysLab APK has to be signed by one key. Android refuses an update signed by a different one
// (INSTALL_FAILED_UPDATE_INCOMPATIBLE), and the old app must be uninstalled before the new one will
// install, which throws its data away. That property was checked by hand once and never again, so
// this tool checks it.
//
// It reads the certificate out of the APK's v2 signature block - the certificate the installer will
// actually see, not a copy of a keystore - hashes it the way apksigner and Android do, and compares
// it with the pin below. A rotation is therefore a visible edit to this file, not a mystery.
//
// THE PIN, and where it was read: the APK built by PhysLab APK run 51109229227 (2026-12-22, artifact
// PhysLab-apk, signed with the cached keystore). `openssl x509 -inform der -fingerprint -sha256
// -dates` on the certificate extracted from that APK agrees with every value here, byte for byte.
//   SHA-256   E4:95:66:84:B4:93:BC:0F:B7:0A:82:81:1E:AF:B7:BA:00:5A:97:EB:6D:4D:88:E0:CE:3F:6C:FD:EF:4B:E7:21
//   subject   CN = Ruu Debug
//   notBefore 2026-12-03T23:18:54Z      notAfter 2056-11-25T23:18:54Z
//
// Usage: node tools/apk-fingerprint.mjs <apk>... [--expect=<sha256>] [--expect-not-before=<iso>]
// Exit 0 when every APK carries the pinned certificate, 1 when one does not or carries none, 2 on a
// usage error. Every failure prints BOTH fingerprints: "mismatch" without both values is a hunt.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

export const PIN = {
  sha256: 'E4:95:66:84:B4:93:BC:0F:B7:0A:82:81:1E:AF:B7:BA:00:5A:97:EB:6D:4D:88:E0:CE:3F:6C:FD:EF:4B:E7:21',
  subject: 'CN = Ruu Debug',
  notBefore: '2026-12-03T23:18:54Z',
  notAfter: '2056-11-25T23:18:54Z',
};

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function formatFingerprint(der) {
  const h = createHash('sha256').update(der).digest('hex').toUpperCase();
  return h.match(/../g).join(':');
}

// --- the APK signing block ---------------------------------------------------
// Layout: [entries][APK Signing Block][central directory][EOCD]. The block sits immediately before
// the central directory and ends with the 16-byte magic; its first 8 bytes and the 8 bytes before
// the magic are the same size field, and that size counts everything after the first field.
function readLE32(b, o) { return b.readUInt32LE(o); }
function readLE64(b, o) { return Number(b.readBigUInt64LE(o)); }

function endOfCentralDirectory(buf) {
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) return i;
  }
  throw new Error('not a zip: no end-of-central-directory record');
}

// Returns { blocks: {id: Buffer}, schemes: string[] }
export function signingBlocks(buf) {
  const eocd = endOfCentralDirectory(buf);
  const cdOff = readLE32(buf, eocd + 16);
  const magic = 'APK Sig Block 42';
  const at = cdOff - 16;
  if (cdOff < 32 || at < 0 || buf.toString('latin1', at, cdOff) !== magic) {
    throw new Error('no APK signing block: this APK is unsigned, or signed with the v1 (JAR) scheme only');
  }
  const size = readLE64(buf, cdOff - 24);
  const start = cdOff - size - 8;
  if (start < 0) throw new Error(`the APK signing block claims ${size} bytes, which runs off the start of the file`);
  const end = cdOff - 24;
  const blocks = {};
  for (let p = start + 8; p < end;) {
    const len = readLE64(buf, p);
    if (len < 4 || p + 8 + len > end) throw new Error(`malformed signing block pair at ${p} (length ${len})`);
    const id = readLE32(buf, p + 8);
    blocks[id] = buf.subarray(p + 12, p + 8 + len);
    p += 8 + len;
  }
  const names = { 0x7109871a: 'v2', 0x1b93ad61: 'v3', 0xf05368c0: 'v3.1' };
  const schemes = Object.keys(blocks).map(Number).map((k) => names[k] ?? `0x${k.toString(16)}`);
  return { blocks, schemes };
}

// The first signer's first certificate, DER, exactly as the installer reads it.
export function certificateOf(buf) {
  const { blocks, schemes } = signingBlocks(buf);
  const v2 = blocks[0x7109871a];
  if (!v2) {
    throw new Error(`the APK carries no v2 signature block (blocks present: ${schemes.join(', ') || 'none'}), so there is no certificate to compare`);
  }
  let o = 0;
  const seqLen = readLE32(v2, o); o += 4;
  const seqEnd = o + seqLen;
  if (seqEnd > v2.length) throw new Error('malformed v2 block: the signer sequence runs past the block');
  const signerLen = readLE32(v2, o); o += 4;
  if (signerLen === 0) throw new Error('malformed v2 block: it holds no signer');
  const sdLen = readLE32(v2, o); o += 4;
  const sd = v2.subarray(o, o + sdLen);
  if (sd.length !== sdLen) throw new Error('malformed v2 block: the signed-data section runs past the signer');
  let q = 0;
  const digestsLen = readLE32(sd, q); q += 4 + digestsLen;
  const certsLen = readLE32(sd, q); q += 4;
  const certsEnd = q + certsLen;
  if (certsEnd > sd.length) throw new Error('malformed v2 block: the certificate list runs past the signed data');
  if (certsLen === 0) throw new Error('the v2 signer carries no certificate');
  const n = readLE32(sd, q); q += 4;
  const der = sd.subarray(q, q + n);
  if (der.length !== n) throw new Error('malformed v2 block: the certificate runs past the list');
  return { der, scheme: 'v2', signers: 1 };
}

// --- just enough X.509 to say WHICH certificate this is ----------------------
function tlv(b, off) {
  const tag = b[off];
  let len = b[off + 1];
  let p = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p + i];
    p += n;
  }
  return { tag, body: p, len, end: p + len };
}
function kids(b, t) {
  const out = [];
  for (let p = t.body; p < t.end;) { const c = tlv(b, p); out.push(c); p = c.end; }
  return out;
}
function text(b, t) { return b.toString('utf8', t.body, t.end); }

function parseTime(b, t) {
  const s = b.toString('latin1', t.body, t.end);
  const m = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  if (!m) throw new Error(`unreadable certificate time "${s}"`);
  const year = m[1].length === 2 ? (Number(m[1]) >= 50 ? 1900 + Number(m[1]) : 2000 + Number(m[1])) : Number(m[1]);
  return `${year}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
}

export function describeCertificate(der) {
  const cert = tlv(der, 0);
  if (cert.tag !== 0x30) throw new Error('the certificate is not a DER SEQUENCE');
  const parts = kids(der, cert);
  const tbs = parts[0];
  const fields = kids(der, tbs);
  // version [0] is optional; without it the first field is the serial
  const i = fields[0].tag === 0xa0 ? 1 : 0;
  const validity = fields[i + 3];
  const subject = fields[i + 4];
  const times = kids(der, validity);
  const notBefore = parseTime(der, times[0]);
  const notAfter = parseTime(der, times[1]);
  let cn = null;
  for (const rdn of kids(der, subject)) {
    for (const atv of kids(der, rdn)) {
      const kv = kids(der, atv);
      if (kv.length === 2 && kv[0].tag === 0x06 && der.toString('hex', kv[0].body, kv[0].end) === '550403') cn = text(der, kv[1]);
    }
  }
  return { subject: cn === null ? null : `CN = ${cn}`, notBefore, notAfter };
}

export function readApk(buf) {
  const { der } = certificateOf(buf);
  const d = describeCertificate(der);
  return { sha256: formatFingerprint(der), ...d };
}

// --- cli ---------------------------------------------------------------------
function usage(msg) {
  if (msg) console.error(`apk-fingerprint: ${msg}`);
  console.error('usage: node tools/apk-fingerprint.mjs <apk>... [--expect=<sha256>] [--expect-not-before=<iso>]');
  process.exit(2);
}

function main(argv) {
  const files = [];
  let expect = PIN.sha256;
  let expectNotBefore = PIN.notBefore;
  let expectGiven = false;
  let notBeforeGiven = false;
  for (const a of argv) {
    if (a.startsWith('--expect=')) { expect = a.slice(9).trim().toUpperCase(); expectGiven = true; }
    else if (a.startsWith('--expect-not-before=')) { expectNotBefore = a.slice(20).trim(); notBeforeGiven = true; }
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else files.push(a);
  }
  // A fingerprint given on the command line IS the identity being asked about, so the pin's notBefore
  // does not apply to it: a caller checking some other certificate would otherwise be failed by a
  // date that belongs to a different key. The pin's own notBefore is enforced when the pin is used.
  if (expectGiven && !notBeforeGiven) expectNotBefore = null;
  if (!files.length) usage('no APK given, so there is nothing to check');
  if (!FINGERPRINT.test(expect)) usage(`--expect is not a SHA-256 fingerprint: ${expect}`);
  let bad = 0;
  for (const f of files) {
    if (!existsSync(f)) { console.log(`apk-fingerprint: FAIL ${f}\n  the file does not exist, so the APK this step expected to check was not built`); bad++; continue; }
    let got;
    try { got = readApk(readFileSync(f)); } catch (e) {
      console.log(`apk-fingerprint: FAIL ${f}\n  ${e.message}`);
      bad++;
      continue;
    }
    const lines = [
      `  subject   ${got.subject ?? '(no CN)'}`,
      `  validity  ${got.notBefore} .. ${got.notAfter}`,
      `  sha256    ${got.sha256}`,
      `  expected  ${expect}`,
    ];
    const fpOk = got.sha256 === expect;
    const nbOk = expectNotBefore === null || got.notBefore === expectNotBefore;
    if (fpOk && nbOk) {
      console.log([`apk-fingerprint: PASS ${f}`, ...lines].join('\n'));
      continue;
    }
    bad++;
    console.log([`apk-fingerprint: FAIL ${f}`, ...lines,
      fpOk ? '' : `  the APK is signed by a DIFFERENT key than the pin: the phone will refuse to install it over an app signed with the pinned key (INSTALL_FAILED_UPDATE_INCOMPATIBLE) until that app is uninstalled, which discards its data. If the key really was rotated, edit the pin in tools/apk-fingerprint.mjs and record the new notBefore beside it.`,
      nbOk ? '' : `  the certificate's notBefore is ${got.notBefore}, and the pin says ${expectNotBefore}`,
    ].filter(Boolean).join('\n'));
  }
  if (bad) {
    console.log(`apk-fingerprint: ${bad} of ${files.length} APK(s) failed the pin`);
    process.exit(1);
  }
  console.log(`apk-fingerprint: ${files.length} APK(s) signed with the pinned key`);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
