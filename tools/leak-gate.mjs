#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The leak gate's reader: run tools/leak-check.mjs on one backend and decide whether it measured
// the shapes the tool's own table declares, on top of what the tool's exit code says.
//
// Why this is a file and not a heredoc inside ci.yml: an inline reader cannot be run or broken
// locally. This one was run against a clean tree and then against eight broken inputs, and each of
// the five refusals below was seen catching its own case before the job that uses it existed.
//
// The tool exits 1 when a measured shape leaks, and that is all it exits for. On main today line 137
// is process.exit(regressions.length ? 1 : 0) where regressions counts only rows with no error, so a
// shape that could not build or run is printed as SKIPPED and the tool exits 0 - a pipeline that
// trusts the exit code alone calls that a pass. The refusals here are the difference between a tool
// that can fail and a gate that does:
//
//   1. the tool must exit 0. Exit 1 is a regression; exit 2 is the reader refusing to answer. Both
//      are red, and a refusal a pipeline treats as a skip is a green that measured nothing.
//   2. no row may be SKIPPED.
//   3. the shape list must be exactly the tool's table, once each, with the expectation the table
//      gives each row, on the backend this run asked for.
//   4. every freed row must be at or under the 8 B/iteration bar, read from the log rather than
//      inferred from the exit code, so the gate does not depend on the tool's own comparison.
//   5. the log's n and threshold must be the ones this run asked for. The bar belongs to the reader
//      that produced the number: the same page-granularity noise that is a few bytes an iteration at
//      n=100000 reads as tens of bytes at n=1000, where five of the shapes are over the bar on a
//      clean tree.
//
// --informational prints the same table and refuses nothing. It is for the js and wasm rows in the
// nightly leg, which are node's peak RSS: an upper bound the tool never passes or fails, so a row
// that cannot go red is not evidence. Those rows are worth having as information under a heading
// that says they are not gated; the same rows inside a green gate would be a lie by adjacency.
//
// The expected set is derived from the tool's own table (tools/leak/shapes.mjs), not typed here. A
// count written beside the thing it counts goes stale the moment the table grows, and the stale copy
// then calls a correctly measured new row "unexpected" - a gate that reds the wrong tree.
// The names that must never vanish are a second copy on purpose, but a PRESENCE check and never an
// equality: a shape deleted from the table still reds the gate, because it drops out of the table
// and out of MUST_HAVE's presence check, while a shape added to the table needs no edit here.
//
// usage:
//   node tools/leak-gate.mjs --backend=llvm --n=100000                 # gating
//   node tools/leak-gate.mjs --backend=js   --n=1000000 --informational
//   node tools/leak-gate.mjs --check-only FILE --backend=llvm --n=100000   # a captured log
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The shapes that must never disappear from the tool's table. Presence only: this is what catches a
// deletion, and it is deliberately not the expected set.
const MUST_HAVE = [
  'vecint', 'vecgrow', 'string', 'vecstring', 'structstring',
  'closurevec', 'movevec', 'vecvec', 'stringarg', 'veccallback',
];
const EXPECTED = SHAPES.map((s) => s.shape);
const EXPECT_OF = new Map(SHAPES.map((s) => [s.shape, s.expect]));
const BAR = 8;

const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const backend = argOf('backend', 'llvm');
const n = Number(argOf('n', '100000'));
const checkOnly = argOf('check-only', '');
const logPath = argOf('log', join(root, `leak-gate-${backend}.json`));
const informational = process.argv.includes('--informational');

const failures = [];
const fail = (check, why) => { failures.push(`${check}: ${why}`); console.log(`FAIL ${check}: ${why}`); };
const ok = (check, note = '') => console.log(`ok   ${check}${note ? `: ${note}` : ''}`);
const info = (note) => console.log(`INFO ${note}`);

// The run, and the tool's own exit code
let doc = null;
if (checkOnly) {
  console.log(`leak gate: checking a captured log, ${checkOnly} (backend ${backend}, n=${n})`);
  try {
    doc = JSON.parse(readFileSync(checkOnly, 'utf8'));
  } catch (e) {
    fail('log readable', `${checkOnly} is not JSON: ${e.message}`);
  }
} else {
  console.log(`leak gate: node tools/leak-check.mjs --backend=${backend} --n=${n} --json`);
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), `--backend=${backend}`, `--n=${n}`, '--json'], {
    encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024,
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  writeFileSync(logPath, out);
  console.log(`leak check exited ${r.status}${r.signal ? ` (signal ${r.signal})` : ''}; output kept at ${logPath}`);
  if (informational) {
    if (r.status === 0) info(`the tool exited 0 (not gated)`);
    else info(`the tool exited ${r.status} - reported, not gated`);
  } else if (r.status === 0) ok('tool exit', '0');
  else {
    fail('tool exit', `exit ${r.status} - ${
      r.status === 1 ? 'a shape is over the bar, which is a regression'
        : r.status === 2 ? 'the reader refused to answer, which is a red and never a skip'
          : 'the tool did not finish'}; the whole output is at ${logPath}`);
  }
  try {
    doc = JSON.parse(r.stdout || '');
  } catch {
    if (informational) info('the tool wrote no readable JSON; nothing to report for this backend');
    else fail('tool output', `stdout is not the --json document, so nothing below could be checked; output at ${logPath}`);
  }
}

