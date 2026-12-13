// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Builds the dictionary database that ships in the APK, from a source JSON file:
//
//   node apps/dictionary/tools/build_data.mjs <source.json> <out-dir>
//
// The source is the public-domain Webster's Revised Unabridged Dictionary (1913) as a flat
// JSON object { "word": "definition", ... }. Two files come out, both JSON:
//
//   dictionary.json     the index the app parses at startup: source, licence, count, the
//                       sorted headwords as ONE newline-separated JSON string, and the byte
//                       offset of each entry inside definitions.ndjson as another. Two big
//                       strings parse in milliseconds; an array of 102,217 strings takes 28
//                       seconds, which is the whole reason for this shape (see README).
//   definitions.ndjson  one JSON string per line: the definition of headword i is on line i,
//                       at offset i in the index. Read with a byte range, never parsed whole.
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [, , srcPath, outDir] = process.argv;
if (!srcPath || !outDir) {
  console.error('usage: node apps/dictionary/tools/build_data.mjs <source.json> <out-dir>');
  process.exit(2);
}

const SOURCE = {
  name: "Webster's Revised Unabridged Dictionary (1913)",
  edition: 'G. & C. Merriam Co., 1913',
  license: 'public domain',
  license_note: 'Published 1913 in the United States; copyright expired. Definitions are reproduced verbatim.',
  conversion: 'matthewreagan/WebstersEnglishDictionary (JSON conversion of the public-domain text)',
};

const raw = JSON.parse(readFileSync(srcPath, 'utf8'));
const words = Object.keys(raw).sort();
const defs = [];
const offsets = [];
let pos = 0;
for (const w of words) {
  const text = String(raw[w]).replace(/\r\n/g, '\n').trim();
  if (text.length === 0) continue;
  const line = JSON.stringify(text) + '\n';
  offsets.push(pos);
  pos += Buffer.byteLength(line, 'utf8');
  defs.push(line);
}
const kept = offsets.length;
const index = {
  version: 1,
  source: SOURCE.name,
  edition: SOURCE.edition,
  license: SOURCE.license,
  license_note: SOURCE.license_note,
  conversion: SOURCE.conversion,
  count: kept,
  words: words.slice(0, kept).join('\n'),
  offsets: offsets.join('\n'),
};

mkdirSync(outDir, { recursive: true });
const indexPath = join(outDir, 'dictionary.json');
const defsPath = join(outDir, 'definitions.ndjson');
writeFileSync(indexPath, JSON.stringify(index));
writeFileSync(defsPath, defs.join(''));

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
for (const p of [indexPath, defsPath]) {
  console.log(`${p}  ${statSync(p).size} bytes  sha256 ${sha(p)}`);
}
console.log(`entries ${kept}  (source keys ${words.length}, dropped ${words.length - kept} with an empty definition)`);
console.log(`words blob ${Buffer.byteLength(index.words)} bytes, offsets blob ${Buffer.byteLength(index.offsets)} bytes`);
