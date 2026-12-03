// More crypto vectors, wider differential sweeps, and malformed input.
//
// The extra known-answer values here were produced by two independent
// implementations that do not share code with this one: Node's crypto module and
// Python's hashlib/hmac. Where a value is hard-coded, the test comment says which
// one produced it.
import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';
import { toHex, fromHex, utf8, concat, ctEqual, ctEqualString, ctEqualHex, CryptoError, AuthenticationError } from '../crypto/util.js';
import { sha256, sha512 } from '../crypto/hash/sha2.js';
import { sha3_256, sha3_512 } from '../crypto/hash/sha3.js';
import { blake2b } from '../crypto/hash/blake2b.js';
import { hmac } from '../crypto/mac/hmac.js';
import { hkdf } from '../crypto/key/hkdf.js';
import { argon2id } from '../crypto/key/argon2.js';
import { chacha20Xor, chacha20poly1305Seal, chacha20poly1305Open, poly1305 } from '../crypto/cipher/chacha20poly1305.js';
import { aes256gcmSeal, aes256gcmOpen } from '../crypto/cipher/aes256gcm.js';
import * as ed from '../crypto/signature/ed25519.js';
import { seal, open } from '../crypto/verification/seal.js';
import { NonceSequence } from '../crypto/cipher/nonce.js';

const H = (s) => fromHex(s);
const rep = (b, n) => new Uint8Array(n).fill(b);
const rnd = (n) => new Uint8Array(nodeCrypto.randomBytes(n));

test('BLAKE2b keyed known answers (Python hashlib, digest sizes 64 and 32)', () => {
  const key = Uint8Array.from({ length: 64 }, (_, i) => i);
  const cases = [
    [new Uint8Array(0),
      '10ebb67700b1868efb4417987acf4690ae9d972fb7a590c2f02871799aaa4786b5e996e8f0f4eb981fc214b005f42d2ff4233499391653df7aefcbc13fc51568',
      '2fa9fbd9be36437de204e139e97d402bce68c828f43391608c891b5faed8a98a'],
    [utf8('abc'),
      '06bbc3dedf13a31139498655251b7588ccd3bb5aaa071b2d44d8e0a04095579ed590fbfdcf941f4370ce5ce623624e7a76d33e7a8109dcda9b57d72f8f8efa51',
      'dff38c978666dff5631db35ca15535520d134f5c8060ea569c6a178ad393719f'],
    [rep(0x61, 128),
      '9792d5d15fd64e3604791412c384bd664158fd0d4d91f9798201ac1b71108e4762baf64472d6a682b2a40e51133b570e2379e0654a4e2c2ffe6c4240c123a87c',
      '6fb79b927fc841f6752d58383d7f5b55ad5ed074327ac6edb782678eb124fb33'],
    [rep(0x61, 129),
      'c0b04732f10038e2d65f65f9d1d99ce8c8116061b852b8e9b94206b9e1b4761efcea555a35d753d480619d665042a196103880a3f70949989a725d5827242f3c',
      'b1f5ecb1cf7ad28b105357917c341bf76933885ce07fb94666508b69bf23fbd9'],
  ];
  for (const [msg, want64, want32] of cases) {
    assert.equal(toHex(blake2b(msg, 64, key)), want64, `keyed 64, ${msg.length} bytes`);
    assert.equal(toHex(blake2b(msg, 32, key)), want32, `keyed 32, ${msg.length} bytes`);
  }
  // Key lengths from 1 to 64 are all legal, and the key actually reaches the
  // compression function: these digests are from Python's hashlib.blake2b, so a
  // key that were ignored (or truncated) would not match.
  const keyed = [
    [1, 'bc13dd98cc390047ebdc9d6d1133a0344eee056c8956f7b120a2710ca67769e9',
      '268c8930d991ec1df3176470481ca581c8e4b0090b336221cb48a16bc2e810c04d681fa8034ebf040e046ca4c2553c1d3a196d186b8cf6c2bcfa037c10e3ed4e'],
    [16, 'e7de688b4032646763ba2f675f161abee291d127ad65b44d21baa10b77b5e3fd',
      '2ce086f22545ec9c35cd83d7fcb493e237d014b21d4210f57a62fa463eef45f50c46b4e0433de44f53ac2cce63cb7d7fc09e28691a2ced8b008d05f595b0d9eb'],
    [32, '86b9c82c6bf2c78ddefacfe841e2f3cab8d5f93fd3a9359da1745746b158e4c5',
      'b0d4566c575aa2255eeed64b1014e2d264da563c2b61841149d703955e6daa2ff149b184b3b562383fbe078a10b644feb39565c931015ac747e16819a7ce9fd0'],
    [63, '9588de3e0042f65d7cc8491a8c40615ca1e27ae88351dd625588fc25148c6bce',
      '979288e862c4859e7bac64fcbf3e2198876239df4402b4a8ca351584fe0c88d2f46cd3683a199decaba494950cbb3e7198a6b9f857cf5ba1884d762413fc8019'],
    [64, 'ea6744fbf316aafcdfd92725b39d00b6c5b04d9566e696342d6687323a280269',
      'b699d49270d928d07283d58b9aef757fa1db586c937e608c533dacd2401c80b3a908cc1d1520cd9f68b1fd1fa100beb5eaf760f1c94e9e4dd77f47593e802e37'],
  ];
  for (const [kl, want32, want64] of keyed) {
    const k = Uint8Array.from({ length: kl }, (_, i) => i);
    assert.equal(toHex(blake2b(utf8('x'), 32, k)), want32, `key length ${kl}, 32-byte digest`);
    assert.equal(toHex(blake2b(utf8('x'), 64, k)), want64, `key length ${kl}, 64-byte digest`);
  }
  assert.equal(toHex(blake2b(utf8('x'), 32, new Uint8Array(0))), toHex(blake2b(utf8('x'), 32)));
});

