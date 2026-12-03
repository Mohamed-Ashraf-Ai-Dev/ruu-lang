// Differential fuzz for ruu fmt: mutate corpus files with whitespace noise that cannot
// change either the token stream or the canonical layout (random leading indentation,
// random trailing spaces/tabs, extra blank lines inside existing blank runs), then require
// format(mutated) === format(original) and format(format(mutated)) === format(mutated).
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { format } from '../compiler/format/formatter.js';
import { lex } from '../compiler/lexer/lexer.js';

let seed = Number(process.env.FUZZ_SEED ?? 0xC0FFEE);
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const sig = (src) => {
  const spans = [];
  const toks = lex(src, null, (a, b) => spans.push([a, b]));
  return {
    spans,
    text: toks.map((t) => [t.kind, String(t.value), t.parts ? t.parts.map((p) => p.text ?? p.expr).join('') : ''].join('|')).join('\n'),
  };
};

const INDENTS = ['', ' ', '  ', '    ', '        ', '\t', ' \t ', '      '];

// Per-line flag: does this line start inside a block comment? Blank runs inside a block
// comment are comment layout, which fmt preserves, so extending them is NOT an invariant.
const commentStartLines = (src, spans) => {
  const masked = src.split('');
  for (const [a, b] of spans) for (let i = a; i < b; i++) if (masked[i] !== '\n') masked[i] = ' ';
  const lines = masked.join('').split('\n');
  const flags = [];
  let depth = 0;
  for (const line of lines) {
    flags.push(depth > 0);
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (depth > 0) {
        if (c === '/' && line[i + 1] === '*') { depth++; i++; }
        else if (c === '*' && line[i + 1] === '/') { depth--; i++; }
        continue;
      }
      if (c === '/' && line[i + 1] === '/') break;
      if (c === '/' && line[i + 1] === '*') { depth = 1; i++; }
    }
  }
  return flags;
};

function mutate(src, spans) {
  const lines = src.split('\n');
  const inComment = commentStartLines(src, spans);
  const out = [];
  let offset = 0, idx = 0;
  let prevOutBlank = true; // start-of-file blanks are dropped, so extending that run is also invariant
  for (const raw of lines) {
    const commentLine = inComment[idx++];
    const start = offset;
    offset += raw.length + 1;
    // Lines inside a multi-line string are content: never touch them.
    const interior = spans.some(([a, b]) => a < start && b > start) ||
      spans.some(([a, b]) => a <= start + raw.length && b > start + raw.length);
    let line = raw;
    if (!interior) {
      if (rnd() < 0.6 && line.trim() !== '') line = pick(INDENTS) + line.trimStart();
      if (rnd() < 0.4 && line.trim() !== '') line = line + pick([' ', '   ', '\t']);
    }
    out.push(line);
    // Extra blanks only extend an existing blank run outside comments, which fmt
    // collapses to one anyway. A blank added where none existed, or inside a block
    // comment, legitimately changes the output.
    if (!commentLine && prevOutBlank && line.trim() === '' && rnd() < 0.7) out.push('');
    prevOutBlank = out[out.length - 1].trim() === '';
  }
  return out.join('\n');
}

const files = execSync('find examples compiler/stdruu -name "*.ruu"').toString().trim().split('\n');
let cases = 0, skipped = 0, bugs = 0, idemBugs = 0;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  let base;
  try { base = sig(src); } catch { continue; }
  const canonical = format(src);
  for (let round = 0; round < 5; round++) {
    const m = mutate(src, base.spans);
    let ms;
    try { ms = sig(m); } catch { skipped++; continue; }
    if (ms.text !== base.text) { skipped++; continue; }
    cases++;
    let fm;
    try { fm = format(m); } catch (e) {
      bugs++;
      console.log('BUG: format threw on token-equivalent mutation of', f, e.message);
      continue;
    }
    if (format(fm) !== fm) { idemBugs++; console.log('IDEMPOTENCE BUG on mutation of', f); }
    if (fm !== canonical) {
      bugs++;
      if (bugs <= 3) {
        console.log('BUG: canonical form moved for', f);
        const a = canonical.split('\n'), b = fm.split('\n');
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          if (a[i] !== b[i]) { console.log(`line ${i}: want ${JSON.stringify(a[i])} got ${JSON.stringify(b[i])}`); break; }
        }
      }
    }
  }
}
console.log(`fuzz done: ${cases} valid noise mutations, ${skipped} discarded, ${bugs} canonical-moved bugs, ${idemBugs} idempotence bugs`);
process.exit(bugs || idemBugs ? 1 : 0);
