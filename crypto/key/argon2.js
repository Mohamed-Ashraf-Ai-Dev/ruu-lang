// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat, le32, CryptoError } from '../util.js';
import { blake2b } from '../hash/blake2b.js';

// Argon2id, version 0x13 (RFC 9106). This is a clear reference implementation on BigInt
// words: correct but slow. It is meant for validating a native implementation and for
// small parameter sets, not for hashing passwords at production memory sizes.

const M64 = (1n << 64n) - 1n, M32 = 0xffffffffn;
const rotr = (x, n) => ((x >> n) | (x << (64n - n))) & M64;
const fBlaMka = (x, y) => (x + y + 2n * (x & M32) * (y & M32)) & M64;

// H' from RFC 9106 section 3.3: BLAKE2b stretched to any output length.
function hPrime(input, outLen) {
  if (outLen <= 64) return blake2b(concat(le32(outLen), input), outLen);
  const r = Math.ceil(outLen / 32) - 2;
  const out = new Uint8Array(outLen);
  let v = blake2b(concat(le32(outLen), input), 64);
  out.set(v.subarray(0, 32), 0);
  for (let i = 1; i < r; i++) { v = blake2b(v, 64); out.set(v.subarray(0, 32), 32 * i); }
  v = blake2b(v, outLen - 32 * r);
  out.set(v, 32 * r);
  return out;
}

function permute(v, idx) {
  const G = (a, b, c, d) => {
    v[idx[a]] = fBlaMka(v[idx[a]], v[idx[b]]); v[idx[d]] = rotr(v[idx[d]] ^ v[idx[a]], 32n);
    v[idx[c]] = fBlaMka(v[idx[c]], v[idx[d]]); v[idx[b]] = rotr(v[idx[b]] ^ v[idx[c]], 24n);
    v[idx[a]] = fBlaMka(v[idx[a]], v[idx[b]]); v[idx[d]] = rotr(v[idx[d]] ^ v[idx[a]], 16n);
    v[idx[c]] = fBlaMka(v[idx[c]], v[idx[d]]); v[idx[b]] = rotr(v[idx[b]] ^ v[idx[c]], 63n);
  };
  G(0, 4, 8, 12); G(1, 5, 9, 13); G(2, 6, 10, 14); G(3, 7, 11, 15);
  G(0, 5, 10, 15); G(1, 6, 11, 12); G(2, 7, 8, 13); G(3, 4, 9, 14);
}

// next = G(prev, ref), optionally XORed into the old content (passes after the first).
function fillBlock(prev, ref, next, withXor) {
  const R = new BigUint64Array(128);
  for (let i = 0; i < 128; i++) R[i] = ref[i] ^ prev[i];
  const tmp = R.slice();
  if (withXor) for (let i = 0; i < 128; i++) tmp[i] ^= next[i];
  for (let i = 0; i < 8; i++) permute(R, Array.from({ length: 16 }, (_, k) => 16 * i + k));
  for (let i = 0; i < 8; i++) {
    permute(R, Array.from({ length: 16 }, (_, k) => 2 * i + 16 * (k >> 1) + (k & 1)));
  }
  for (let i = 0; i < 128; i++) next[i] = tmp[i] ^ R[i];
}

const bytesToBlock = (b) => {
  const blk = new BigUint64Array(128);
  const dv = new DataView(b.buffer, b.byteOffset, 1024);
  for (let i = 0; i < 128; i++) blk[i] = dv.getBigUint64(8 * i, true);
  return blk;
};

