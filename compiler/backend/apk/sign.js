// In-house APK Signature Scheme v2 signer. RSA via node:crypto (available in
// Termux); DER encoding and the signing block are written here, no SDK.
// Layout: [zip entries][APK Signing Block][central directory][EOCD].
import crypto from 'node:crypto';

const ALGO_RSA_PKCS1_SHA256 = 0x0103; // RSASSA-PKCS1-v1_5 with SHA-256 (0x0102 is PSS-SHA512)
const CHUNK = 1 << 20;

function sha256(b) { return crypto.createHash('sha256').update(b).digest(); }
function le32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b; }
function le64(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n), 0); return b; }
function lp(b) { return Buffer.concat([le32(b.length), b]); } // length-prefixed

// content digests per spec: one digest over [entries][CD][EOCD] sections,
// each section chunked at 1MB.
function contentDigests(sections, algo) {
  // apksig: one digest over all sections' chunk digests: 0x5a || le32(totalChunks) || per-chunk(0xa5 || le32(len) || chunk)
  const digests = [];
  for (const s of sections) {
    for (let off = 0; off < s.length; off += CHUNK) {
      const chunk = s.subarray(off, Math.min(off + CHUNK, s.length));
      digests.push(sha256(Buffer.concat([Buffer.from([0xa5]), le32(chunk.length), chunk])));
    }
  }
  const digest = sha256(Buffer.concat([Buffer.from([0x5a]), le32(digests.length), ...digests]));
  return lp(Buffer.concat([le32(algo), lp(digest)])); // record is itself length-prefixed
}

// --- minimal DER ---
function derLen(n) {
  if (n < 128) return Buffer.from([n]);
  const b = [];
  let t = n;
  while (t) { b.unshift(t & 0xff); t >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
}
function der(tag, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]); }
const derSeq = (...p) => der(0x30, ...p);
const derSet = (...p) => der(0x31, ...p);
const derInt = (n) => { const b = Buffer.from([n]); return der(0x02, b); };
const derOid = (bytes) => der(0x06, Buffer.from(bytes));
const derUtf8 = (s) => der(0x0c, Buffer.from(s, 'utf8'));
const derUtc = (s) => der(0x17, Buffer.from(s, 'ascii'));
const derGen = (s) => der(0x18, Buffer.from(s, 'ascii'));
// X.509: UTCTime only covers 1950-2049; later years MUST be GeneralizedTime (YYYYMMDDhhmmssZ)
const derTime = (d) => d.getUTCFullYear() >= 2050 ? derGen(d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z') : derUtc(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z');
const derBitstr = (b) => der(0x03, Buffer.from([0x00]), b);
const derExplicit0 = (b) => der(0xa0, b);
const OID_SHA256_RSA = Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]); // 1.2.840.113549.1.1.11
const OID_CN = Buffer.from([0x55, 0x04, 0x03]); // 2.5.4.3
const derNull = Buffer.from([0x05, 0x00]);

export function makeSelfSignedCert(keyObj, cn) {
  const spki = crypto.createPublicKey(keyObj).export({ format: 'der', type: 'spki' });
  const name = derSeq(derSet(derSeq(derOid(OID_CN), derUtf8(cn))));
  const now = new Date();
  const fmt = (d) => d.toISOString().replace(/[-:T]/g, '').slice(2, 12) + 'Z'; // YYMMDDhhmmssZ
  const later = new Date(now.getTime() + 30 * 365 * 86400000);
  const tbs = derSeq(
    derExplicit0(derInt(2)),                    // version v3
    der(0x02, Buffer.from([0x01])),              // serial 1 (INTEGER, DER-minimal)
    derSeq(derOid(OID_SHA256_RSA), derNull),    // signature algorithm
    name,                                       // issuer
    derSeq(derTime(now), derTime(later)), // validity
    name,                                       // subject
    spki
  );
  const sig = crypto.sign('sha256', tbs, { key: keyObj, padding: crypto.constants.RSA_PKCS1_PADDING });
  return derSeq(tbs, derSeq(derOid(OID_SHA256_RSA), derNull), derBitstr(sig));
}

