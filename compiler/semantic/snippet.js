// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Renders one diagnostic as `file:line:col: severity[code]: message` followed by the source
// line and a caret under the column. `src` is the text of the file the diagnostic is in.
// Tabs in the line are kept as they are in the caret padding so the caret lines up.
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
  const lead = text.slice(0, col - 1).replace(/[^\t]/g, ' ');
  return `${head}\n ${pad} |\n ${gutter} | ${text}\n ${pad} | ${lead}^`;
}
