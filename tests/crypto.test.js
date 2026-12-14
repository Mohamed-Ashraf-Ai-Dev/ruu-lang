import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto'; // used ONLY here, as an independent oracle for differential tests
import { toHex, fromHex, utf8, concat, ctEqual, CryptoError } from '../crypto/util.js';
import { sha256, sha512 } from '../crypto/hash/sha2.js';
import { sha3_256, sha3_512 } from '../crypto/hash/sha3.js';
import { blake2b } from '../crypto/hash/blake2b.js';
import { hmac } from '../crypto/mac/hmac.js';
import { hkdfExtract, hkdfExpand, hkdf } from '../crypto/key/hkdf.js';
import { argon2id } from '../crypto/key/argon2.js';
import { chacha20poly1305Seal, chacha20poly1305Open, poly1305, chacha20Xor } from '../crypto/cipher/chacha20poly1305.js';
import { aes256gcmSeal, aes256gcmOpen, aes256EncryptBlock } from '../crypto/cipher/aes256gcm.js';
import { NonceSequence } from '../crypto/cipher/nonce.js';
import * as ed from '../crypto/signature/ed25519.js';
import { seal, open } from '../crypto/verification/seal.js';
import { randomBytes } from '../crypto/random/random.js';
import { cases, reportCases } from './helpers/cases.js';

const H = (s) => fromHex(s);
const rep = (byte, n) => new Uint8Array(n).fill(byte);
const rnd = (n) => new Uint8Array(nodeCrypto.randomBytes(n));