test('HKDF-SHA-256 RFC 5869 cases 2 and 3 (cross-checked with an independent implementation)', () => {
  const ikm2 = rep(0, 22);
  const salt2 = H('606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeaf');
  const info2 = H('b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff');
  assert.equal(toHex(hkdf(sha256, ikm2, salt2, info2, 82)),
    '53b69e2c62fb8514d4e71be276442c0a454dfef55ed559c0b04aa4f110e00963d17cfb7f29b5bb7c5f21cf9b1d37925862c706c9e0425142396823db08fee666198fe533a48b4865f7f9a74ae4c550d7c605');
  // Case 3: no salt, no info.
  assert.equal(toHex(hkdf(sha256, rep(0x0b, 22), new Uint8Array(0), new Uint8Array(0), 42)),
    '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8');
  // Every output length agrees with Node's HKDF.
  for (const len of [1, 16, 31, 32, 33, 64, 100, 255]) {
    const ikm = rnd(20), salt = rnd(13), info = rnd(9);
    assert.equal(toHex(hkdf(sha256, ikm, salt, info, len)),
      toHex(new Uint8Array(nodeCrypto.hkdfSync('sha256', ikm, salt, info, len))), `length ${len}`);
  }
  // ...and so does every length in the whole legal range, not just the round ones.
  const ikm = rnd(20), salt = rnd(13), info = rnd(9);
  for (let len = 1; len <= 255; len++) {
    assert.equal(toHex(hkdf(sha256, ikm, salt, info, len)),
      toHex(new Uint8Array(nodeCrypto.hkdfSync('sha256', ikm, salt, info, len))), `length ${len}`);
  }
  assert.throws(() => hkdf(sha256, ikm, salt, info, 255 * 32 + 1), CryptoError);
});

