// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Renders one diagnostic as `file:line:col: severity[code]: message` followed by the source
// line and a caret under the column. `src` is the text of the file the diagnostic is in.
// The padding under the line follows what a terminal actually draws, not the character
// count: a tab stays a tab, a combining mark (an Arabic diacritic, a Quranic mark) takes no
// column, and a wide character (CJK, emoji) takes two. Counting characters instead leaves
// the caret in the wrong place on any line with either.

// A code point that draws on top of the one before it and so occupies no column of its own.
function isZeroWidth(cp) {
  return (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) || cp === 0x05bf || (cp >= 0x05c1 && cp <= 0x05c2) ||
    (cp >= 0x0610 && cp <= 0x061a) || (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 ||
    (cp >= 0x06d6 && cp <= 0x06ed) || cp === 0x0711 || (cp >= 0x0730 && cp <= 0x074a) ||
    (cp >= 0x07a6 && cp <= 0x07b0) || (cp >= 0x0816 && cp <= 0x082d) || (cp >= 0x08d3 && cp <= 0x08ff) ||
    cp === 0x0e31 || (cp >= 0x0e34 && cp <= 0x0e3a) || (cp >= 0x0e47 && cp <= 0x0e4e) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) || (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x20d0 && cp <= 0x20f0) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0x200b && cp <= 0x200f) || cp === 0xfeff;
}

// A code point a terminal draws two columns wide (East Asian wide and fullwidth, emoji).
function isWide(cp) {
  return (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) || (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) || (cp >= 0x20000 && cp <= 0x3fffd);
}
export function renderDiagnostic(file, src, d) {
  const sev = d.severity ?? 'error';
  const code = d.code ? `[${d.code}]` : '';
  const msg = String(d.message).replace(new RegExp(`^${d.line}:${d.col}: `), '');
  const head = `${d.file ?? file}:${d.line}:${d.col}: ${sev}${code}: ${msg}`;
  if (typeof src !== 'string' || !(d.line >= 1)) return head;
  const lines = src.replace(/^\uFEFF/, '').split(/\r?\n/);
  const text = lines[d.line - 1];
  if (text === undefined) return head;
  const gutter = String(d.line);
  const pad = ' '.repeat(gutter.length);
  const col = Math.max(1, Math.min(d.col || 1, text.length + 1));
  const lead = Array.from(text.slice(0, col - 1)).map((ch) => {
    if (ch === '\t') return '\t';
    const cp = ch.codePointAt(0);
    if (isZeroWidth(cp)) return '';
    return isWide(cp) ? '  ' : ' ';
  }).join('');
  return `${head}\n ${pad} |\n ${gutter} | ${text}\n ${pad} | ${lead}^`;
}
