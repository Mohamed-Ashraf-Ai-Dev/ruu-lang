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
//   4. every llvm row must be judged by the exact counter, and must produce the number the table
//      says it should: a freed row reports the same [blocks, bytes] at n and 2n, and a declared-leak
//      row is at or above its floor. The peak RSS bar is not the verdict for an llvm row and is not
//      read as one here; it survives only for a row the counter cannot reach, and the table prints
//      which instrument judged each row.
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
import { judge, pairResidual } from './leak/verdict.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The shapes that must never disappear from the tool's table. Presence only: this is what catches a
// deletion, and it is deliberately not the expected set.
const MUST_HAVE = [
  'vecint', 'vecgrow', 'string', 'vecstring', 'structstring',
  'closurevec', 'movevec', 'vecvec', 'stringarg', 'veccallback',
];
const EXPECTED = SHAPES.map((s) => s.shape);
const EXPECT_OF = new Map(SHAPES.map((s) => [s.shape, s.expect]));
// A declared-leak row carries the slope it is expected to produce. The gate reads the floors from
// the table for the same reason it reads the expectations there: a second copy is a second thing to
// forget. A floor is a measurement, not a budget, and it is never widened to make a row green.
const ROW_OF = new Map(SHAPES.map((s) => [s.shape, s]));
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
  // RUU_FLUSH_ASSERT is the compiler's own counter behind flushFrees: it throws when a terminated block
  // drops a release, and when an entry is popped with no append cell to release. Nothing set it in this
  // gate before, so the assertion existed and was never asked - a check that no run reaches is a comment.
  // It is set here for the whole run, so every build the gate performs answers it.
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), `--backend=${backend}`, `--n=${n}`, '--json'], {
    encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, RUU_FLUSH_ASSERT: '1' },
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
      r.status === 1 ? 'a row is a program red, a declaration is stale, a row did not run, or the counter refused to measure a row'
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
  console.log('backend      shape          expect  instrument        blocks/it  B/it  result');
  const mb = (b) => (typeof b === 'number' ? (b / 1048576).toFixed(1) : '-').padStart(8);
  const n2 = (v) => (typeof v === 'number' ? v.toFixed(2).padStart(9) : '      n/a');
  // ONE ROW, ONE INSTRUMENT. Every llvm row is judged by the exact counter and by nothing else; peak
  // RSS is not a second judge, so a row cannot be green on one instrument and red on the other. A row
  // the counter cannot reach (a node-hosted one, where it would count node's heap) is an upper bound
  // and never passes or fails. The instrument that judged the row is printed on the row.
  const judged = (r) => (r.instrument === 'exact counter' ? 'exact counter'
    : r.backend === 'llvm' ? 'NONE (the counter could not measure this row)' : String(r.instrument || 'peak RSS (node heap)'));
  const verdictOf = (r) => {
    if (r.error) return `SKIPPED: ${String(r.error).slice(0, 160)}`;
    if (r.backend !== 'llvm') return 'upper bound (node GC), not a verdict';
    if (r.instrument !== 'exact counter' || typeof r.blocksPer !== 'number') {
      // A saturated counter is not a missing measurement, it is a measurement that says it is void.
      // The tool refuses it; this line repeats the reason rather than calling it "no measurement".
      return r.exactErr ? `NOT JUDGED: ${String(r.exactErr).slice(0, 200)}` : 'NOT JUDGED: no exact measurement';
    }
    // THE VERDICT IS THE SHARED ONE (tools/leak/verdict.mjs). This file judges the same rows as
    // tools/leak-check.mjs from that tool's JSON, and the two copies had drifted: this one printed a
    // bare "LEAK (exact counter)" beside a row reading 0.00, because only the other copy printed the
    // residual. The floors come from the same table for the same reason.
    return judge(r, ROW_OF.get(r.shape) || {});
  };
  for (const r of rows) {
    console.log(`${String(r.backend).padEnd(12)} ${String(r.shape).padEnd(14)} ${String(r.expect).padEnd(7)} ${judged(r).padEnd(17)} ${n2(r.blocksPer)} ${n2(r.bytesPer)}  ${verdictOf(r)}`);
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

    // 4. every llvm row judged by the exact counter, and judged by the number the table says it
    // should produce. Two verdicts come out of this, and they are different failures: a PROGRAM red
    // is the program leaking where the table says it frees; a STALE DECLARATION is a row whose
    // declared leak has gone away, which is a semantic change a human has to accept by moving the
    // row and naming the commit that did it. Neither can be cleared by raising a number here.
    const nativeRows = rows.filter((r) => r.backend === 'llvm' && !r.error);
    const unjudged = nativeRows.filter((r) => r.instrument !== 'exact counter' || typeof r.blocksPer !== 'number');
    const freedLeaks = nativeRows.filter((r) => r.expect === 'freed' && typeof r.blocksPer === 'number'
      && !(r.blocksPer === 0 && r.bytesPer === 0));
    const overCap = nativeRows.filter((r) => r.kind === 'bounded' && typeof r.boundedBytes === 'number' && r.boundedBytes > r.capBytes);
    const staleDecl = nativeRows.filter((r) => r.expect === 'leak' && r.kind !== 'bounded' && typeof r.blocksPer === 'number' && (() => {
      const row = ROW_OF.get(r.shape) || {};
      return !(r.bytesPer >= (row.floor ?? 0) && r.blocksPer >= (row.floorBlocks ?? 0));
    })());
    if (!unjudged.length) ok('every row judged by the exact counter', `${nativeRows.length} llvm rows, one instrument each`);
    else fail('every row judged by the exact counter', `not judged: ${unjudged.map((r) => r.shape).join(', ')} - a row the counter could not measure is not a green`);
    if (!overCap.length) ok('no bounded row over its cap', 'every bounded row is at or under the total it declares');
    else fail('no bounded row over its cap', `over the total they declare: ${overCap.map((r) => `${r.shape} ${r.boundedBytes} B at n=${r.boundedAt} against cap ${r.capBytes} B`).join(', ')}`);
    if (!freedLeaks.length) ok('no program red', 'every row the table says frees reports the same [blocks, bytes] at n and 2n');
    else fail('no program red', `leaking where the table says freed: ${freedLeaks.map((r) => `${r.shape}: ${pairResidual(r)}`).join('; ')}`);
    // THE CEILING IS THE SHARED JUDGE'S VERDICT, not a second comparison here: after the verdict moved
    // into tools/leak/verdict.mjs, a rule about what a row's verdict is has exactly one home, and a
    // check that re-derived the comparison would be the drift that refactor removed.
    const ceilBreach = nativeRows.filter((r) => String(verdictOf(r)).startsWith('CEILING BREACHED'));
    if (!ceilBreach.length) ok('no ceiling breached', 'every row that declares a ceiling is at or under it');
    else fail('no ceiling breached', `over the ceiling they declare, so a construct measured clean has started leaking: ${ceilBreach.map((r) => `${r.shape} ${r.blocksPer.toFixed(2)} blocks / ${r.bytesPer.toFixed(2)} B per iteration against ceiling ${(ROW_OF.get(r.shape) || {}).ceilBlocks} blocks / ${(ROW_OF.get(r.shape) || {}).ceil} B`).join(', ')} - this is not a stale declaration: nothing about it is expected to move`);
    // THE OTHER DIRECTION OF UNJUDGED: a row whose expectation word the judge does not know is a row
    // nothing measured, and the gate passed it (measured: expect 'weird' printed "unknown expectation"
    // and the gate said LEAK GATE PASSED, exit 0). An unjudged row is not a green here either.
    const unknownVerdict = nativeRows.filter((r) => String(verdictOf(r)) === 'unknown expectation');
    if (!unknownVerdict.length) ok('every row has an expectation this gate can judge', 'no row came back unjudged');
    else fail('every row has an expectation this gate can judge', `unjudged because the expectation word is not one the judge knows: ${unknownVerdict.map((r) => `${r.shape} (expect ${JSON.stringify(r.expect)})`).join(', ')} - a row nothing can judge is not a green`);
    if (!staleDecl.length) ok('no stale declaration', 'every declared-leak row is at or above its floor');
    else fail('no stale declaration', `under its floor, so the leak it declares is gone: ${staleDecl.map((r) => `${r.shape} ${r.blocksPer.toFixed(2)} blocks / ${r.bytesPer.toFixed(2)} B per iteration against floor ${(ROW_OF.get(r.shape) || {}).floor} B`).join(', ')} - move the row in tools/leak/shapes.mjs with a reason that names the commit`);
    console.log(`verdict: ${freedLeaks.length} program red, ${staleDecl.length} stale declaration, ${ceilBreach.length} ceiling breached, ${unjudged.length} not judged, ${unknownVerdict.length} unjudged by expectation (of ${nativeRows.length} llvm rows)`);
    // NOT A VERDICT, AND NOT NOTHING. Peak RSS growing by more than the row's own bytes, over the same
    // window, while the exact counter read flat is the one thing the counter cannot report about
    // itself: either it stopped seeing something real or it stopped interposing. It must not red - it
    // would be a row with two judges - but it is printed on every run as a count, so the day it stops
    // being zero the run says so in a sentence instead of in a red somebody deletes.
    // A RATE IS PRINTED ONLY WHERE ITS NOISE FLOOR IS UNDER THE BAR. The peak-RSS band was measured on
    // this tree at ~200 kB whatever n is (deltas of +96/-4/-160/+132 kB across 50,000..800,000 on
    // vecstring), so below n = band/BAR the band divided by n is itself bigger than the bar and a
    // "witness" would fire on page watermark. Above it, the rate means something and is printed.
    const RSS_BAND_BYTES = 200 * 1024;
    const witnessRateMeaningful = (r) => (r.rowN || n) * BAR >= RSS_BAND_BYTES;
    const witnesses = nativeRows.filter((r) => typeof r.blocksPer === 'number' && typeof r.perIter === 'number'
      && witnessRateMeaningful(r) && r.bytesPer <= r.blocksPer * 0 && r.perIter > r.bytesPer + BAR);
    console.log(`witness: ${witnesses.length} row${witnesses.length === 1 ? '' : 's'} where peak RSS grew more than the row's own bytes plus the ${BAR} B noise bar while the exact counter read flat${witnesses.length ? ` (${witnesses.map((r) => `${r.shape} +${r.perIter.toFixed(1)} B/iteration at n=${r.rowN || n} against ${r.bytesPer.toFixed(2)} counted, band ${(RSS_BAND_BYTES / 1024).toFixed(0)} kB`).join('; ')})` : ''}`);
  }
}

if (informational) {
  console.log('LEAK GATE: informational run, not part of the verdict');
  process.exit(0);
}
console.log(failures.length === 0 ? 'LEAK GATE PASSED' : `LEAK GATE FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'}`);
process.exit(failures.length === 0 ? 0 : 1);