// zipParts: from zip.js writeZip: {zip, cdStart, cdEnd}. entryEnd == cdStart.
export function signApkV2(zipBuf, cdStart, cdEnd, keyObj, certDer) {
  const entriesBytes = zipBuf.subarray(0, cdStart);
  const cdBytes = zipBuf.subarray(cdStart, cdEnd);
  const eocd = Buffer.from(zipBuf.subarray(cdEnd)); // 22 bytes
  // placeholder block size: compute after building signer; block size depends
  // only on content sizes, which don't depend on the EOCD offset, but the EOCD
  // digest DOES depend on the final cdOffset = cdStart + blockLen. Solve:
  // blockLen is determined by signer value sizes which don't involve EOCD.
  // So: first build digests with cdOffset = cdStart + blockLen after computing blockLen.
  // Chicken-and-egg avoided: blockLen = 8 + (pair records) + 8 + 16; pair sizes
  // depend on cert/sig sizes only. Build with a two-pass approach.
  function buildWith(blockLen) {
    const cdOffset = cdStart + blockLen;
    const eocdPatched = Buffer.from(eocd);
    eocdPatched.writeUInt32LE(cdOffset, 16);
    const digests = lp(contentDigests([entriesBytes, cdBytes, eocdPatched], ALGO_RSA_PKCS1_SHA256));
    const certs = lp(lp(certDer));
    const attrs = lp(Buffer.alloc(0));
    const signedData = lp(Buffer.concat([digests, certs, attrs]));
    return signedData;
  }
  // pass 1: dummy to get sizes
  let signedData = buildWith(0);
  let sig = crypto.sign('sha256', signedData.subarray(4), { key: keyObj, padding: crypto.constants.RSA_PKCS1_PADDING });
  const spki = crypto.createPublicKey(keyObj).export({ format: 'der', type: 'spki' });
  const signatures = lp(lp(Buffer.concat([le32(ALGO_RSA_PKCS1_SHA256), lp(sig)])));
  const signer = lp(Buffer.concat([signedData, signatures, lp(spki)]));
  const v2value = lp(signer);
  const pair = Buffer.concat([le64(4 + v2value.length), le32(0x7109871a), v2value]);
  const blockLen = 8 + pair.length + 8 + 16;
  // pass 2: real digests with the true cdOffset
  signedData = buildWith(0); // spec: EOCD cdOffset in the digest points at the signing block start (as if no block), never the real offset
  sig = crypto.sign('sha256', signedData.subarray(4), { key: keyObj, padding: crypto.constants.RSA_PKCS1_PADDING });
  const signatures2 = lp(lp(Buffer.concat([le32(ALGO_RSA_PKCS1_SHA256), lp(sig)])));
  const signer2 = lp(Buffer.concat([signedData, signatures2, lp(spki)]));
  const v2value2 = lp(signer2);
  const pair2 = Buffer.concat([le64(4 + v2value2.length), le32(0x7109871a), v2value2]);
  const blockLen2 = 8 + pair2.length + 8 + 16;
  if (blockLen2 !== blockLen) throw new Error('signing block size changed between passes');
  const block = Buffer.concat([le64(blockLen - 8), pair2, le64(blockLen - 8), Buffer.from('APK Sig Block 42', 'ascii')]);
  const eocdFinal = Buffer.from(eocd);
  eocdFinal.writeUInt32LE(cdStart + blockLen, 16);
  return Buffer.concat([entriesBytes, block, cdBytes, eocdFinal]);
}

// 2048 is the platform's minimum and the right default for throwaway build keys. An app's own
// long-lived signing key can be asked for larger: `ruu keygen --bits=4096`.
export function generateRsaKey(bits = 2048) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: bits, publicExponent: 0x10001 });
  return privateKey;
}
