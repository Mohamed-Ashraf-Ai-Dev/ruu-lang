// Comment-noise fuzz for ruu fmt: inject comments (carrying braces, quotes, nested
// comment openers) at token-safe spots. Comments are content, so the canonical text
// legitimately changes; the invariants here are: token stream preserved, format does not
// throw, and fmt(fmt(m)) === fmt(m).
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { format } from '../compiler/format/formatter.js';
import { lex } from '../compiler/lexer/lexer.js';

let seed = Number(process.env.FUZZ_SEED ?? 0xBEEF);
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const sigText = (src) =>
  lex(src).map((t) => [t.kind, String(t.value), t.parts ? t.parts.map((p) => p.text ?? p.expr).join('') : ''].join('|')).join('\n');

const EOL = [' // } { ( [', ' // "a string" /*', ' // */', ' // /* unterminated-looking'];
const BLOCKS = [
  '/* { [ ( */',
  '/* multi\nline } { */',
  '/* nested /* inner */ outer still */',
  '/* "quoted" and \'single\' */',
  '/* { /* { /* { */ } */ } */',
];

function mutate(src, spans) {
  const lines = src.split('\n');
  const out = [];
  let offset = 0;
  for (const raw of lines) {
    const start = offset;
    offset += raw.length + 1;
    const interior = spans.some(([a, b]) => a < start && b > start) ||
      spans.some(([a, b]) => a <= start + raw.length && b > start + raw.length);
    if (interior || raw.trim() === '' || raw.trimStart().startsWith('//') || raw.includes('/*') || raw.includes('*/')) {
      out.push(raw);
      continue;
    }
    let line = raw;
    // End-of-line comment noise only after lines that cannot continue a statement in a
    // way a comment would break: safest after lines ending in a token that ends a
    // construct. Ruu has no semicolons; a line comment never joins lines, so any
    // complete-tokens line is fine. The token-signature check discards bad picks anyway.
    if (rnd() < 0.35) line = line + pick(EOL);
    out.push(line);
    if (rnd() < 0.2) out.push(pick(BLOCKS));
  }
  return out.join('\n');
}

const files = execSync('find examples compiler/stdruu -name "*.ruu"').toString().trim().split('\n');
let cases = 0, skipped = 0, bugs = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let base;
  try { base = sigText(src); } catch { continue; }
  const spans = [];
  try { lex(src, null, (a, b) => spans.push([a, b])); } catch { continue; }
  for (let round = 0; round < 5; round++) {
    const m = mutate(src, spans);
    let ms;
    try { ms = sigText(m); } catch { skipped++; continue; }
    if (ms !== base) { skipped++; continue; }
    cases++;
    let once;
    try { once = format(m); } catch (e) {
      bugs++;
      console.log('BUG: format threw on token-equivalent comment mutation of', f, '-', e.message);
      continue;
    }
    // Token stream must survive formatting too.
    let fs;
    try { fs = sigText(once); } catch (e) {
      bugs++;
      console.log('BUG: formatted output no longer lexes for', f, '-', e.message);
      continue;
    }
    if (fs !== ms) { bugs++; console.log('BUG: formatting changed the token stream for', f); }
    if (format(once) !== once) { bugs++; console.log('IDEMPOTENCE BUG on comment mutation of', f); }
  }
}
console.log(`comment fuzz done: ${cases} valid mutations, ${skipped} discarded, ${bugs} bugs`);
process.exit(bugs ? 1 : 0);
