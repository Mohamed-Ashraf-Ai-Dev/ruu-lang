// JAR v1 signing for AABs: MANIFEST.MF + CERT.SF + CERT.RSA (PKCS#7 SignedData, RSA-SHA256).
// Verified externally with `jarsigner -verify -certs`.
import crypto from 'node:crypto';

function sha256(b) { return crypto.createHash('sha256').update(b).digest(); }
function derLen(n) {
  if (n < 128) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function der(tag, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]); }
const derSeq = (...p) => der(0x30, ...p);
const derSet = (...p) => der(0x31, ...p);
const derOid = (bytes) => der(0x06, Buffer.from(bytes));
const derNull = () => Buffer.from([0x05, 0x00]);
const derInt = (bytes) => der(0x02, Buffer.from(bytes));
const derOctet = (b) => der(0x04, b);

const OID_SHA256 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01];          // 2.16.840.1.101.3.4.2.1
const OID_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];             // 1.2.840.113549.1.1.1
const OID_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01];            // 1.2.840.113549.1.7.1
const OID_SIGNED_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];     // 1.2.840.113549.1.7.2
const OID_CN = [0x55, 0x04, 0x03];                                                  // 2.5.4.3
const derUtf8 = (s) => der(0x0c, Buffer.from(s, 'utf8'));

function wrap72(line) {
  // JAR manifest: max 72 bytes per line, continuation lines start with a space.
  const b = Buffer.from(line, 'utf8');
  if (b.length <= 72) return b;
  const parts = [b.subarray(0, 72)];
  let off = 72;
  while (off < b.length) {
    parts.push(Buffer.concat([Buffer.from(' '), b.subarray(off, off + 71)]));
    off += 71;
  }
  return Buffer.concat(parts.map((p, i) => (i ? Buffer.concat([Buffer.from('\r\n'), p]) : p)));
}
const CRLF = Buffer.from('\r\n');

// entries: [{ name, data }] — the bundle's payload entries (signature files added by caller).
// Returns { manifest, sf, rsa } buffers + signature entry list.
export function jarSign(entries, keyObj, certDer, cn) {
  const sec = [];
  const sections = [];
  for (const e of entries) {
    const body = Buffer.concat([
      wrap72(`Name: ${e.name}`), CRLF,
      wrap72(`SHA-256-Digest: ${sha256(e.data).toString('base64')}`), CRLF, CRLF,
    ]);
    sections.push({ name: e.name, body });
  }
  const mainSec = Buffer.concat([wrap72('Manifest-Version: 1.0'), CRLF, wrap72('Created-By: ruu'), CRLF, CRLF]);
  const manifest = Buffer.concat([mainSec, ...sections.map((s) => s.body)]);

  const sfMain = Buffer.concat([
    wrap72('Signature-Version: 1.0'), CRLF,
    wrap72('Created-By: ruu'), CRLF,
    wrap72(`SHA-256-Digest-Manifest: ${sha256(manifest).toString('base64')}`), CRLF, CRLF,
  ]);
  const sfSections = sections.map((s) => Buffer.concat([
    wrap72(`Name: ${s.name}`), CRLF,
    wrap72(`SHA-256-Digest: ${sha256(s.body).toString('base64')}`), CRLF, CRLF,
  ]));
  const sf = Buffer.concat([sfMain, ...sfSections]);

  // PKCS#7 SignedData over the CERT.SF bytes (detached content).
  const sig = crypto.sign('sha256', sf, keyObj);
  const issuerName = derSeq(derSet(derSeq(derOid(OID_CN), derUtf8(cn))));
  const signerInfo = derSeq(
    derInt([1]),
    derSeq(issuerName, derInt([1])),                              // issuerAndSerialNumber (serial 1, matches keygen cert)
    derSeq(derOid(OID_SHA256), derNull()),                        // digestAlgorithm
    derSeq(derOid(OID_RSA), derNull()),                           // signatureAlgorithm
    derOctet(sig),                                                // signature
  );
  const signedData = derSeq(
    derInt([1]),
    derSet(derSeq(derOid(OID_SHA256), derNull())),                // digestAlgorithms
    derSeq(derOid(OID_DATA)),                                     // contentInfo: data, detached
    der(0xa0, certDer),                                           // [0] certificates
    derSet(signerInfo),                                           // signerInfos
  );
  const rsa = derSeq(derOid(OID_SIGNED_DATA), der(0xa0, signedData));
  return { manifest, sf, rsa };
}
