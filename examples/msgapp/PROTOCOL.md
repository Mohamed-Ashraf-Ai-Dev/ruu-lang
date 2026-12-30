# Ruu messenger — protocol, schema, and what the store can see

Status: first slice runs end to end on the host (`bash run_e2e.sh`), two Ruu clients
through one JSON store. No Android build yet.

## Identity, no phone number

- 32-byte Ed25519 seed generated on the phone; the public key (64 hex) is the identity.
- The seed never leaves the device (on Android it belongs in the Keystore, not a file).
- An invite code is `MSG1:<pub>:<32-byte secret>:<name>`; it is shared out of band
  (typed, or a QR code) and carries the conversation secret.

## Conversation key

Ruu has no key agreement today (no X25519/ECDH in `crypto::`), so the conversation
secret travels inside the invite instead of being derived from two public keys.
`conv = sha256("ruu-msg-conv-v1|" + min(pubA,pubB) + "|" + max(pubA,pubB))[0:32]`;
`conv_key = hkdf_sha256(invite_secret, salt=conv, info="ruu-msg v1 conv key", 32)`.

Consequence: adding a friend needs one out-of-band handover. When X25519 lands, the
invite can carry only a public key and the two sides derive the same secret.

What that costs, stated plainly because it is the trade this version makes: whoever holds
an invite code can derive that conversation's key for as long as the conversation exists.
There is no rotation short of issuing a new invite and starting a new conversation, and a
code that leaks cannot be revoked. Anyone who kept a code reads every message sent with it,
including messages sent after they stopped being a friend. That is the price of shipping
before the language can agree on a key; X25519 removes it.

## Records (append-only; nothing is ever updated in place)

| path | record |
|---|---|
| `profiles/<pub>` | `{name, at}` — public profile, nothing else |
| `requests/<to_pub>` | `{v,kind:"req",from,to,name,conv,p,at}` — `p` is the request sealed with `conv_key`, aad = conv |
| `requests/<to_pub>` | `{v,kind:"accept",from,to,conv,p,at}` — `p` sealed the same way |
| `inbox/<to_pub>` | `{v,kind:"msg",conv,from,to,id,n,c,at}` — `n` nonce (12 B, base64), `c` ChaCha20-Poly1305 ciphertext (base64) |

The plaintext inside a message is `{v,id,from,text,at}`; the AAD is
`conv|from|to|id`, so a record cannot be moved to another pair or another id.

Append-only is deliberate: `net::` can only do GET and POST from Ruu, and every state
change is a new record, so no PUT/PATCH is needed anywhere.

## What the store holds and what it never sees

Sees: who talks to whom (public keys), when, message sizes, friend-request names.
Never sees: message text, the conversation secret, private keys.

## Friend request flow

1. A runs `invite`, keeps the secret as pending, sends the code to B out of band.
2. B runs `accept <code>`: derives `conv_key`, writes a `req` record to A's path with a
   proof sealed under that key. A store cannot forge it without the invite secret.
3. A runs `requests`: tries its pending secrets against each request, verifies the proof,
   and promotes the sender to a friend.
4. A runs `approve <pub>`: writes an `accept` record to B's path, sealed the same way.
5. `send` appends to `inbox/<to_pub>`; `recv` reads the path and opens each record.

## Files

- `msgcore.ruu` — identity, invite, requests, send, recv (the module the screens and the
  command line both call).
- `client.ruu` — the command line over msgcore.
- `ui.ruu` — the three screens as kit widget trees: identity, friends with a pending request,
  one chat. Right-to-left, laid out in the pixels it draws in.
- `host_shots.ruu` — renders those screens at 1080x2400 to PPM from this device's real state.
- `shots.sh` — one store, two clients, then the three renders.
- `store_server.mjs` — local store with the Realtime Database REST shape
  (`.json` suffix, POST push, `orderBy="$key"&startAt=`); swapping the host is
  `MSG_BASE` + `MSG_TOKEN`.
- `run_e2e.sh` — two identities, one store, one friend request, one message.

## Known gaps in the language, hit by this app

1. `crypto::` has AEAD, hashes, HKDF, Ed25519, Argon2 — but no key agreement. Without
   X25519 there is no way to message someone whose public key you only just learned.
2. `net::` does GET and POST only (interpreter and js backend); PUT/PATCH/DELETE exist
   only natively. Fine for an append-only design, not for anything that edits a record.
3. `net::` sends `Content-Type: text/plain`; a Firestore REST call needs
   `application/json`, so Firestore is out until the client can set a header.
4. JSON accessors mix Option and Result (`json::get` vs `json::array_len`), and `??`
   only accepts an Option, so ordinary parsing turns into `match` boilerplate.
5. No string sort in `collections::` (`sort_int` only).
6. `kit::themed_leaf(t, text, w, h)` takes a width and a height, but `Box.main_size` is the
   size along the *parent's* main axis, so the same call means "height" in a column and
   "width" in a row. A leaf placed in a column with `kit::fill(1)` as its width stretches to
   the whole column height and pushes everything else off screen. The fix in the app is to
   set `main_size`/`cross_size` explicitly after building the box; a doc line saying so
   would have saved the detour.

## What the screens do not do yet

- They render from real state, but nothing on a phone drives them yet: `main.ruu` (frame
  loop, touch dispatch through `kit::hit` and `kitbutton`, keyboard input) is not written.
- The seed is a plain file (`identity.json`) in this slice. The Keystore route exists in the
  language (`channel::biokey_create` / `biokey_seal` / `biokey_open`, biometric-bound) and is
  the next thing to wire, before any build leaves this machine.
