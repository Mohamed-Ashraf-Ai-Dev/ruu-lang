// Dump the string-parameter classification for a file: one line per call site, then the totals.
// Stage 1 of the parameter-ownership work. The analysis is used by nothing; this is how it is read.
import { readFileSync } from 'node:fs';
import { parse } from '../compiler/parser/parser.js';
import { classifyFile } from '../compiler/analysis/param_escape.js';
const [file] = process.argv.slice(2);
if (!file) { console.error('usage: node tools/param-classes.mjs <file.ruu>'); process.exit(2); }
const r = classifyFile(parse(readFileSync(file, 'utf8')));
for (const c of r.calls) console.log(`${c.fn}:${c.line}:${c.col}  ${c.callee}(arg ${c.argIndex}${c.argRoot ? ' ' + c.argRoot : ''})  ${c.cls}`);
const t = r.totals;
console.log(`calls ${r.calls.length}  borrow-read ${t['borrow-read']}  borrow-store ${t['borrow-store']}  escapes ${t.escapes}  unknown ${t.unknown}`);
