// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Runtime side of `crypto::*` in Ruu programs. Signatures live in
// compiler/semantic/stdlib.js; keep the two tables in step (a test enforces it).
//
// Value mapping: bytes = Uint8Array, secret = { $secret: Uint8Array }, uint32 = BigInt.

import { toHex, fromHex, utf8, ctEqual, concat, le32, le64, AuthenticationError, CryptoError } from '../crypto/util.js';
import { sha256, sha512 } from '../crypto/hash/sha2.js';
import { sha3_256 } from '../crypto/hash/sha3.js';
import { blake2b } from '../crypto/hash/blake2b.js';
import { hmac } from '../crypto/mac/hmac.js';
import { hkdf } from '../crypto/key/hkdf.js';
import { argon2id } from '../crypto/key/argon2.js';
import { chacha20poly1305Seal, chacha20poly1305Open } from '../crypto/cipher/chacha20poly1305.js';
import { aes256gcmSeal, aes256gcmOpen } from '../crypto/cipher/aes256gcm.js';
import * as ed from '../crypto/signature/ed25519.js';
import { randomBytes } from '../crypto/random/random.js';
import { seal as sealLib, open as sealOpen } from '../crypto/verification/seal.js';

const S = (u8) => ({ $secret: u8 });

// proof = the canonical sealed message of crypto/verification/seal.js followed by the
// 64-byte signature: MAGIC, field(alg), field(context), le64 length, payload, signature.
// verified = the payload, which only a successful check produces.
const PROOF_PREFIX = concat(utf8('RUU-SEAL'), le32(7), utf8('ed25519'));
const proofParse = (b) => {
  const n = b.length;
  const pl = PROOF_PREFIX.length;
  if (n < pl + 4 + 8 + 64) return null;
  for (let i = 0; i < pl; i++) if (b[i] !== PROOF_PREFIX[i]) return null;
  const dv = new DataView(b.buffer, b.byteOffset, n);
  const cl = dv.getUint32(pl, true);
  const ps = pl + 4 + cl + 8;
  if (ps + 64 > n) return null;
  const plen = dv.getBigUint64(ps - 8, true);
  if (plen !== BigInt(n - ps - 64)) return null;
  return { ctx: b.subarray(pl + 4, pl + 4 + cl), payload: b.subarray(ps, n - 64), msg: b.subarray(0, n - 64), sig: b.subarray(n - 64) };
};
const raw = (s) => s.$secret;

// Authentication failure is an expected outcome for open(): it becomes `none`.
// Anything else (bad key length, wrong nonce size) is a programming error and traps.
const opening = (fn) => (args) => {
  try { return fn(args); } catch (e) {
    if (e instanceof AuthenticationError) return null;
    throw e;
  }
};

export const STD_IMPL = {
  'crypto::utf8': ([s]) => utf8(s),
  'crypto::from_hex': ([s]) => fromHex(s),
  'crypto::to_hex': ([b]) => toHex(b),
  'crypto::sha256': ([b]) => sha256(b),
  'crypto::sha512': ([b]) => sha512(b),
  'crypto::sha3_256': ([b]) => sha3_256(b),
  'crypto::blake2b': ([b]) => blake2b(b),
  'crypto::hmac_sha256': ([k, m]) => hmac(sha256, raw(k), m),
  'crypto::hkdf_sha256': ([ikm, salt, info, len]) => S(hkdf(sha256, raw(ikm), salt, info, Number(len))),
  'crypto::argon2id': ([pw, salt, t, m, p, len]) =>
    S(argon2id({ password: raw(pw), salt, t: Number(t), m: Number(m), p: Number(p), tagLength: Number(len) })),
  'crypto::random_bytes': ([n]) => randomBytes(Number(n)),
  'crypto::random_secret': ([n]) => S(randomBytes(Number(n))),
  'crypto::prove': ([key, context, payload]) => {
    const s = sealLib(raw(key), context, payload);
    return concat(utf8('RUU-SEAL'), le32(7), utf8('ed25519'), le32(utf8(context).length), utf8(context), le64(payload.length), payload, s.signature);
  },
  'crypto::verify_proof': ([pub, context, p]) => {
    const q = proofParse(p);
    const want = utf8(context);
    if (!q || q.ctx.length !== want.length || !ctEqual(q.ctx, want)) return null;
    try { return sealOpen(pub, context, { alg: 'ed25519', context, payload: q.payload.slice(), signature: q.sig.slice() }); } catch (e) {
      if (e instanceof CryptoError) return null;
      throw e;
    }
  },
  'crypto::verified_payload': ([v]) => v.slice(),
  'crypto::proof_to_bytes': ([p]) => p.slice(),
  'crypto::proof_from_bytes': ([b]) => (proofParse(b) ? b.slice() : null),
  'crypto::secure_id': () => toHex(randomBytes(16)),
  'crypto::secure_id_parse': ([s]) => (/^[0-9a-f]{32}$/.test(s) ? s : null),
  'crypto::secret_from_bytes': ([b]) => S(b.slice()),
  'crypto::secret_copy': ([s]) => S(raw(s).slice()),
  'crypto::secret_eq': ([a, b]) => ctEqual(raw(a), raw(b)),
  'crypto::secret_len': ([s]) => BigInt(raw(s).length),
  'crypto::reveal': ([s]) => raw(s).slice(),
  'crypto::aead_seal': ([k, n, pt, aad]) => chacha20poly1305Seal(raw(k), n, pt, aad),
  'crypto::aead_open': opening(([k, n, ct, aad]) => chacha20poly1305Open(raw(k), n, ct, aad)),
  'crypto::aes_gcm_seal': ([k, n, pt, aad]) => aes256gcmSeal(raw(k), n, pt, aad),
  'crypto::aes_gcm_open': opening(([k, n, ct, aad]) => aes256gcmOpen(raw(k), n, ct, aad)),
  'crypto::ed25519_generate': () => S(randomBytes(32)),
  'crypto::ed25519_public': ([s]) => ed.publicKeyFromSeed(raw(s)),
  'crypto::ed25519_sign': ([s, m]) => ed.sign(raw(s), m),
  'crypto::ed25519_verify': ([pk, m, sig]) => ed.verify(pk, m, sig),
};
