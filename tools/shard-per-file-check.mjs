// Refuse to call a shard green when one of its files produced no results, or when the shard was cut
// off before it finished.
//
// Two things a shard's TAP total cannot answer on its own:
//
//   * did every file I was given actually run? A file that yields nothing still contributes one
//     passing result named after itself, so the total stays non-zero and the shard reads as a pass.
//     The compiler lane hit exactly that with vec_alias.test.js - 0 tests inside a chunk that read
//     as green, 33 of 33 when run alone.
//   * did the shard reach its own end? A run killed at its cap leaves a partial record behind, and a
//     partial record of a green-looking prefix is the most convincing false green there is.
//
// The per-file record comes from tools/shard-per-file.mjs, which attributes every result to its
// file. The completion line comes from tests/run-tests.mjs, which prints it only when it reached its
// own summary.
//
//   node tools/shard-per-file-check.mjs <perfile.json> <shard-files.txt> <tap> <shard> <total>
//
// Exit 0 only when the shard finished, every file in the list produced at least one result, and the
// record covers exactly the list.
import { readFileSync } from 'node:fs';

const [perFile, listFile, tapFile, shardArg, totalArg] = process.argv.slice(2);
if (!perFile || !listFile || !tapFile || !shardArg || !totalArg) {
  console.error('usage: node tools/shard-per-file-check.mjs <perfile.json> <shard-files.txt> <tap> <shard> <total>');
  process.exit(2);
}
const label = `shard ${shardArg} of ${totalArg}`;

let tap = '';
try {
  tap = readFileSync(tapFile, 'utf8');
} catch (err) {
  console.error(`::error::${label} wrote no log at ${tapFile} (${err.code || err.message}), so it never ran`);
  process.exit(1);
}

let record;
try {
  record = JSON.parse(readFileSync(perFile, 'utf8'));
} catch (err) {
  console.error(`::error::${label} has no per-file record (${perFile}: ${err.code || err.message}), so it never reached the end of its run and nothing in it can be called a pass`);
  process.exit(1);
}

const expected = readFileSync(listFile, 'utf8')
  .split('\n')
  .map((s) => s.trim())
  .filter(Boolean);
if (expected.length === 0) {
  console.error(`::error::${label} was given no files, so it proves nothing`);
  process.exit(1);
}

const counts = record.files || {};
const results = (e) => e.pass + e.fail + e.skipped + e.cancelled;

let bad = 0;
let total = 0;
const silent = [];
for (const file of expected) {
  const e = counts[file];
  if (!e) {
    silent.push(`${file} (no result recorded: the run never reported this file)`);
    continue;
  }
  total += results(e);
  if (results(e) === 0) {
    silent.push(`${file} (0 results${e.fileFailure ? '; the file failed before it could run anything' : ''})`);
  }
}

const unexpected = Object.keys(counts).filter((f) => !expected.includes(f));
const completion = tap.match(/^RUU-RUN: (COMPLETE|INCOMPLETE) - (.*)$/m);

console.log(
  `${label}: ${total} results across ${expected.length} files, ` +
    `${silent.length} file(s) with no results, ${Object.keys(counts).length} file(s) in the record, ` +
    `${completion ? completion[1].toLowerCase() : 'no completion line'}`,
);

// Anything but a completion line means the wrapper never reached its own summary: the shard was cut
// off, and a shard cut off at its cap is not a short pass. Its partial results are not evidence of
// anything either way. A shard whose tests failed also ends here, which is already red; this step
// names the reason rather than leaving it to the lane gate.
if (!completion) {
  console.error(`::error::${label} never printed a completion line, so it was cut off before its own summary and nothing in it can be called a pass`);
  bad = 1;
} else if (completion[1] !== 'COMPLETE') {
  console.error(`::error::${label} did not finish: ${completion[2]} A shard that did not reach its own summary is not a pass, and its partial results do not count towards the union`);
  bad = 1;
}

if (silent.length > 0) {
  console.error(`::error::${label} was given ${expected.length} file(s) and ${silent.length} of them produced nothing, so the shard measured less than it claims`);
  for (const line of silent) console.error(`  ${line}`);
  bad = 1;
}
if (total < expected.length) {
  console.error(`::error::${label} reported ${total} results for ${expected.length} files: fewer results than files means at least one file never ran`);
  bad = 1;
}
if (unexpected.length > 0) {
  console.error(`::error::${label} recorded results for ${unexpected.length} file(s) it was not given, so the selection and the run disagree`);
  for (const f of unexpected) console.error(`  ${f}`);
  bad = 1;
}

process.exit(bad);