if (doc) {
  const rows = Array.isArray(doc.rows) ? doc.rows : [];
  const head = informational ? 'NOT GATED' : 'gated';
  console.log(`backend ${backend}, n = ${doc.n}, bar ${doc.threshold} B/iteration, ${rows.length} rows (${head})`);
  console.log('backend      shape          expect  peak(n)  peak(2n)  B/iteration  result');
  const mb = (b) => (typeof b === 'number' ? (b / 1048576).toFixed(1) : '-').padStart(8);
  for (const r of rows) {
    const result = r.error ? `SKIPPED: ${String(r.error).slice(0, 160)}`
      : r.backend !== 'llvm' ? 'upper bound (node GC)'
        : r.expect === 'freed' && r.perIter > (doc.threshold ?? BAR) ? 'LEAK (regression)' : 'zero';
    console.log(`${String(r.backend).padEnd(12)} ${String(r.shape).padEnd(14)} ${String(r.expect).padEnd(7)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${typeof r.perIter === 'number' ? r.perIter.toFixed(1).padStart(11) : ''.padStart(11)}  ${result}`);
  }

  if (informational) {
    const skipped = rows.filter((r) => r.error);
    const over = rows.filter((r) => r.expect === 'freed' && typeof r.perIter === 'number' && r.perIter > (doc.threshold ?? BAR));
    info(`informational: ${rows.length} of ${EXPECTED.length} shapes reported${skipped.length ? `, ${skipped.length} did not run (${skipped.map((r) => r.shape).join(', ')})` : ''}${over.length ? `, ${over.length} over the bar (${over.map((r) => r.shape).join(', ')})` : ''}`);
    info('these rows are node peak RSS, an upper bound the tool never passes or fails: they are information, and the llvm leg is the verdict');
  } else {
    // 5. the loop length and the bar this run asked for
    if (doc.n === n) ok('loop length', `n=${doc.n}`);
    else fail('loop length', `the log says n=${doc.n}, and this run asked for n=${n}: a shorter loop turns page-granularity noise into tens of bytes an iteration`);
    if (doc.threshold === BAR) ok('bar', `${doc.threshold} B/iteration`);
    else fail('bar', `the log says threshold=${doc.threshold}, and the agreed bar is ${BAR} B/iteration`);

    // 2. nothing skipped
    const skipped = rows.filter((r) => r.error);
    if (skipped.length === 0) ok('no skipped shape', `${rows.length} rows all measured`);
    else fail('no skipped shape', `${skipped.length} of ${rows.length} did not measure: ${skipped.map((r) => `${r.shape} (${String(r.error).slice(0, 120)})`).join('; ')}`);

    // 3. exactly the tool's table, once each, with the table's expectation, on this backend. The
    // expected set is the table's, so its size is whatever the table says today.
    const got = rows.map((r) => r.shape);
    const dupes = got.filter((s, i) => got.indexOf(s) !== i);
    const vanished = MUST_HAVE.filter((s) => !EXPECTED.includes(s));
    const missing = EXPECTED.filter((s) => !got.includes(s));
    const extra = got.filter((s) => !EXPECTED.includes(s));
    const wrongBackend = rows.filter((r) => r.backend !== backend).map((r) => `${r.shape} on ${r.backend}`);
    const wrongExpect = rows.filter((r) => EXPECT_OF.has(r.shape) && r.expect !== EXPECT_OF.get(r.shape))
      .map((r) => `${r.shape} ${r.expect} but the table says ${EXPECT_OF.get(r.shape)}`);
    if (!dupes.length && !missing.length && !extra.length && !wrongBackend.length && !wrongExpect.length && !vanished.length) {
      ok('shape list', `all ${EXPECTED.length} shapes in the tool's table, once each, on ${backend}`);
    } else {
      fail('shape list', [
        vanished.length ? `gone from the tool's table: ${vanished.join(', ')}` : '',
        missing.length ? `missing ${missing.join(', ')}` : '',
        extra.length ? `unexpected ${extra.join(', ')}` : '',
        dupes.length ? `duplicated ${[...new Set(dupes)].join(', ')}` : '',
        wrongBackend.length ? `wrong backend ${wrongBackend.join(', ')}` : '',
        wrongExpect.length ? `expectation disagrees with the table: ${wrongExpect.join(', ')}` : '',
        `${got.length} rows against a table of ${EXPECTED.length}`,
      ].filter(Boolean).join('; '));
    }

    // 4. every freed shape at or under the bar, read from the log
    const over = rows.filter((r) => r.expect === 'freed' && typeof r.perIter === 'number' && r.perIter > BAR);
    const unmeasured = rows.filter((r) => r.expect === 'freed' && typeof r.perIter !== 'number');
    if (!over.length && !unmeasured.length) {
      const worst = rows.filter((r) => typeof r.perIter === 'number').sort((a, b) => b.perIter - a.perIter)[0];
      ok('every shape under the bar', worst ? `worst ${worst.shape} ${worst.perIter.toFixed(1)} B/iteration` : 'no rows');
    } else {
      fail('every shape under the bar', [
        over.length ? `over: ${over.map((r) => `${r.shape} ${r.perIter.toFixed(1)}`).join(', ')} B/iteration` : '',
        unmeasured.length ? `no per-iteration figure: ${unmeasured.map((r) => r.shape).join(', ')}` : '',
      ].filter(Boolean).join('; '));
    }
  }
}

if (informational) {
  console.log('LEAK GATE: informational run, not part of the verdict');
  process.exit(0);
}
console.log(failures.length === 0 ? 'LEAK GATE PASSED' : `LEAK GATE FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'}`);
process.exit(failures.length === 0 ? 0 : 1);
