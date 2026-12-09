// Print, for every failing test in a TAP stream, the file it was in and the assertion it made.
//
// Why this exists: the two-lane gate (#47) uploads each lane's counts and file list, and those carry
// the names of the failing tests but not one word of what they asserted. Run 48315230747 at 25af75cd
// went red on tests/device_camera_loop.test.js with three failures, and the run could not say what
// any of them asserted; the same file run locally at the same head failed differently. A gate that
// names a test and not its assertion sends the reader to re-run the suite, and a re-run is where a
// flake turns into an argument.
//
// The TAP node's reporter writes for a multi-file run carries the file in each failure's `location:`
// field, which is the one thing the old gate never read.
//
//   node tools/tap-failures.mjs "$RUNNER_TEMP/lane.tap"
//   node tools/tap-failures.mjs "$RUNNER_TEMP/lane.tap" --files "$RUNNER_TEMP/lane.files"
//
// Exit 0 when it produced a report, whatever the report says: this is a reader, not a gate. The gate
// stays red on the tests themselves, so a second thing failing here could only ever hide the first.
import { readFileSync, existsSync } from 'node:fs';

const argv = process.argv.slice(2);
const path = argv.find((a) => !a.startsWith('--'));
const flag = (name) => {
  const i = argv.indexOf('--' + name);
  return i === -1 ? null : (argv[i + 1] ?? null);
};

if (!path) {
  console.error('usage: node tools/tap-failures.mjs <tap-file> [--files <lane.files>]');
  process.exit(2);
}
if (!existsSync(path)) {
  // A missing TAP is a finding of its own: the lane never wrote one, so nothing about this lane's
  // tests can be read. Say that rather than printing an empty report that looks like no failures.
  console.log(`no TAP file at ${path}, so this lane's failures cannot be named.`);
  process.exit(0);
}

const lines = readFileSync(path, 'utf8').split('\n');

// The reporter's failure block: `not ok N - name`, then an indented YAML block closed by `  ...`.
// Nested subtests are indented, so the match allows leading whitespace and the field names are read
// off the block's own indent rather than from a fixed column.
const FAIL = /^(\s*)not ok (\d+) - (.*)$/;
const END = /^\s*\.\.\.\s*$/;
const failures = [];

for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(FAIL);
  if (!m) continue;
  const indent = m[1].length;
  const f = { name: m[3], file: null, location: null, fields: {}, error: [] };
  // Read the block. It starts after a `---` line and ends at the matching `...`, both at the same
  // indent as the `not ok` line's own body (the reporter indents them by two relative to `not ok`).
  let j = i + 1;
  let inError = false;
  for (; j < lines.length; j++) {
    const line = lines[j];
    if (line.trim() === '---' && !inError) { inError = false; continue; }
    if (END.test(line)) break;
    if (new RegExp(`^\\s{0,${indent + 1}}(not ok|ok )\\d+ - `).test(line)) break;
    if (new RegExp(`^\\s{0,${indent + 1}}# Subtest: `).test(line)) break;
    const trimmed = line.trimStart();
    if (inError) {
      // Inside a `error: |-` block everything belongs to the message until a field line appears.
      if (/^[a-zA-Z]+:/.test(trimmed) && !/^\s{4,}/.test(line)) { inError = false; }
      else { f.error.push(trimmed); continue; }
    }
    const kv = trimmed.match(/^([a-zA-Z_]+):\s?(.*)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    if (key === 'error' && /^\|-?$/.test(value.trim())) { inError = true; continue; }
    if (key === 'stack') { inError = false; continue; }
    if (key === 'location') { f.location = value.replace(/^'|'$/g, ''); continue; }
    if (key === 'error') { f.fields.error = value; continue; }
    f.fields[key] = value;
  }
  if (f.location) {
    // location is `/path/to/file.test.js:12:3`; the file is what the reader needs, the line is a bonus.
    const at = f.location.match(/^(.*?):(\d+):(\d+)$/);
    f.file = at ? at[1] : f.location;
    f.line = at ? at[2] : null;
  }
  failures.push(f);
  i = j;
}

const laneFiles = flag('files');
let known = null;
if (laneFiles && existsSync(laneFiles)) {
  known = new Set(readFileSync(laneFiles, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));
}

const byFile = new Map();
for (const f of failures) {
  const key = f.file ?? '(file not stated in the TAP)';
  if (!byFile.has(key)) byFile.set(key, []);
  byFile.get(key).push(f);
}

const tail = lines.filter((l) => /^RUU-RUN: /.test(l)).pop();
console.log(`# ${failures.length} failing test(s) in ${byFile.size} file(s), from ${path}`);
if (tail) console.log(`# ${tail}`);

for (const [file, list] of byFile) {
  const short = file.replace(/^.*\/(tests\/|examples\/)/, '$1');
  console.log('');
  console.log(`FILE ${short}`);
  if (known && !known.has(short) && !known.has(file)) {
    // A failure in a file this lane was not given is a finding: it means the TAP came from somewhere
    // other than the list the lane ran, and the counts and this report are describing different runs.
    console.log(`  NOTE this file is not in the lane's own list (${laneFiles}), so the TAP and the list disagree`);
  }
  for (const f of list) {
    console.log(`  FAIL ${f.name}${f.line ? ` (line ${f.line})` : ''}`);
    if (f.fields.operator) console.log(`       operator: ${f.fields.operator.replace(/^'|'$/g, '')}`);
    if (f.fields.expected !== undefined) console.log(`       expected: ${f.fields.expected}`);
    if (f.fields.actual !== undefined) console.log(`       actual:   ${f.fields.actual}`);
    if (f.fields.error) console.log(`       error:    ${f.fields.error}`);
    for (const line of f.error) {
      if (!line.trim()) continue;
      console.log(`       ${line}`);
    }
  }
}

if (failures.length === 0) console.log('no failing test in this TAP');