test('hash sweeps: every length up to 300, block boundaries up to 4 KiB, and 1 MiB', () => {
  for (let n = 0; n <= 300; n++) {
    const d = rnd(n);
    assert.equal(toHex(sha256(d)), nodeCrypto.createHash('sha256').update(d).digest('hex'), `sha256 ${n}`);
    assert.equal(toHex(sha512(d)), nodeCrypto.createHash('sha512').update(d).digest('hex'), `sha512 ${n}`);
    assert.equal(toHex(sha3_256(d)), nodeCrypto.createHash('sha3-256').update(d).digest('hex'), `sha3-256 ${n}`);
    assert.equal(toHex(sha3_512(d)), nodeCrypto.createHash('sha3-512').update(d).digest('hex'), `sha3-512 ${n}`);
    assert.equal(toHex(blake2b(d)), nodeCrypto.createHash('blake2b512').update(d).digest('hex'), `blake2b ${n}`);
  }
  for (const n of [111, 112, 127, 128, 129, 135, 136, 137, 239, 240, 255, 256, 271, 272, 273, 4095, 4096]) {
    const d = rnd(n);
    assert.equal(toHex(sha512(d)), nodeCrypto.createHash('sha512').update(d).digest('hex'), `sha512 ${n}`);
    assert.equal(toHex(sha3_512(d)), nodeCrypto.createHash('sha3-512').update(d).digest('hex'), `sha3-512 ${n}`);
  }
  const big = rep(0x61, 1 << 20);
  assert.equal(toHex(sha256(big)), nodeCrypto.createHash('sha256').update(big).digest('hex'));
  assert.equal(toHex(sha512(big)), nodeCrypto.createHash('sha512').update(big).digest('hex'));
});

test('AEAD sweeps with AAD lengths around the 16-byte block boundary', () => {
  for (const n of [0, 1, 15, 16, 17, 33, 64, 100]) {
    for (const aadLen of [0, 1, 15, 16, 17, 40]) {
      const key = rnd(32), nonce = rnd(12), pt = rnd(n), aad = rnd(aadLen);
      const gcm = nodeCrypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
      gcm.setAAD(aad);
      const wantGcm = concat(new Uint8Array(gcm.update(pt)), new Uint8Array(gcm.final()), new Uint8Array(gcm.getAuthTag()));
      assert.equal(toHex(aes256gcmSeal(key, nonce, pt, aad)), toHex(wantGcm), `gcm pt ${n} aad ${aadLen}`);
      assert.deepEqual(aes256gcmOpen(key, nonce, wantGcm, aad), pt);
      const cc = nodeCrypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
      cc.setAAD(aad);
      const wantCc = concat(new Uint8Array(cc.update(pt)), new Uint8Array(cc.final()), new Uint8Array(cc.getAuthTag()));
      assert.equal(toHex(chacha20poly1305Seal(key, nonce, pt, aad)), toHex(wantCc), `ccp pt ${n} aad ${aadLen}`);
      assert.deepEqual(chacha20poly1305Open(key, nonce, wantCc, aad), pt);
    }
  }
});

test('malformed input is rejected with CryptoError, never a host error', () => {
  const k32 = rep(1, 32), n12 = rep(2, 12);
  assert.throws(() => chacha20Xor(rep(1, 16), n12, 0, new Uint8Array(1)), CryptoError);
  assert.throws(() => chacha20Xor(k32, rep(2, 8), 0, new Uint8Array(1)), CryptoError);
  assert.throws(() => chacha20Xor(k32, n12, -1, new Uint8Array(1)), CryptoError);
  assert.throws(() => chacha20Xor(k32, n12, 2 ** 32, new Uint8Array(1)), CryptoError);
  assert.throws(() => poly1305(rep(1, 16), new Uint8Array(1)), CryptoError);
  assert.throws(() => blake2b(utf8('x'), 0), CryptoError);
  assert.throws(() => blake2b(utf8('x'), 65), CryptoError);
  assert.throws(() => blake2b(utf8('x'), 64, rep(1, 65)), CryptoError);
  assert.throws(() => argon2id({ password: utf8('p'), salt: rep(1, 16), t: 1, m: 8, p: 0 }), CryptoError);
  assert.throws(() => argon2id({ password: utf8('p'), salt: rep(1, 16), t: 1, m: 8, p: 1, tagLength: 3 }), CryptoError);
  // Parameters that would allocate the machine out of memory before any work
  // starts are refused up front.
  assert.throws(() => argon2id({ password: utf8('p'), salt: rep(1, 16), t: 1, m: (1 << 20) + 1, p: 1 }), CryptoError);
  assert.throws(() => argon2id({ password: utf8('p'), salt: rep(1, 16), t: 1, m: 8, p: 1, tagLength: 1025 }), CryptoError);
  assert.throws(() => aes256gcmSeal(rep(1, 24), n12, new Uint8Array(0)), CryptoError);
  assert.throws(() => chacha20poly1305Open(k32, n12, rep(0, 15)), CryptoError);
  assert.throws(() => fromHex('0'), CryptoError);
  assert.throws(() => fromHex('0g'), CryptoError);
  assert.equal(ed.verify(rep(0, 32), utf8('m'), new Uint8Array(0)), false);
  assert.equal(ed.verify(rep(0, 32), utf8('m'), rep(0, 64)), false);
});

