// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The only file in crypto/ that touches the platform. Everything else is pure computation.
// Entropy comes from the operating system's CSPRNG; there is deliberately no fallback to
// Math.random, because a silent downgrade would be worse than a loud failure.

import { randomFillSync } from 'node:crypto';
import { CryptoError } from '../util.js';

export function randomBytes(n) {
  if (!Number.isInteger(n) || n < 0 || n > 65536) throw new CryptoError('randomBytes: length must be 0..65536');
  const out = new Uint8Array(n);
  randomFillSync(out);
  return out;
}