export function argon2id({ password, salt, secret = new Uint8Array(0), ad = new Uint8Array(0), t, m, p, tagLength = 32 }) {
  assertBytes(password, 'password'); assertBytes(salt, 'salt'); assertBytes(secret, 'secret'); assertBytes(ad, 'ad');
  if (salt.length < 8) throw new CryptoError('argon2 salt must be at least 8 bytes');
  if (!Number.isInteger(t) || t < 1) throw new CryptoError('argon2 passes (t) must be >= 1');
  if (!Number.isInteger(p) || p < 1 || p > 0xffffff) throw new CryptoError('argon2 lanes (p) out of range');
  if (!Number.isInteger(m) || m < 8 * p) throw new CryptoError('argon2 memory (m, KiB) must be >= 8 * p');
  // The memory matrix is allocated up front, so an absurd m would take the whole
  // process down before any work happened. 1 GiB is far above what a reference
  // implementation is for; a real deployment belongs in the native version.
  if (m > 1 << 20) throw new CryptoError('argon2 memory (m, KiB) must be at most 1048576');
  if (!Number.isInteger(tagLength) || tagLength < 4) throw new CryptoError('argon2 tag length must be >= 4');
  if (tagLength > 1024) throw new CryptoError('argon2 tag length must be at most 1024');

  const h0 = blake2b(concat(
    le32(p), le32(tagLength), le32(m), le32(t), le32(0x13), le32(2),
    le32(password.length), password, le32(salt.length), salt,
    le32(secret.length), secret, le32(ad.length), ad,
  ), 64);

  const mPrime = 4 * p * Math.floor(m / (4 * p));
  const q = mPrime / p;          // blocks per lane
  const seg = q / 4;             // blocks per segment
  const mem = Array.from({ length: p * q }, () => new BigUint64Array(128));
  for (let lane = 0; lane < p; lane++) {
    for (let col = 0; col < 2; col++) {
      mem[lane * q + col] = bytesToBlock(hPrime(concat(h0, le32(col), le32(lane)), 1024));
    }
  }

  const zero = new BigUint64Array(128);
  for (let pass = 0; pass < t; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      for (let lane = 0; lane < p; lane++) {
        // Argon2id: data-independent addressing only in the first half of the first pass.
        const independent = pass === 0 && slice < 2;
        const input = new BigUint64Array(128), addr = new BigUint64Array(128);
        const nextAddresses = () => {
          input[6]++;
          fillBlock(zero, input, addr, false);
          fillBlock(zero, addr, addr, false);
        };
        if (independent) {
          input[0] = BigInt(pass); input[1] = BigInt(lane); input[2] = BigInt(slice);
          input[3] = BigInt(mPrime); input[4] = BigInt(t); input[5] = 2n;
        }
        let start = 0;
        if (pass === 0 && slice === 0) { start = 2; if (independent) nextAddresses(); }
        for (let i = start; i < seg; i++) {
          const cur = lane * q + slice * seg + i;
          const prevIdx = cur % q === 0 ? cur + q - 1 : cur - 1;
          let rand;
          if (independent) {
            if (i % 128 === 0) nextAddresses();
            rand = addr[i % 128];
          } else rand = mem[prevIdx][0];
          let refLane = Number((rand >> 32n) % BigInt(p));
          if (pass === 0 && slice === 0) refLane = lane;
          const same = refLane === lane;
          let area;
          if (pass === 0) {
            if (slice === 0) area = i - 1;
            else area = same ? slice * seg + i - 1 : slice * seg + (i === 0 ? -1 : 0);
          } else {
            area = same ? q - seg + i - 1 : q - seg + (i === 0 ? -1 : 0);
          }
          const r32 = rand & M32;
          let rel = (r32 * r32) >> 32n;
          rel = BigInt(area) - 1n - ((BigInt(area) * rel) >> 32n);
          const startPos = pass === 0 ? 0 : slice === 3 ? 0 : (slice + 1) * seg;
          const refIdx = Number((BigInt(startPos) + rel) % BigInt(q));
          fillBlock(mem[prevIdx], mem[refLane * q + refIdx], mem[cur], pass !== 0);
        }
      }
    }
  }

  const fin = mem[q - 1].slice();
  for (let lane = 1; lane < p; lane++) for (let i = 0; i < 128; i++) fin[i] ^= mem[lane * q + q - 1][i];
  const bytes = new Uint8Array(1024);
  const dv = new DataView(bytes.buffer);
  for (let i = 0; i < 128; i++) dv.setBigUint64(8 * i, fin[i], true);
  return hPrime(bytes, tagLength);
}