test('SHA-256 known answers (FIPS 180-4 / NIST)', () => {
  assert.equal(toHex(sha256(utf8(''))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(toHex(sha256(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(toHex(sha256(rep(0x61, 1_000_000))), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

test('SHA-512 known answer', () => {
  assert.equal(toHex(sha512(utf8('abc'))),
    'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f');
});

test('SHA-3 known answers (FIPS 202)', () => {
  assert.equal(toHex(sha3_256(utf8(''))), 'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a');
  assert.equal(toHex(sha3_256(utf8('abc'))), '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532');
  assert.equal(toHex(sha3_512(utf8('abc'))),
    'b751850b1a57168a5693cd924b6b096e08f621827444f70d884f5d0240d2712e10e116e9192af3c91a7ec57647e3934057340b4cf408d5a56592f8274eec53f0');
});

test('BLAKE2b known answer (RFC 7693)', () => {
  assert.equal(toHex(blake2b(utf8('abc'))),
    'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923');
});

test('hashes agree with an independent implementation on random inputs and block boundaries', () => {
  const lens = [0, 1, 55, 56, 63, 64, 65, 111, 112, 127, 128, 129, 135, 136, 137, 200, 300];
  for (const n of lens) {
    const d = rnd(n);
    assert.equal(toHex(sha256(d)), nodeCrypto.createHash('sha256').update(d).digest('hex'), `sha256 len ${n}`);
    assert.equal(toHex(sha512(d)), nodeCrypto.createHash('sha512').update(d).digest('hex'), `sha512 len ${n}`);
    assert.equal(toHex(sha3_256(d)), nodeCrypto.createHash('sha3-256').update(d).digest('hex'), `sha3-256 len ${n}`);
    assert.equal(toHex(sha3_512(d)), nodeCrypto.createHash('sha3-512').update(d).digest('hex'), `sha3-512 len ${n}`);
    assert.equal(toHex(blake2b(d)), nodeCrypto.createHash('blake2b512').update(d).digest('hex'), `blake2b len ${n}`);
  }
});

test('HMAC-SHA-256 (RFC 4231 cases 1, 2, 6)', () => {
  assert.equal(toHex(hmac(sha256, rep(0x0b, 20), utf8('Hi There'))), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  assert.equal(toHex(hmac(sha256, utf8('Jefe'), utf8('what do ya want for nothing?'))), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  assert.equal(toHex(hmac(sha256, rep(0xaa, 131), utf8('Test Using Larger Than Block-Size Key - Hash Key First'))),
    '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');
});

test('HMAC agrees with an independent implementation for several hashes', () => {
  for (const [h, name] of cases('crypto', [[sha256, 'sha256'], [sha512, 'sha512'], [sha3_256, 'sha3-256']])) {
    for (const kl of [0, 5, 64, 136, 200]) {
      const k = rnd(kl), m = rnd(77);
      assert.equal(toHex(hmac(h, k, m)), nodeCrypto.createHmac(name, k).update(m).digest('hex'), `${name} key ${kl}`);
    }
  }
  // Every key length from 0 to 129 bytes, which crosses the 64- and 128-byte
  // block sizes where the key is hashed first instead of padded.
  const msg = rnd(77);
  for (let kl = 0; kl <= 129; kl++) {
    const k = rnd(kl);
    assert.equal(toHex(hmac(sha256, k, msg)), nodeCrypto.createHmac('sha256', k).update(msg).digest('hex'), `sha256 key ${kl}`);
    assert.equal(toHex(hmac(sha512, k, msg)), nodeCrypto.createHmac('sha512', k).update(msg).digest('hex'), `sha512 key ${kl}`);
  }
});

test('HKDF-SHA-256 (RFC 5869 case 1) and limits', () => {
  const ikm = rep(0x0b, 22), salt = H('000102030405060708090a0b0c'), info = H('f0f1f2f3f4f5f6f7f8f9');
  assert.equal(toHex(hkdfExtract(sha256, salt, ikm)), '077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5');
  assert.equal(toHex(hkdf(sha256, ikm, salt, info, 42)),
    '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
  assert.throws(() => hkdfExpand(sha256, rep(1, 32), info, 255 * 32 + 1), CryptoError);
  assert.throws(() => hkdfExpand(sha256, rep(1, 8), info, 10), CryptoError);
  assert.equal(hkdf(sha256, ikm, new Uint8Array(0), info, 0).length, 0);
});

test('Argon2id (RFC 9106 section 5.3 test vector)', () => {
  const tag = argon2id({ password: rep(1, 32), salt: rep(2, 16), secret: rep(3, 8), ad: rep(4, 12), t: 3, m: 32, p: 4, tagLength: 32 });
  assert.equal(toHex(tag), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
});

test('Argon2id rejects bad parameters and is deterministic', () => {
  const base = { password: utf8('pw'), salt: rep(9, 16), t: 1, m: 16, p: 1 };
  assert.throws(() => argon2id({ ...base, salt: rep(9, 4) }), CryptoError);
  assert.throws(() => argon2id({ ...base, t: 0 }), CryptoError);
  assert.throws(() => argon2id({ ...base, m: 4 }), CryptoError);
  assert.throws(() => argon2id({ ...base, tagLength: 2 }), CryptoError);
  assert.equal(toHex(argon2id(base)), toHex(argon2id(base)));
  assert.notEqual(toHex(argon2id(base)), toHex(argon2id({ ...base, password: utf8('pw2') })));
});

test('ChaCha20 block and Poly1305 (RFC 8439 2.3.2 / 2.5.2)', () => {
  const key = H('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
  const nonce = H('000000090000004a00000000');
  assert.equal(toHex(chacha20Xor(key, nonce, 1, new Uint8Array(64))),
    '10f1e7e4d13b5915500fdd1fa32071c4c7d1f4c733c068030422aa9ac3d46c4ed2826446079faa0914c2d705d98b02a2b5129cd1de164eb9cbd083e8a2503c4e');
  const pk = H('85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b');
  assert.equal(toHex(poly1305(pk, utf8('Cryptographic Forum Research Group'))), 'a8061dc1305136c6c22b8baf0c0127a9');
});

test('ChaCha20-Poly1305 AEAD (RFC 8439 2.8.2) round trip and tamper detection', () => {
  const key = H('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f');
  const nonce = H('070000004041424344454647');
  const aad = H('50515253c0c1c2c3c4c5c6c7');
  const pt = utf8("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const sealed = chacha20poly1305Seal(key, nonce, pt, aad);
  assert.equal(toHex(sealed.subarray(sealed.length - 16)), '1ae10b594f09e26a7e902ecbd0600691');
  assert.deepEqual(chacha20poly1305Open(key, nonce, sealed, aad), pt);
  for (const i of [0, 40, sealed.length - 1]) {
    const bad = sealed.slice(); bad[i] ^= 1;
    assert.throws(() => chacha20poly1305Open(key, nonce, bad, aad), /authentication failed/);
  }
  assert.throws(() => chacha20poly1305Open(key, nonce, sealed, new Uint8Array(0)), /authentication failed/);
  assert.throws(() => chacha20poly1305Open(key, nonce, sealed.subarray(0, 10), aad), /authentication failed/);
});

test('AEAD input validation', () => {
  const k = rep(1, 32), n = rep(2, 12);
  assert.throws(() => chacha20poly1305Seal(rep(1, 16), n, new Uint8Array(1)), CryptoError);
  assert.throws(() => chacha20poly1305Seal(k, rep(2, 8), new Uint8Array(1)), CryptoError);
  assert.throws(() => aes256gcmSeal(rep(1, 16), n, new Uint8Array(1)), CryptoError);
  assert.throws(() => aes256gcmSeal(k, rep(2, 16), new Uint8Array(1)), CryptoError);
  assert.throws(() => aes256gcmSeal(k, n, 'text'), TypeError);
});

test('AES-256 block (FIPS 197 C.3) and AES-256-GCM known answers', () => {
  const key = H('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
  assert.equal(toHex(aes256EncryptBlock(key, H('00112233445566778899aabbccddeeff'))), '8ea2b7ca516745bfeafc49904b496089');
  const zk = new Uint8Array(32), zn = new Uint8Array(12);
  assert.equal(toHex(aes256gcmSeal(zk, zn, new Uint8Array(0))), '530f8afbc74536b9a963b4f1c4cb738b');
  assert.equal(toHex(aes256gcmSeal(zk, zn, new Uint8Array(16))), 'cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919');
});

test('AES-256-GCM and ChaCha20-Poly1305 agree with an independent implementation', () => {
  for (const n of [0, 1, 15, 16, 17, 31, 64, 100]) {
    const key = rnd(32), nonce = rnd(12), pt = rnd(n), aad = rnd(n % 7);
    for (const [name, mine, theirs] of [
      ['aes-256-gcm', aes256gcmSeal, 'aes-256-gcm'], ['chacha20-poly1305', chacha20poly1305Seal, 'chacha20-poly1305'],
    ]) {
      const c = nodeCrypto.createCipheriv(theirs, key, nonce, { authTagLength: 16 });
      c.setAAD(aad);
      const expected = concat(new Uint8Array(c.update(pt)), new Uint8Array(c.final()), new Uint8Array(c.getAuthTag()));
      assert.equal(toHex(mine(key, nonce, pt, aad)), toHex(expected), `${name} len ${n}`);
    }
    assert.deepEqual(aes256gcmOpen(key, nonce, aes256gcmSeal(key, nonce, pt, aad), aad), pt);
  }
});

test('AES-GCM tamper detection', () => {
  const key = rnd(32), nonce = rnd(12), sealed = aes256gcmSeal(key, nonce, utf8('secret'), utf8('hdr'));
  for (let i = 0; i < sealed.length; i += 5) {
    const bad = sealed.slice(); bad[i] ^= 0x80;
    assert.throws(() => aes256gcmOpen(key, nonce, bad, utf8('hdr')), /authentication failed/);
  }
  assert.throws(() => aes256gcmOpen(key, rnd(12), sealed, utf8('hdr')), /authentication failed/);
});

test('Ed25519 (RFC 8032 test 1 and 2)', () => {
  const seed1 = H('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
  assert.equal(toHex(ed.publicKeyFromSeed(seed1)), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  const sig1 = ed.sign(seed1, new Uint8Array(0));
  assert.equal(toHex(sig1), 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(ed.verify(ed.publicKeyFromSeed(seed1), new Uint8Array(0), sig1), true);
  const seed2 = H('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb');
  const sig2 = ed.sign(seed2, H('72'));
  assert.equal(toHex(sig2), '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00');
});

test('Ed25519 matches an independent implementation and rejects forgeries', () => {
  const pkcs8 = H('302e020100300506032b657004220420');
  for (let i = 0; i < 3; i++) {
    const seed = rnd(32), msg = rnd(i * 40);
    const key = nodeCrypto.createPrivateKey({ key: Buffer.from(concat(pkcs8, seed)), format: 'der', type: 'pkcs8' });
    const theirs = new Uint8Array(nodeCrypto.sign(null, msg, key));
    assert.equal(toHex(ed.sign(seed, msg)), toHex(theirs));
    const pub = ed.publicKeyFromSeed(seed);
    assert.equal(ed.verify(pub, msg, theirs), true);
    const badMsg = concat(msg, Uint8Array.of(1));
    assert.equal(ed.verify(pub, badMsg, theirs), false);
    const badSig = theirs.slice(); badSig[10] ^= 1;
    assert.equal(ed.verify(pub, msg, badSig), false);
  }
});

test('Ed25519 rejects malformed keys and signatures', () => {
  const { seed, publicKey } = ed.generateKeyPair();
  const msg = utf8('m');
  const sig = ed.sign(seed, msg);
  assert.equal(ed.verify(publicKey, msg, sig.subarray(0, 63)), false);
  assert.equal(ed.verify(publicKey.subarray(0, 31), msg, sig), false);
  assert.equal(ed.verify(rep(0xff, 32), msg, sig), false);
  // S + L is a different encoding of the same scalar; a strict verifier must refuse it.
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  const S = sig.subarray(32).reduceRight((a, x) => (a << 8n) | BigInt(x), 0n) + L;
  const mall = sig.slice();
  for (let i = 0; i < 32; i++) mall[32 + i] = Number((S >> BigInt(8 * i)) & 0xffn);
  assert.equal(ed.verify(publicKey, msg, mall), false);
  assert.throws(() => ed.sign(rep(1, 31), msg), CryptoError);
  // Small-order points: with the identity as the public key, R = [S]B verifies
  // for every message, so it has to be refused rather than accepted as valid.
  const identity = new Uint8Array(32); identity[0] = 1;
  const forged = ed.sign(new Uint8Array(32).fill(7), msg);
  assert.equal(ed.verify(identity, msg, forged), false, 'identity public key');
  const orderTwo = new Uint8Array(32).fill(0xff); orderTwo[0] = 0xec; orderTwo[31] = 0x7f;
  assert.equal(ed.verify(orderTwo, msg, forged), false, 'order-2 public key');
  // An honest signature whose R is replaced by the identity must not verify.
  const smallR = sig.slice(); smallR.fill(0, 0, 32); smallR[0] = 1;
  assert.equal(ed.verify(publicKey, msg, smallR), false, 'small-order R');
});

test('seal binds algorithm, context and payload', () => {
  const { seed, publicKey } = ed.generateKeyPair();
  const s = seal(seed, 'invoice:v1', utf8('amount=100'));
  assert.deepEqual(open(publicKey, 'invoice:v1', s), utf8('amount=100'));
  assert.throws(() => open(publicKey, 'refund:v1', s), /seal rejected/);
  assert.throws(() => open(publicKey, 'invoice:v1', { ...s, payload: utf8('amount=900') }), /seal rejected/);
  assert.throws(() => open(publicKey, 'invoice:v1', { ...s, alg: 'none' }), /seal rejected/);
  assert.throws(() => open(ed.generateKeyPair().publicKey, 'invoice:v1', s), /seal rejected/);
  assert.throws(() => seal(seed, '', utf8('x')), CryptoError);
  // Different (context, payload) splits must not collide.
  const a = seal(seed, 'ab', utf8('c')), b = seal(seed, 'a', utf8('bc'));
  assert.notEqual(toHex(a.signature), toHex(b.signature));
});

test('nonce sequence never repeats and randomness comes from the OS', () => {
  const seq = new NonceSequence();
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(toHex(seq.next()));
  assert.equal(seen.size, 1000);
  assert.notEqual(toHex(randomBytes(16)), toHex(randomBytes(16)));
  assert.equal(randomBytes(0).length, 0);
  assert.throws(() => randomBytes(-1), CryptoError);
});

test('constant-time compare and hex helpers', () => {
  assert.equal(ctEqual(H('0102'), H('0102')), true);
  assert.equal(ctEqual(H('0102'), H('0103')), false);
  assert.equal(ctEqual(H('01'), H('0102')), false);
  assert.throws(() => fromHex('abc'), CryptoError);
  assert.throws(() => fromHex('zz'), CryptoError);
});
test.after(() => reportCases('crypto'));
