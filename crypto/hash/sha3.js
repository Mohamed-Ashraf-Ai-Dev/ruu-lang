// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes } from '../util.js';

const M64 = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Rotation offsets (rho step), derived from the walk in FIPS 202, 3.2.2.
const ROT = new Array(25).fill(0n);
for (let t = 0, x = 1, y = 0; t < 24; t++) {
  ROT[x + 5 * y] = BigInt(((t + 1) * (t + 2) / 2) % 64);
  [x, y] = [y, (2 * x + 3 * y) % 5];
}
const rotl = (v, n) => (n === 0n ? v : ((v << n) | (v >> (64n - n))) & M64);

function keccakF(A) {
  const C = new Array(5), B = new Array(25);
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (let x = 0; x < 5; x++) {
      const D = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1n);
      for (let y = 0; y < 5; y++) A[x + 5 * y] ^= D;
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(A[x + 5 * y], ROT[x + 5 * y]);
    }
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        A[x + 5 * y] = B[x + 5 * y] ^ ((~B[((x + 1) % 5) + 5 * y] & M64) & B[((x + 2) % 5) + 5 * y]);
      }
    }
    A[0] ^= RC[round];
  }
}

function sponge(data, rate, outLen, suffix) {
  assertBytes(data, 'data');
  const total = (Math.floor(data.length / rate) + 1) * rate;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] ^= suffix;
  buf[total - 1] ^= 0x80;
  const A = new Array(25).fill(0n);
  const dv = new DataView(buf.buffer);
  for (let off = 0; off < total; off += rate) {
    for (let i = 0; i < rate / 8; i++) A[i] ^= dv.getBigUint64(off + 8 * i, true);
    keccakF(A);
  }
  const out = new Uint8Array(outLen);
  const od = new DataView(new ArrayBuffer(rate));
  for (let done = 0; done < outLen;) {
    for (let i = 0; i < rate / 8; i++) od.setBigUint64(8 * i, A[i], true);
    const n = Math.min(rate, outLen - done);
    out.set(new Uint8Array(od.buffer, 0, n), done);
    done += n;
    if (done < outLen) keccakF(A);
  }
  return out;
}

export const sha3_256 = (d) => sponge(d, 136, 32, 0x06);
sha3_256.blockSize = 136; sha3_256.outLen = 32;
export const sha3_512 = (d) => sponge(d, 72, 64, 0x06);
sha3_512.blockSize = 72; sha3_512.outLen = 64;
