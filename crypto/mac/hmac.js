// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat } from '../util.js';

// HMAC (RFC 2104) over any hash function carrying blockSize/outLen.
export function hmac(hash, key, msg) {
  assertBytes(key, 'key'); assertBytes(msg, 'message');
  let k = key.length > hash.blockSize ? hash(key) : key;
  const padded = new Uint8Array(hash.blockSize);
  padded.set(k);
  const ipad = padded.map((b) => b ^ 0x36);
  const opad = padded.map((b) => b ^ 0x5c);
  return hash(concat(opad, hash(concat(ipad, msg))));
}
