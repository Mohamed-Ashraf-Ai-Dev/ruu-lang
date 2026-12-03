// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { lex } from '../lexer/lexer.js';

// `ruu fmt`: the canonical layout of a Ruu source file.
//
// What it does, exactly:
//   - re-indents every line from the nesting of braces and brackets, two spaces per level,
//   - removes trailing whitespace (before an optional carriage return),
//   - collapses runs of blank lines to one, drops blank lines at the start and end of the
//     file, and keeps lines that sit inside a block comment or a multi-line string byte
//     for byte (a blank line there is content, not spacing),
//   - ends the file with exactly one newline.
//
// What it does not do: it never re-flows a line, never re-spaces an expression and never
// reorders anything. Every character of code, every comment and every string literal stays
// byte for byte as it was; only the whitespace at the start and end of a line is decided
// here. That is deliberate: this file cannot drop a comment or change what a program means,
// which a token-rewriting formatter would have to be very careful about, because the lexer
// throws comments away.
//
// Formatting is idempotent: running it twice gives the same text as running it once, which
// `ruu fmt --check` relies on.

const INDENT = '  ';

// One line's worth of scanning state, so a block comment that spans lines does not throw
// the depth count off.
export function format(src) {
  // A byte order mark is not program text. The lexer strips it before reporting spans, so
  // it is stripped here too and put back afterwards; otherwise every span would sit one
  // byte to the left of the text it describes.
  const bom = src.charCodeAt(0) === 0xFEFF;
  if (bom) src = src.slice(1);
  // The lexer owns string/interpolation boundaries. Mask whole tokens for bracket
  // counting, and preserve every byte on continuation lines, including blank lines.
  const spans = [];
  lex(src, null, (start, end) => spans.push([start, end]));
  const masked = src.split('');
  for (const [start, end] of spans) for (let i=start; i<end; i++) {
    if (masked[i] !== '\n') masked[i] = ' ';
  }
  const scanLines = masked.join('').split('\n');
  const lines = src.split('\n');
  let offset = 0, lineIndex = 0;
  // Spans come from the lexer in ascending, non-overlapping order, so the span covering a
  // line is found by moving a pointer forward, never by rescanning them all per line.
  let spanIdx = 0;
  const out = [];
  let depth = 0;
  let commentDepth = 0;
  let blank = 0;

  for (const raw of lines) {
    const start = offset;
    const lineEnd = start + raw.length;
    offset = lineEnd + 1;
    // A line is a continuation when a string token reaches across its start, and an open
    // string when one reaches across its end; either way every byte of it is content.
    while (spanIdx < spans.length && spans[spanIdx][1] <= start) spanIdx++;
    const continuation = spanIdx < spans.length && spans[spanIdx][0] < start;
    let q = spanIdx;
    while (q < spans.length && spans[q][1] <= lineEnd) q++;
    const openString = q < spans.length && spans[q][0] <= lineEnd;
    const scanCode = scanLines[lineIndex++].trimStart();
    // Trailing spaces and tabs go, but a carriage return that ends the line stays: it is
    // the line ending, not trailing whitespace. Lines continued by a multi-line string
    // keep every byte, because their whitespace is string content.
    const trimmed = continuation || openString ? raw : raw.replace(/[ \t]+(\r?)$/, '$1');
    const code = trimmed.trimStart();

    if (code === '' && commentDepth === 0 && !continuation && !openString) {
      blank++;
      continue;
    }

    const scan = scanLine(scanCode, commentDepth);
    commentDepth = scan.commentDepth;

    // A line that starts by closing sits at the level it closes, not inside it. Contract
    // lines belong to the function whose header they follow, so they sit one level in even
    // though the opening brace has not been seen yet.
    const contract = /^(require|ensure)\b/.test(code);
    const level = Math.max(0, depth - (scan.closesFirst ? 1 : 0)) + (contract ? 1 : 0);

    if (blank > 0 && out.length > 0) out.push('');
    blank = 0;

    // A line with no code of its own (blank inside a block comment) stays empty rather
    // than becoming a run of indent spaces.
    out.push(continuation ? raw : code === '' ? '' : INDENT.repeat(level) + code);
    depth = Math.max(0, depth + scan.opens - scan.closes);
  }

  while (out.length && out[out.length - 1] === '') out.pop();
  return (bom ? '\uFEFF' : '') + out.join('\n') + '\n';
}

// Counts the brackets a line opens and closes, ignoring what sits inside strings and
// comments, and says whether the line starts by closing the level it is on. Block comments
// nest in Ruu, so the comment state carried between lines is a depth, not a flag: without
// that, the first `*/` of an inner comment would expose the rest of the outer one as code.
function scanLine(line, startingCommentDepth) {
  let opens = 0, closes = 0, commentDepth = startingCommentDepth;
  let firstMeaningful = null;

  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (commentDepth > 0) {
      if (c === '/' && line[i + 1] === '*') { commentDepth++; i++; }
      else if (c === '*' && line[i + 1] === '/') { commentDepth--; i++; }
      continue;
    }
    if (c === '/' && line[i + 1] === '/') break;
    if (c === '/' && line[i + 1] === '*') { commentDepth = 1; i++; continue; }
    if (c === '"') {
      if (firstMeaningful === null) firstMeaningful = '"';
      i++;
      while (i < line.length && line[i] !== '"') { if (line[i] === '\\') i++; i++; }
      continue;
    }
    if (c === "'") {
      if (firstMeaningful === null) firstMeaningful = "'";
      i++;
      while (i < line.length && line[i] !== "'") { if (line[i] === '\\') i++; i++; }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') continue;
    if (firstMeaningful === null) firstMeaningful = c;
    if (c === '{' || c === '(' || c === '[') opens++;
    else if (c === '}' || c === ')' || c === ']') closes++;
  }

  return { opens, closes, commentDepth, closesFirst: firstMeaningful === '}' || firstMeaningful === ')' || firstMeaningful === ']' };
}
