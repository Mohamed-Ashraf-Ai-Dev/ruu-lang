// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { concat, le32, le64, utf8, CryptoError } from '../util.js';
import * as ed from '../signature/ed25519.js';

// `seal`: signed data with an explicit algorithm and context.
//
// The signed bytes are a canonical, length-prefixed encoding, so two different
// (context, payload) pairs can never produce the same byte string. Binding the context
// stops a signature made for one purpose from being replayed for another.
//
// Signing needs the private seed. That belongs on a server you control; never ship it
// inside a client app. Clients should only ever hold the public key and call `open`.

const MAGIC = utf8('RUU-SEAL');
const ALG = 'ed25519';

const field = (b) => concat(le32(b.length), b);
function canonical(context, payload) {
  return concat(MAGIC, field(utf8(ALG)), field(utf8(context)), le64(payload.length), payload);
}

export function seal(seed, context, payload) {
  if (typeof context !== 'string' || !context) throw new CryptoError('seal requires a non-empty context');
  const signature = ed.sign(seed, canonical(context, payload));
  return { alg: ALG, context, payload, signature };
}

// Returns the payload only if the signature, algorithm and context all match.
export function open(publicKey, expectedContext, sealed) {
  if (sealed.alg !== ALG || sealed.context !== expectedContext) throw new CryptoError('seal rejected');
  if (!ed.verify(publicKey, canonical(sealed.context, sealed.payload), sealed.signature)) throw new CryptoError('seal rejected');
  return sealed.payload;
}
