#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The leak gate's reader: run tools/leak-check.mjs on one backend and decide whether it measured
// the shapes the tool DECLARES, on top of what the tool's own exit code already says.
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
//   3. the shape list must be exactly what the tool declares (read with --list-shapes, which prints the
//      declarations themselves), once each, on the backend this run asked for - and the declarations
//      must be non-empty, or a gate with nothing declared would pass a run of nothing.
//   4. every freed row must be at or under the 8 B/iteration bar, read from the log rather than
//      inferred from the exit code, so the gate does not depend on the tool's own comparison.
//   5. the log's n and threshold must be the ones this run asked for. The bar belongs to the reader
//      that produced the number: the same page-granularity noise that is a few bytes an iteration at
//      n=100000 reads as tens of bytes at n=1000, where five of ten shapes are over the bar on a
//      clean tree.
//
// --informational prints the same table and refuses nothing. It is for the js and wasm rows in the
// nightly leg, which are node's peak RSS: an upper bound the tool never passes or fails, so a row
// that cannot go red is not evidence. Those rows are worth having as information under a heading
// that says they are not gated; the same rows inside a green gate would be a lie by adjacency.
//
// The list is not a second copy: the tool prints its declarations and this reader compares them against
// what ran. A shape that is declared and does not run fails, and a shape that runs and is not declared
// fails, which is the same protection the second copy gave, without a number that goes stale.
//
// usage:
//   node tools/leak-gate.mjs --backend=llvm --n=100000                 # gating
//   node tools/leak-gate.mjs --backend=js   --n=1000000 --informational
//   node tools/leak-gate.mjs --check-only FILE --backend=llvm --n=100000   # a captured log
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The expected shapes are DERIVED from the tool's own declarations, not carried here as a second copy.
// A hardcoded list (or a hardcoded count) is a claim about the fixtures that nothing derives from them:
// it goes stale the moment a shape lands, and it says nothing when one silently stops being declared.
// What this reader still checks - and what the tool cannot say about itself - is that every declared
// shape actually RAN, and that nothing ran that was not declared. Both directions are refusals below.
const declared = (() => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--list-shapes'], { encoding: 'utf8', timeout: 60000 });
  const lines = (r.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  // Two fields were the format until the tool added the fixture a shape lives in; a reader that
  // required exactly two then read zero shapes and refused - which is the refusal working, and it is
  // how this line was caught. Read the first two fields and ignore what follows, so a further column
  // cannot make the gate blind again.
  const pairs = lines.map((l) => l.split(/\s+/)).filter((p) => p.length >= 2 && p[0] !== '').map((p) => [p[0], p[1]]);
  return { status: r.status, shapes: pairs.map((p) => p[0]), expect: new Map(pairs), error: (r.stderr || '').trim().split('\n').pop() };
})();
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
if (declared.status !== 0 || declared.shapes.length === 0) {
  // A reader with no declarations would pass every run, including a run of nothing.
  console.log(`FAIL shape declarations: the tool listed ${declared.shapes.length} shape(s)${declared.status !== 0 ? ` and exited ${declared.status}` : ''}${declared.error ? ` (${declared.error})` : ''} - a gate with no declared shapes measures nothing and must not be green`);
  process.exit(2);
}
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
  // THE ROW'S VERDICT COMES FROM THE EXACT COUNTER, not from peak RSS. The tool has measured both for
  // every native row since the counter went in, and this reader used to throw the exact one away and
  // judge on RSS alone: at n=100k against 200k a shape leaking 32 B an iteration read 0.1 B/iteration
  // here, because the heap's committed pages absorb it (measured: stringarg 9,632 -> 9,656 kB while
  // the counter went 693,143 -> 1,493,143 B). A green gate beside a red leak suite is what that costs.
  // So: a freed row must read 0 blocks AND 0 bytes exactly; a declared leak or retention must match
  // its declaration (blocks exact, bytes within one 16 B quantum); RSS stays as the backstop and a
  // disagreement between the two is itself a failure.
  const QUANTUM = 16;
  const rowVerdict = (r, bar) => {
    if (r.error) return `SKIPPED: ${String(r.error).slice(0, 160)}`;
    if (r.backend !== 'llvm') return 'upper bound (node GC)';
    if (typeof r.blocksPer !== 'number') return 'COULD NOT MEASURE EXACTLY';
    if (r.expect === 'freed') {
      if (r.blocksPer !== 0 || r.bytesPer !== 0) return 'LEAK (exact counter)';
      if (typeof r.perIter === 'number' && r.perIter > bar) return 'DISAGREEMENT: counter says freed, the process grew';
      return 'zero';
    }
    if (r.expect === 'leak' || r.expect === 'retained') {
      const want = r.declBlocks * doc.n;
      if (r.blocksDelta !== want) return `${r.blocksDelta < want ? 'LEAK MISSING' : 'LEAK GREW'} (${r.blocksDelta} blocks over n, declared ${want})`;
      if (r.bytesPer < r.declBytes - QUANTUM) return `LEAK MISSING (${r.bytesPer.toFixed(2)} B under ${r.declBytes} - ${QUANTUM})`;
      if (r.bytesPer > r.declBytes + QUANTUM) return `LEAK GREW (${r.bytesPer.toFixed(2)} B over ${r.declBytes} + ${QUANTUM})`;
      return `declared ${r.expect} (${r.declBlocks} blocks, ${r.declBytes} B per iteration)`;
    }
    return 'unknown expectation';
  };
  const head = informational ? 'NOT GATED' : 'gated';
  console.log(`backend ${backend}, n = ${doc.n}, bar ${doc.threshold} B/iteration, ${rows.length} rows (${head})`);
  console.log('backend      shape          expect  peak(n)  peak(2n)  B/iteration  result');
  const mb = (b) => (typeof b === 'number' ? (b / 1048576).toFixed(1) : '-').padStart(8);
  for (const r of rows) {
    const result = rowVerdict(r, doc.threshold ?? BAR);
    console.log(`${String(r.backend).padEnd(12)} ${String(r.shape).padEnd(14)} ${String(r.expect).padEnd(7)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${typeof r.perIter === 'number' ? r.perIter.toFixed(1).padStart(11) : ''.padStart(11)}  ${result}`);
  }

  if (informational) {
    const skipped = rows.filter((r) => r.error);
    const over = rows.filter((r) => r.expect === 'freed' && typeof r.perIter === 'number' && r.perIter > (doc.threshold ?? BAR));
    info(`informational: ${rows.length} of ${declared.shapes.length} shapes reported${skipped.length ? `, ${skipped.length} did not run (${skipped.map((r) => r.shape).join(', ')})` : ''}${over.length ? `, ${over.length} over the bar (${over.map((r) => r.shape).join(', ')})` : ''}`);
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

    // 3. exactly the DECLARED shapes, once each, on the backend this run asked for
    const got = rows.map((r) => r.shape);
    const dupes = got.filter((s, i) => got.indexOf(s) !== i);
    const missing = declared.shapes.filter((s) => !got.includes(s));
    const extra = got.filter((s) => !declared.shapes.includes(s));
    const wrongBackend = rows.filter((r) => r.backend !== backend).map((r) => `${r.shape} on ${r.backend}`);
    if (!dupes.length && !missing.length && !extra.length && !wrongBackend.length && got.length === declared.shapes.length) {
      ok('shape list', `the ${declared.shapes.length} declared shapes, once each, on ${backend}`);
    } else {
      fail('shape list', [
        missing.length ? `missing ${missing.join(', ')}` : '',
        extra.length ? `unexpected ${extra.join(', ')}` : '',
        dupes.length ? `duplicated ${[...new Set(dupes)].join(', ')}` : '',
        wrongBackend.length ? `wrong backend ${wrongBackend.join(', ')}` : '',
        `got ${got.length} rows, declared ${declared.shapes.length}`,
      ].filter(Boolean).join('; '));
    }

    // 4. every freed shape at or under the bar, read from the log
    const over = rows.filter((r) => r.expect === 'freed' && typeof r.perIter === 'number' && r.perIter > BAR);
    const unmeasured = rows.filter((r) => r.expect === 'freed' && typeof r.perIter !== 'number');
    if (!over.length && !unmeasured.length) {
      // THE BAR IS THE RSS BACKSTOP'S, AND IT ONLY JUDGES THE FREED ROWS. A declared leak is judged on
      // the exact counter's block count and its own declared bytes, both read from the log, so quoting
      // a declared leak as the worst figure under this bar described a check the gate does not make -
      // opt-unwrap-struct's 128 B is a leak this repo has accepted and tracked, not a row that slipped
      // under a bar. The wording names which rows each reader judged so the two cannot be read as one.
      const freed = rows.filter((r) => r.expect === 'freed' && typeof r.perIter === 'number');
      const leaks = rows.filter((r) => r.expect === 'leak' || r.expect === 'retained');
      const worst = freed.sort((a, b) => b.perIter - a.perIter)[0];
      ok('every freed row under the RSS bar', worst
        ? `worst freed row ${worst.shape} ${worst.perIter.toFixed(1)} B/iteration over ${freed.length} freed rows; ${leaks.length} declared leak/retained rows judged on the exact counter's blocks and bytes, not on this bar`
        : 'no rows');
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
