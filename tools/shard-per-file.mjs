// A test reporter that records how many results each test file actually produced.
//
// The TAP reporter cannot answer that question. When a file yields no tests at all, node emits one
// passing result whose name is the file's own path, and counts it in "# tests": a file that measured
// nothing is indistinguishable from a file that passed, and the shard total still looks healthy. The
// compiler lane hit exactly that with vec_alias.test.js - 0 tests inside a chunk that read as green,
// 33 of 33 when run alone.
//
// Every result carries the file it came from, so this reporter attributes each one and writes the
// counts to RUU_PER_FILE_OUT. A file whose only result is that file-level line is recorded with zero
// results, which is the state shard-per-file-check.mjs turns red.
//
//   --test-reporter=./tools/shard-per-file.mjs --test-reporter-destination=/dev/null
//
// Nothing is yielded: the TAP reporter on stdout stays the record of the run, and this one only
// writes its JSON.
import { writeFileSync } from 'node:fs';

const out = process.env.RUU_PER_FILE_OUT;

const rel = (file) => {
  if (!file) return file;
  const cwd = process.cwd() + '/';
  return file.startsWith(cwd) ? file.slice(cwd.length) : file;
};

export default async function shardPerFile(source) {
  const files = new Map();
  const entry = (file) => {
    let e = files.get(file);
    if (!e) {
      e = { pass: 0, fail: 0, skipped: 0, cancelled: 0, fileFailure: false };
      files.set(file, e);
    }
    return e;
  };
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const d = ev.data || {};
    const file = rel(d.file);
    if (!file) continue;
    // The file-level line node synthesises for a file that produced nothing is named after the file.
    // It is not a result, so it is counted separately and never as a passing test.
    const isFileLine = d.name === d.file || d.name === file;
    const e = entry(file);
    if (isFileLine) {
      if (ev.type === 'test:fail') e.fileFailure = true;
      continue;
    }
    if (ev.type === 'test:fail') {
      if (d.cancelled) e.cancelled += 1;
      else e.fail += 1;
    } else if (d.skip !== undefined && d.skip !== false) {
      e.skipped += 1;
    } else {
      e.pass += 1;
    }
  }
  if (out) {
    writeFileSync(out, JSON.stringify({ files: Object.fromEntries(files) }, null, 2) + '\n');
  }
}
