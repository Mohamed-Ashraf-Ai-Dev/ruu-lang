import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, makeInterp, Trap, CheckFailed } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';
import { STD } from '../compiler/semantic/stdlib.js';
import { STD_IMPL } from '../std/crypto.js';

const run = (src, opts) => { const out = []; runSource(src, { out: (s) => out.push(s), ...opts }); return out; };
const main = (body) => `fn main() { ${body} }`;
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

test('signature table and implementation table list the same functions', () => {
  // STD also carries the signatures std/ contributes, so this compares the crypto half.
  const crypto = Object.keys(STD).filter((k) => k.startsWith('crypto::')).sort();
  assert.deepEqual(crypto, Object.keys(STD_IMPL).sort());
});

test('hashes and hex from Ruu code', () => {
  assert.deepEqual(run(main(`
    print(crypto::to_hex(crypto::sha256(crypto::utf8("abc"))));
    print(crypto::to_hex(crypto::sha3_256(crypto::utf8("abc"))));
    print(to_string(len(crypto::from_hex("00ff10"))));
  `)), [
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532',
    '3',
  ]);
});

test('HMAC and HKDF match the RFC vectors end to end', () => {
  assert.deepEqual(run(main(`
    let key = crypto::secret_from_bytes(crypto::utf8("Jefe"));
    print(crypto::to_hex(crypto::hmac_sha256(key, crypto::utf8("what do ya want for nothing?"))));
    let ikm = crypto::secret_from_bytes(crypto::from_hex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"));
    let okm = crypto::hkdf_sha256(ikm, crypto::from_hex("000102030405060708090a0b0c"), crypto::from_hex("f0f1f2f3f4f5f6f7f8f9"), 42);
    unsafe { print(crypto::to_hex(crypto::reveal(okm))); }
  `)), [
    '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
  ]);
});

test('AEAD: round trip, tampering gives none, wrong sizes trap', () => {
  const src = (nonce) => main(`
    let key = crypto::random_secret(32);
    let msg = crypto::utf8("attack at dawn");
    let aad = crypto::utf8("hdr");
    let sealed = crypto::aead_seal(key, crypto::random_bytes(12), msg, aad);
    let n = crypto::from_hex("000000000000000000000000");
    let ct = crypto::aead_seal(key, n, msg, aad);
    let back = crypto::aead_open(key, ${nonce}, ct, aad) ?? crypto::utf8("REJECTED");
    print(crypto::to_hex(back));
    let other = crypto::aes_gcm_seal(key, n, msg, aad);
    print(to_string(crypto::aes_gcm_open(key, n, other, crypto::utf8("wrong")) == none));
  `);
  const hex = (s) => Buffer.from(s).toString('hex');
  assert.deepEqual(run(src('n')), [hex('attack at dawn'), 'true']);
  assert.deepEqual(run(src('crypto::from_hex("000000000000000000000001")')), [hex('REJECTED'), 'true']);
  assert.throws(() => run(src('crypto::from_hex("0000")')), (e) => e instanceof Trap && e.kind === 'crypto');
});

test('AEAD: a wrong key size traps instead of looking like a failed tag', () => {
  // The dangerous confusion would be a short key coming back as `none`, which a
  // caller reads as "tampered" and may retry or ignore.
  const src = (op) => main(`
    let short = crypto::secret_from_bytes(crypto::utf8("short"));
    let n = crypto::random_bytes(12);
    let msg = crypto::utf8("m");
    let aad = crypto::utf8("");
    let sealed = crypto::aead_seal(crypto::random_secret(32), n, msg, aad);
    let back = crypto::${op}(short, n, sealed, aad);
    print(to_string(back == none));
  `);
  assert.throws(() => run(src('aead_open')), (e) => e instanceof Trap && e.kind === 'crypto');
  assert.throws(() => run(src('aes_gcm_open')), (e) => e instanceof Trap && e.kind === 'crypto');
  assert.throws(() => run(main(`
    let short = crypto::secret_from_bytes(crypto::utf8("short"));
    let n = crypto::random_bytes(12);
    let sealed = crypto::aes_gcm_seal(short, n, crypto::utf8("m"), crypto::utf8(""));
  `)), (e) => e instanceof Trap && e.kind === 'crypto');
});

test('Ed25519 from Ruu code matches RFC 8032 test 1', () => {
  assert.deepEqual(run(main(`
    let seed = crypto::secret_from_bytes(crypto::from_hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"));
    let pk = crypto::ed25519_public(seed);
    print(crypto::to_hex(pk));
    let sig = crypto::ed25519_sign(seed, crypto::utf8(""));
    print(crypto::to_hex(sig));
    print(to_string(crypto::ed25519_verify(pk, crypto::utf8(""), sig)));
    print(to_string(crypto::ed25519_verify(pk, crypto::utf8("x"), sig)));
  `)), [
    'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    'true', 'false',
  ]);
});

test('Argon2id from Ruu code is deterministic; secret_eq is the way to compare', () => {
  assert.deepEqual(run(main(`
    let pw = crypto::secret_from_bytes(crypto::utf8("hunter2"));
    let salt = crypto::random_bytes(16);
    let a = crypto::argon2id(pw, salt, 1, 8, 1, 32);
    let b = crypto::argon2id(pw, salt, 1, 8, 1, 32);
    let c = crypto::argon2id(crypto::secret_from_bytes(crypto::utf8("other")), salt, 1, 8, 1, 32);
    print(to_string(crypto::secret_eq(a, b)));
    print(to_string(crypto::secret_eq(a, c)));
    print(to_string(crypto::secret_len(a)));
  `)), ['true', 'false', '32']);
});

