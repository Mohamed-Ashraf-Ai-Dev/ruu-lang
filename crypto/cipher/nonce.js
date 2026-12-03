// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { CryptoError } from '../util.js';
import { randomBytes } from '../random/random.js';

// Hands out 96-bit nonces for ONE key: a random 4-byte prefix plus a 64-bit counter.
// Counters cannot repeat inside a sequence, and the random prefix makes a collision
// between two sequences using the same key very unlikely. Throw instead of wrapping.
export class NonceSequence {
  #prefix = randomBytes(4);
  #counter = 0n;
  next() {
    if (this.#counter >= (1n << 64n) - 1n) throw new CryptoError('nonce sequence exhausted: rotate the key');
    const out = new Uint8Array(12);
    out.set(this.#prefix);
    new DataView(out.buffer).setBigUint64(4, this.#counter++);
    return out;
  }
}
