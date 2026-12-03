// Library-level Argon2id check including secret and associated data (the Ruu API does not expose
// them). Vectors: RFC 9106 section 5.3 plus 11 random ones computed with the reference C library
// (argon2-cffi bindings, argon2_ctx). Run: node conformance/crypto/argon2-lib.mjs
import { readFileSync } from 'node:fs';
import { argon2id } from '../../crypto/key/argon2.js';
const here = new URL('./argon2id-vectors.json', import.meta.url);
const hex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
let bad = 0;
for (const [i, v] of JSON.parse(readFileSync(here, 'utf8')).entries()) {
  const got = Buffer.from(argon2id({ password: hex(v.password), salt: hex(v.salt), secret: hex(v.secret), ad: hex(v.ad), t: v.t, m: v.m, p: v.p, tagLength: v.tagLength })).toString('hex');
  if (got !== v.expected) { bad++; console.log(`MISMATCH vector ${i}: t=${v.t} m=${v.m} p=${v.p} len=${v.tagLength}\n  want ${v.expected}\n  got  ${got}`); }
}
console.log(bad ? `${bad} argon2id vector(s) differ` : '12 argon2id vectors match (RFC 9106 + reference C library)');
process.exit(bad ? 1 : 0);
