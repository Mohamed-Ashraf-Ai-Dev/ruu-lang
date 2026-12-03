# Ruu cryptography

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

All primitives are written from the public specifications in `crypto/`. No cryptography
library is a runtime dependency. The single platform touchpoint is `crypto/random/random.js`,
which reads the operating system's CSPRNG. The tests compare against Node's built-in crypto
as an independent oracle; the keyed-BLAKE2b vectors were produced with Python's `hashlib`
and are hard-coded, because Node does not expose keyed BLAKE2b.

| Primitive | Spec | Validated against |
|---|---|---|
| SHA-256, SHA-512 | FIPS 180-4 | NIST vectors, 1M-'a', every input length 0..300, block boundaries to 4 KiB, vs oracle |
| SHA3-256, SHA3-512 | FIPS 202 | NIST vectors, every length 0..300, block boundaries, vs oracle |
| BLAKE2b (unkeyed, keyed, 1..64-byte digests) | RFC 7693 | RFC vector, keyed KATs from Python `hashlib`, every length 0..300, vs oracle |
| HMAC | RFC 2104 | RFC 4231 cases 1, 2, 6, keys of 0..129 bytes vs oracle |
| HKDF | RFC 5869 | RFC test cases 1, 2, 3, output lengths 1..255 vs oracle, length limits |
| Argon2id | RFC 9106 | RFC 9106 section 5.3 vector, parameter validation |
| ChaCha20-Poly1305 | RFC 8439 | RFC block, Poly1305 and AEAD vectors, plaintext and AAD lengths around every block boundary vs oracle, tamper tests |
| AES-256-GCM | FIPS 197, SP 800-38D | FIPS block vector, GCM vectors, plaintext and AAD lengths around every block boundary vs oracle, tamper tests |
| Ed25519 | RFC 8032 | RFC tests 1 and 2, signatures byte-identical to oracle, strict verification (non-canonical encodings, S >= L and small-order points all rejected) |

Also provided: `NonceSequence` (never repeats, throws when exhausted), `ctEqual`,
`ctEqualString`, `ctEqualHex`, hex helpers, `seal`/`open` (canonical, length-prefixed,
algorithm- and context-bound signatures). A tag that does not verify raises
`AuthenticationError`, a `CryptoError` subclass, so `crypto::aead_open` and
`crypto::aes_gcm_open` can turn exactly that into `none` while a wrong key or nonce size
still traps.

## Constant-time comparison

`ctEqual(a, b)` compares two byte strings without exiting at the first difference: it ORs the
xor of every byte and compares the accumulator at the end. `ctEqualString` and `ctEqualHex`
encode first, so it is the byte length that is compared.

What this does and does not promise:

- The number of bytes compared depends only on the length, so a differing byte anywhere gives
  the same work. The **lengths are not hidden**: two different lengths return early.
- JavaScript gives no constant-time guarantee. V8 may optimise, inline, reorder or speculate,
  and the engine is free to make the loop's timing data-dependent. Treat this as
  "no early-exit comparison", not as a hardened primitive.
- A real constant-time comparison needs native code with a documented guarantee. This is not
  that.

## Security assumptions and limits (read before using)

- **Not constant-time.** BigInt arithmetic (Ed25519, Poly1305, GHASH, Argon2) and table
  lookups (AES S-box) can leak through timing and cache. These are correct reference
  implementations, suitable for validating a native version and for settings where an
  attacker cannot time them. They are not hardened against side channels, and no claim is made
  that they are.
- Argon2id is slow on BigInt words; use small parameters for tests only.
- `wipe()` is best effort: a JavaScript engine may keep copies.
- Nonces are the caller's job. Never reuse a (key, nonce) pair. `NonceSequence` helps for one
  key per sequence; it does not coordinate across processes.
- `seal` signing needs the private seed. Keep it on a server you control; clients should hold
  only the public key and call `open`.
- Nothing here is an invented algorithm, and nothing here has had an independent security
  review. For protecting real secrets, use a vetted native library.

## Changes in this revision

- A failed authentication tag now raises `AuthenticationError` instead of a `CryptoError`
  recognised by its message text. `std/crypto.js` maps exactly that type to `none`, so no
  other failure can be mistaken for "tampered with".
- `ed25519.verify` rejects small-order public keys and small-order `R`. A key of order 1
  accepts any message under any signature, so accepting it was a silent forgery path.
- Argon2id refuses `m` above 2^20 KiB and a tag length above 1024 bytes before it allocates
  anything; absurd parameters used to take the process down instead of failing.
- Test coverage extended: keyed BLAKE2b known answers for key lengths 1, 16, 32, 63 and 64
  (the old loop only checked the output length, so a key that was ignored still passed),
  HMAC key lengths 0..129 against the oracle, HKDF output lengths 1..255, and SHA-512 and
  SHA3-512 added to the 0..300 length sweep.
- `chacha20Xor` and `poly1305` validate key, nonce and counter arguments and raise
  `CryptoError`. They are exported, and a short key used to surface as a host `RangeError`.
- `ctEqualString` and `ctEqualHex` added (see above).
- The wide length and block-boundary sweeps still agree with the oracle. The defects found in
  this pass were in argument handling, in the tests and in the documentation, not in the
  algorithms.

## Not done yet

Key management beyond `generateKeyPair` (storage, rotation, zeroization policy), secure
serialization formats, a native constant-time backend, and independent security review.
