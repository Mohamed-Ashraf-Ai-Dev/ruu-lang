// Property-based tests over the language surface: laws that must hold for any operands.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
//   node tools/indep/prop.mjs [--seed 1] [--count 20] [--backends js,llvm,wasm] [--timeout 20000]
//
// Each seed picks a set of operands and writes one program that evaluates every law on them and
// prints `true` or `false` per law. The expectation is not a number the model computed: it is
// that every line is `true`, on every backend. A `false` line is a defect in the language; two
// backends printing different lines is a defect in a backend. The laws are algebraic identities
// (commutativity, associativity, division and remainder, string concatenation, reverse twice,
// decimal round trip), so no expected output has to be trusted.

import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInterp, build, check, vsRef } from './run.mjs';
import { mulberry32 } from './gen.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const WORDS = ['alpha', 'beta', 'Ruu', 'مرحبا', 'x', ''];

export function propProgram(seed) {
  const rng = mulberry32((seed * 7919) >>> 0);
  const ri = (n) => Math.floor(rng() * n);
  const int = (lo, hi) => BigInt(lo + ri(hi - lo + 1));
  const a = int(-1000, 1000);
  const b = int(-1000, 1000) || 1n;
  const c = int(-1000, 1000);
  const s = WORDS[ri(WORDS.length)];
  const t = WORDS[ri(WORDS.length)];
  const u = WORDS[ri(WORDS.length)];
  const money = { v: int(1, 90000), s: 2 };
  const dec = { v: int(1, 90000), s: 2 };
  const dec2 = { v: int(1, 90000), s: 2 };
  const xs = Array.from({ length: 3 + ri(3) }, () => Number(int(0, 50)));
  const laws = [
    ['add-commutes', `a + b == b + a`],
    ['add-associates', `(a + b) + c == a + (b + c)`],
    ['mul-commutes', `a * b == b * a`],
    ['mul-associates', `(a * b) * c == a * (b * c)`],
    ['sub-is-negated-reverse', `a - b == 0 - (b - a)`],
    ['div-rem-identity', `a == (a / b) * b + a % b`],
    ['comparison-duality', `(a < b) == !(a >= b)`],
    ['int128-widens-exactly', `(a as int128) + (b as int128) == ((a + b) as int128)`],
    ['string-concat-associates', `(s + t) + u == s + (t + u)`],
    ['byte-len-adds', `string::byte_len(s + t) == string::byte_len(s) + string::byte_len(t)`],
    ['reverse-twice', `string::reverse(string::reverse(s)) == s`],
    ['upper-idempotent', `string::to_upper(string::to_upper(s)) == string::to_upper(s)`],
    ['parse-round-trip', `parsed(a) == a`],
    ['decimal-round-trip', `(d + e) - e == d`],
    ['money-doubles', `m + m == m * 2d`],
    ['sort-idempotent', `collections::sort_int(collections::sort_int(core::clone(&v))) == collections::sort_int(core::clone(&v))`],
  ];
  const body = [
    `let a: int64 = ${a};`,
    `let b: int64 = ${b};`,
    `let c: int64 = ${c};`,
    `let s: string = ${JSON.stringify(s)};`,
    `let t: string = ${JSON.stringify(t)};`,
    `let u: string = ${JSON.stringify(u)};`,
    `let m: money = ${(money.v / 100n).toString()}.${(money.v % 100n).toString().padStart(2, '0')}d;`,
    `let d: decimal = ${(dec.v / 100n).toString()}.${(dec.v % 100n).toString().padStart(2, '0')}d;`,
    `let e: decimal = ${(dec2.v / 100n).toString()}.${(dec2.v % 100n).toString().padStart(2, '0')}d;`,
    `let v: Vec<int64> = Vec::from([${xs.join(', ')}]);`,
    ...laws.map(([, expr]) => `print(to_string(${expr}));`),
  ];
  const helper = [
    'fn parsed(n: int64) -> int64 {',
    '  match string::parse_int(to_string(n)) {',
    '    Ok(v) => { return v; }',
    '    Err(e) => { return 0; }',
    '  }',
    '}',
  ].join('\n');
  const source = `${helper}\nfn main() {\n  ${body.join('\n  ')}\n}\n`;
  return { seed, source, laws: laws.map(([n]) => n) };
}

export function runProps(seed, opts) {
  const root = opts.root;
  const p = propProgram(seed);
  const f = join(root, `prop-${seed}.ruu`);
  writeFileSync(f, p.source);
  const out = { seed, laws: p.laws, findings: [], refused: {} };
  const ck = check(f, opts.timeout);
  if (ck.status !== 0) { out.findings.push({ cls: 'invalid', detail: ck.stderr.split('\n')[0] }); return out; }
  const ref = runInterp(f, root, opts.timeout);
  const refLines = ref.stdout.toString('utf8').split('\n').filter((l) => l !== '');
  refLines.forEach((l, i) => { if (l !== 'true') out.findings.push({ cls: 'law-false', target: 'interpreter', detail: `${p.laws[i]} printed ${l}` }); });
  for (const backend of opts.backends) {
    const b = build(f, backend, root, opts.timeout);
    if (!b.ok) {
      if (/error\[E-BACKEND\]/.test(b.build.stderr)) { out.refused[backend] = b.build.stderr.split('\n').find((l) => /E-BACKEND/.test(l))?.trim(); continue; }
      out.findings.push({ cls: 'build-failed', target: backend, detail: b.build.stderr.split('\n')[0] });
      continue;
    }
    const lines = b.run.stdout.toString('utf8').split('\n').filter((l) => l !== '');
    lines.forEach((l, i) => { if (l !== 'true') out.findings.push({ cls: 'law-false', target: backend, detail: `${p.laws[i]} printed ${l}` }); });
    const d = vsRef(ref, b.run);
    if (d) out.findings.push({ cls: 'diff', target: backend, detail: d });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
  const seed = Number(arg('seed', 1));
  const count = Number(arg('count', 10));
  const backends = arg('backends', 'js,llvm,wasm').split(',');
  const timeout = Number(arg('timeout', 20000));
  const root = mkdtempSync(join(tmpdir(), 'ruu-prop-'));
  let findings = 0, refused = 0, clean = 0;
  for (let s = seed; s < seed + count; s++) {
    const r = runProps(s, { root, backends, timeout });
    if (Object.keys(r.refused).length) refused++;
    if (!r.findings.length) clean++;
    for (const f of r.findings) { findings++; console.log(`FINDING seed ${s} [${f.target ?? '-'}] ${f.cls}: ${f.detail}`); }
    if (!r.findings.length) console.log(`seed ${s}: all ${r.laws.length} laws hold${Object.keys(r.refused).length ? ` (${Object.keys(r.refused).join(',')} refused)` : ''}`);
  }
  rmSync(root, { recursive: true, force: true });
  console.log(`\n${count} operand sets x ${backends.length} backends: ${clean} clean, ${refused} with a refusal, ${findings} findings`);
  process.exit(findings ? 1 : 0);
}
