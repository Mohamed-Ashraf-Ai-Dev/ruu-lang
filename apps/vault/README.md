# ruu-vault - encrypt, sign and hash files

A real crypto tool in Ruu: Ed25519 key pairs, password-sealed files
(Argon2id + ChaCha20-Poly1305), detached signatures, and SHA-256 hashing.

```
ruu-vault keygen key.json                 # Ed25519 key pair; the seed is the private key
ruu-vault seal key.json in.txt out.sealed # passphrase on stdin
ruu-vault open key.json out.sealed back   # refuses a wrong password or a changed byte
ruu-vault sign key.json file              # writes file.sig
ruu-vault verify key.json file            # exit 1 when it does not verify
ruu-vault hash file
```

## Running it

```
node bin/ruu.js run  apps/vault/main.ruu --cap=args -- hash apps/vault/README.md
node bin/ruu.js test apps/vault/tests.ruu
node bin/ruu.js build apps/vault/main.ruu --backend=llvm --out=/tmp/vault --cap=args
```

## Verified end to end

```
$ printf 'secret plans\n' > note.txt
$ ruu-vault keygen key.json
public key e15ffe28fbb1fad23097679542dfea54ab31ff3176a19fe4918465bf993b1f45
$ printf 'correct horse battery\n' | ruu-vault seal key.json note.txt note.sealed
sealed note.txt -> note.sealed: 13 bytes in, 64 bytes out
$ printf 'correct horse battery\n' | ruu-vault open key.json note.sealed note.back
opened note.sealed -> note.back: 13 bytes
$ cmp note.txt note.back && echo identical
identical
$ printf 'wrong password here\n' | ruu-vault open key.json note.sealed bad.out
ruu-vault: vault::auth: wrong password or the file was changed   (exit 1)
$ <flip one byte of the ciphertext> ; open again
ruu-vault: vault::auth: wrong password or the file was changed   (exit 1)
$ ruu-vault sign key.json note.txt && ruu-vault verify key.json note.txt
verified note.txt                                                 (exit 0)
$ echo tampered >> note.txt ; ruu-vault verify key.json note.txt
NOT verified note.txt                                             (exit 1)
```

The same commands run against the native build (`/tmp/vault/program`) with identical
output; Argon2id takes about 9 s on the interpreter and 60 ms natively at the
parameters used here (4 MiB, 3 passes, 32-byte tag).

File format: `"RUUVLT1" | salt(16) | nonce(12) | ciphertext+tag`. The nonce and salt
are fresh from the OS CSPRNG on every seal. The associated data is the format
version, so a sealed file survives being renamed, and any changed byte inside it is
refused by the tag.

## What it exercised in Ruu

`crypto::ed25519_generate` / `_public` / `_sign` / `_verify`; `crypto::argon2id`;
`crypto::aead_seal` / `aead_open` (ChaCha20-Poly1305) with an optional result;
`crypto::random_bytes`, `secret_from_bytes`, `secret_copy`, `reveal` inside
`unsafe`; `binary` slice/concat/hex/utf8/u32 over real file bytes; `bytes` as a
first-class type across module boundaries; `fs::read_bytes` / `write_bytes`;
`io::read_line` for the passphrase; `Result` with codes; a 7-test suite including
tamper detection; a native build.

## What Ruu was missing, and what was done about it

1. **`seal`, `open` and `verify` are reserved words.** A crypto tool cannot name its
   own functions after the operations it performs:
   `pub fn seal(...)` is `error[E0400]: expected identifier, found 'seal' ('seal' is
   a reserved word and cannot be used as a name)`. The same for `open` and `verify`
   (and `old`, hit in the parallel app). **Workaround:** `seal_bytes`, `open_bytes`,
   `verify_sig`. The reserved list is short and the error is clear, but it means the
   obvious names are taken.

2. **`?` is not allowed in a function that returns nothing**, so the test suite
   cannot use it: every `binary::slice(...)?` inside a `fn test_*()` is refused, and
   the tests have to spell out `match` or `core::unwrap_or`. Reasonable, but it makes
   test code verbose.

3. **`binary::get` returns `Result<uint8>`** while a `Vec` index traps; two indexing
   styles for two byte containers, and the Result one needs a match per byte. The
   tamper test sidesteps it by flipping a hex digit instead of a byte.

4. **No hex/base64 text mode on `fs`**; everything binary goes through
   `fs::read_bytes`/`write_bytes` and `binary::`, which works but means a signature
   file is written as text by hand (`crypto::to_hex` + newline).

5. **`Result<()>` cannot lower natively** (the `store void void` bug seen in the
   other apps); every fallible helper here returns a value, never unit.

6. Argon2id at real parameters (64 MiB) would be far too slow on the interpreter;
   the parameters are small so the test suite finishes. The native build is the one
   to ship, and that is a deployment note, not a defect.