test('secrets never print: to_string shows nothing and aggregates are guarded', () => {
  const s = 'struct Creds { name: string, key: secret } ';
  assert.deepEqual(codes(main('let k = crypto::random_secret(8); print(to_string(k));')), ['E0303']);
  assert.deepEqual(codes(s + main('let c = Creds { name: "a", key: crypto::random_secret(8) }; print(to_string(c));')), ['E0303']);
  assert.deepEqual(codes(s + main('let a = Creds { name: "a", key: crypto::random_secret(8) }; let b = a; let x = a == b;')), ['E0301']);
  assert.deepEqual(codes(main('let a = crypto::random_secret(8); let b = a; let x = a == b;')), ['E0301']);
});

test('crypto::reveal is only allowed inside unsafe', () => {
  assert.deepEqual(codes(main('let k = crypto::random_secret(8); let b = crypto::reveal(k);')), ['E0310']);
  assert.deepEqual(codes(main('let k = crypto::random_secret(8); unsafe { let b = crypto::reveal(k); }')), []);
});

test('unknown crypto functions and wrong argument types are rejected', () => {
  assert.deepEqual(codes(main('crypto::md5(crypto::utf8("x"));')), ['E0100']);
  assert.deepEqual(codes(main('crypto::sha256("plain string");')), ['E0200']);
  assert.deepEqual(codes(main('crypto::hmac_sha256(crypto::utf8("k"), crypto::utf8("m"));')), ['E0200']);
  assert.deepEqual(codes(main('crypto::random_bytes(1, 2);')), ['E0216']);
});

test('shield: only secrets, no copies, no by-value calls', () => {
  assert.deepEqual(codes(main('shield let x: int32 = 1;')), ['E0311']);
  assert.deepEqual(codes(main('shield let k = crypto::random_secret(8); let c = k;')), ['E0312']);
  assert.deepEqual(codes(main('shield let k = crypto::random_secret(8); let c = if true { k } else { k };')), ['E0312', 'E0312']); // one per branch
  assert.deepEqual(codes('struct S { k: secret } ' + main('shield let k = crypto::random_secret(8); let s = S { k: k };')), ['E0312']);
  assert.deepEqual(codes(main('shield let k = crypto::random_secret(8); let a = [k];')), ['E0312']);
  assert.deepEqual(codes(main('shield var k = crypto::random_secret(8); var o = crypto::random_secret(8); o = k;')), ['E0312']);
  const user = 'fn take(s: secret) {} fn peek(s: &secret) {} ';
  assert.deepEqual(codes(user + main('shield let k = crypto::random_secret(8); take(k);')), ['E0313']);
  assert.deepEqual(codes(user + main('shield let k = crypto::random_secret(8); peek(&k);')), []);
  assert.deepEqual(codes(main('shield let k = crypto::random_secret(8); let h = crypto::hmac_sha256(k, crypto::utf8("m")); let ok = crypto::secret_eq(k, k);')), []);
});

test('shield: a reference cannot be used to copy the secret out', () => {
  assert.deepEqual(codes('fn leak(s: &secret) -> secret { return *s; }'), ['E0312']);
  assert.deepEqual(codes('fn leak(s: &secret) -> secret { *s }'), ['E0312']);
  assert.deepEqual(codes('fn leak(s: &secret) { let c = *s; }'), ['E0312']);
  assert.deepEqual(codes('fn use_it(s: &secret) -> bytes { return crypto::hmac_sha256(*s, crypto::utf8("m")); }'), []);
});

test('shield: buffers are zeroed when the scope ends, and on overwrite', () => {
  const it = makeInterp(`
    fn f() {
      shield let k = crypto::random_secret(32);
      print(to_string(crypto::secret_len(k)));
    }
    fn g() {
      shield var k = crypto::random_secret(8);
      k = crypto::random_secret(8);
    }`, () => {}, { trackWipes: true });
  it.callByName('f', []);
  assert.equal(it.wiped.length, 1);
  assert.ok(it.wiped[0].length === 32 && it.wiped[0].every((b) => b === 0));
  it.wiped.length = 0;
  it.callByName('g', []);
  assert.equal(it.wiped.length, 2);
  assert.ok(it.wiped.every((b) => b.every((x) => x === 0)));
});

test('shield: returning a shielded secret moves it out un-wiped; plain secrets are untouched', () => {
  const it = makeInterp(`
    fn make() -> secret { shield let k = crypto::secret_from_bytes(crypto::from_hex("0102")); return k; }
    fn plain() -> secret { let k = crypto::secret_from_bytes(crypto::from_hex("0304")); return k; }`, () => {}, { trackWipes: true });
  const a = it.callByName('make', []);
  assert.deepEqual([...a.$secret], [1, 2]);
  const b = it.callByName('plain', []);
  assert.deepEqual([...b.$secret], [3, 4]);
  assert.equal(it.wiped.length, 0);
});

test('shield works inside loops and traps still wipe', () => {
  const it = makeInterp(`
    fn f() { for i in 0..3 { shield let k = crypto::random_secret(4); } }
    fn g() { shield let k = crypto::random_secret(4); assert false, "boom"; }`, () => {}, { trackWipes: true });
  it.callByName('f', []);
  assert.equal(it.wiped.length, 3);
  assert.throws(() => it.callByName('g', []), Trap);
  assert.equal(it.wiped.length, 4);
});

test('syntax: shield needs let or var', () => {
  assert.throws(() => checkSource(main('shield 1;')), /expected 'let' or 'var'/);
});

test('unchecked programs cannot reach the crypto runtime', () => {
  assert.throws(() => run(main('crypto::sha256("x");')), CheckFailed);
});

test('examples: vault', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../examples/vault.ruu', import.meta.url), 'utf8');
  assert.deepEqual(run(src, { trackWipes: true }), ['28', 'true']);
});