test('a failed tag is a distinct error type, so only it can become `none`', () => {
  const key = rep(3, 32), nonce = rep(4, 12);
  const sealed = chacha20poly1305Seal(key, nonce, utf8('m'));
  const bad = sealed.slice(); bad[0] ^= 1;
  assert.throws(() => chacha20poly1305Open(key, nonce, bad), AuthenticationError);
  assert.throws(() => chacha20poly1305Open(key, nonce, bad), CryptoError);
  // A wrong key length is not an authentication failure and must not be swallowed.
  assert.throws(() => chacha20poly1305Open(rep(3, 16), nonce, sealed), (e) => e instanceof CryptoError && !(e instanceof AuthenticationError));
});

test('constant-time comparison helpers agree with plain equality', () => {
  assert.equal(ctEqual(H('00ff'), H('00ff')), true);
  assert.equal(ctEqual(H('00ff'), H('00fe')), false);
  assert.equal(ctEqual(H('00'), H('0000')), false, 'different lengths are unequal');
  assert.equal(ctEqualString('héllo', 'héllo'), true);
  assert.equal(ctEqualString('héllo', 'hello'), false);
  assert.equal(ctEqualHex('00ff', '00FF'), true);
  assert.equal(ctEqualHex('00ff', '00fe'), false);
  assert.throws(() => ctEqualString(1, 'a'), TypeError);
  assert.throws(() => ctEqualHex('zz', '00'), CryptoError);
  // A difference anywhere in the buffer changes the answer, not just the last byte.
  const a = rep(0, 1000);
  for (const at of [0, 1, 500, 999]) {
    const b = a.slice(); b[at] = 1;
    assert.equal(ctEqual(a, b), false, `difference at ${at}`);
  }
});

test('seal binds the payload length and the context, and rejects tampering', () => {
  const { seed, publicKey } = ed.generateKeyPair();
  const s = seal(seed, 'ledger:v1', utf8('amount=100'));
  assert.deepEqual(open(publicKey, 'ledger:v1', s), utf8('amount=100'));
  // Moving a byte from the context into the payload must not verify.
  const shifted = seal(seed, 'ledger:v', utf8('1amount=100'));
  assert.throws(() => open(publicKey, 'ledger:v1', shifted), /seal rejected/);
  const tampered = { ...s, payload: concat(s.payload, Uint8Array.of(0)) };
  assert.throws(() => open(publicKey, 'ledger:v1', tampered), /seal rejected/);
  assert.throws(() => open(publicKey, 'ledger:v1', { ...s, signature: rep(0, 64) }), /seal rejected/);
  assert.throws(() => seal(seed, '', utf8('x')), CryptoError);
});

test('nonce sequences are 12 bytes, unique, and belong to one key', () => {
  const a = new NonceSequence(), b = new NonceSequence();
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const n = a.next();
    assert.equal(n.length, 12);
    seen.add(toHex(n));
  }
  assert.equal(seen.size, 500);
  // Two sequences differ in their random prefix with overwhelming probability.
  assert.notEqual(toHex(a.next().subarray(0, 4)), toHex(b.next().subarray(0, 4)));
});
