#!/usr/bin/env node
// Generated conformance suite: div_round(a, b, scale, mode) checked against an independent
// BigInt model. Decimals never pass through a float on either side: the model parses the
// literal text to (integer, scale) and rounds the exact rational quotient.
//
//   node conformance/fuzz/gen-dec-round.mjs [out-dir]   (default fuzz-out-dec)
//   node conformance/run.js <out-dir>/*.ruu
//
// Each fd<NN>.ruu prints one result per line; fd<NN>.exp is the model's expected stdout,
// which conformance/run.js compares byte for byte with the reference (oracle) before any
// backend comparison. A model/Ruu disagreement is a real finding: report it, do not edit
// the model to match. Deterministic: same seed, same files, every time.

import { writeFileSync, mkdirSync } from 'node:fs';
const OUT = process.argv[2] ?? 'fuzz-out-dec';
mkdirSync(OUT, { recursive: true });

let seed = 424242;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const ri = (n) => Math.floor(rnd() * n);
const pick = (a) => a[ri(a.length)];

const MODES = ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even'];

// decimal text -> { A: bigint (signed), s: scale }
function parseDec(text) {
  const neg = text.startsWith('-');
  const t = neg ? text.slice(1) : text;
  const [i, f = ''] = t.split('.');
  return { A: BigInt((neg ? '-' : '') + (i + f)), s: f.length };
}
const fmt = (A, s) => {
  const neg = A < 0n;
  const d = (neg ? -A : A).toString().padStart(s + 1, '0');
  const out = s === 0 ? d : d.slice(0, -s) + '.' + d.slice(-s);
  return (neg ? '-' : '') + out;
};
// round n/d (d > 0n, n signed) to an integer per mode
function roundRat(n, d, mode) {
  const s = n < 0n ? -1n : 1n;
  const m = n < 0n ? -n : n;
  const f = m / d, r = m % d;
  let mag;
  switch (mode) {
    case 'down': mag = f; break;
    case 'up': mag = f + (r > 0n ? 1n : 0n); break;
    case 'floor': return s > 0n ? f : -(f + (r > 0n ? 1n : 0n));
    case 'ceil': return s > 0n ? f + (r > 0n ? 1n : 0n) : -f;
    case 'half_up': mag = f + (2n * r >= d ? 1n : 0n); break;
    case 'half_down': mag = f + (2n * r > d ? 1n : 0n); break;
    case 'half_even': {
      if (2n * r > d) mag = f + 1n;
      else if (2n * r < d) mag = f;
      else mag = f % 2n === 0n ? f : f + 1n;
      break;
    }
  }
  return s * mag;
}
// model of div_round(a, b, scale, mode): exact quotient rounded to `scale` digits
function divRound(aText, bText, scale, mode) {
  const a = parseDec(aText), b = parseDec(bText);
  if (b.A === 0n) return null;
  const e = BigInt(b.s + scale - a.s);
  let n, d;
  if (e >= 0n) { n = a.A * 10n ** e; d = b.A; } else { n = a.A; d = b.A * 10n ** (-e); }
  if (d < 0n) { n = -n; d = -d; }
  const q = roundRat(n, d, mode);
  return fmt(q === 0n ? 0n : q, scale);
}

function randDec(maxIntDigits = 8, maxScale = 6) {
  const s = ri(maxScale + 1);
  const i = String(ri(10 ** (1 + ri(maxIntDigits))));
  const f = s ? '.' + String(ri(10 ** s)).padStart(s, '0') : '';
  return (rnd() < 0.4 ? '-' : '') + i + f;
}
// a/b is exactly K + 0.5 at the target scale: forces a tie there for the half_* modes.
// a = (2k+1)*5*b / 10^(scale+1), which has a finite decimal expansion for these b.
function tiePair(scale) {
  const b = pick(['1', '2', '4', '5', '8']);
  const k = BigInt(ri(1000));
  const neg = rnd() < 0.5;
  const ai = (2n * k + 1n) * 5n * BigInt(b);
  const aText = fmt((neg ? -1n : 1n) * ai, scale + 1);
  return { aText, bText: b };
}

const L = (t) => (t.startsWith('-') ? `(${t}d)` : `${t}d`);
let total = 0;
for (let p = 0; p < 40; p++) {
  const lines = [], exp = [];
  while (lines.length < 12) {
    const mode = pick(MODES);
    const scale = ri(7);
    let aText, bText;
    if (rnd() < 0.45) { ({ aText, bText } = tiePair(scale)); }
    else { aText = randDec(); bText = randDec(4, 4); if (parseDec(bText).A === 0n) continue; }
    const want = divRound(aText, bText, scale, mode);
    if (want === null) continue;
    lines.push(`  print(to_string(div_round(${L(aText)}, ${L(bText)}, ${scale}, "${mode}")));`);
    exp.push(want);
    total++;
  }
  const n = String(p).padStart(2, '0');
  writeFileSync(`${OUT}/fd${n}.ruu`, `// generated: div_round vs an exact BigInt rounding model (no floats anywhere)\nfn main() {\n${lines.join('\n')}\n}\n`);
  writeFileSync(`${OUT}/fd${n}.exp`, exp.join('\n') + '\n');
}
console.log('div_round cases', total);
