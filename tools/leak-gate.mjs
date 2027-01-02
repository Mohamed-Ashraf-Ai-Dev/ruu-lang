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
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './leak/shapes.mjs';
import { judge, pairResidual, PAGE_SWING_BYTES, rssResolution, rssUndecidable } from './leak/verdict.mjs';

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
// One page of peak-RSS swing, and the rule that turns it into a resolution at a row's n, live in
// tools/leak/verdict.mjs: one definition, because a second copy is a second thing to forget.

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


// A PROGRAM IN examples/leak/ THAT NO ROW NAMES IS NEVER BUILT, so nothing it does can red anything.
// This check is the cheap half of that hole, and it is deliberately narrow: it catches a fixture
// someone WROTE and did not row. It cannot catch a leak shape nobody thought of, because a shape with
// no program has no file to notice - and that difference is the difference between a defect with a
// one-line fix and the gate's scope, which is the other half and is not fixable by a check.
// THE SIX OWNERSHIP FIXES ARE THE ARGUMENT FOR HAVING IT: they landed with no counter row moving,
// because nothing in the table had a shape for them, so nothing in the table could have seen them
// either way. A file sitting in this directory with no row is the same blindness with a filename on it.
//
// THE CENSUS IS ABOUT RUNNERS, NOT REASONS, AND THE LANE LINK IS THE ARGUMENT FOR THAT. A rowed
// fixture runs because ci.yml's leak-gate job runs on every pull request and the required test job
// lists it in needs - and that is a fact about the workflow file, not about this census. Move
// leak-gate to the nightly leg and this check stays green over 44 fixtures that no pull request runs,
// and nothing here would notice. The same held one level down for the allowlist: a line that says
// what a program is and why a row would measure nothing new says nothing about whether anything ever
// EXECUTES it, and when that was measured sixteen of the nineteen entries here were named by their
// allowlist line and by nothing else in the tree. So an entry now names its RUNNER as well as its
// reason, and the gate checks that the runner exists and mentions the file. An entry with no runner
// fails. That is the rule that stops the seventeenth, and it is worth more than the sixteen it caught.
//
// WHAT IS IN THE FILE SET, and why the rest is out. The set is every .ruu in examples/leak plus every
// file a row names outside it, keyed by PATH - the rowed set and the censused set are one set, so a
// row pointing at tests/field-read-on-call-result/field.ruu is covered instead of invisible in both
// directions, which is where it was when this keyed rows by basename. Out of the set, deliberately:
//   - tools/leak/fixtures/*.ruu: two programs kept beside the three-point numbers in MEASUREMENTS.md.
//     No row names them and no row measures them; they are compiled on every pull request by
//     tests/leak_unrowed_build.test.js, which is the runner named for them below.
//   - examples/leak/alloc_probe.c: not a .ruu program the runtime builds. It is the extern "C" shim
//     the probe fixtures link against, and tools/leak-check.mjs compiles it into liballoc_probe.a on
//     every run, so it is executed by the gate itself rather than unexecuted.
//   - .ruu files under tests/: each is owned by the test beside it, and that test is what runs it.
//     This census does not second-guess that ownership and does not cover those files.
const UNROWED_OK = new Map([
  ['examples/leak/absence_indexed_callee.ruu', { why: 'control from the absence-branches work: a callee reached through a Vec index, used to show the summary cannot name it. Not a leak shape', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/absence_method_receiver.ruu', { why: 'control from the absence-branches work: a method call on a borrowed receiver, used to show the parameter escapes through the receiver', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/bytesescape.ruu', { why: 'four ways a bytes local escapes its block: the rows cover the allocation, this varies the escape path', run: 'tests/leak_bytes_scope.test.js' }],
  ['examples/leak/element_clone_big.ruu', { why: 'sizing probe for the per-element block of a 24-byte struct; element-clone-two and element-clone-nested are the rows', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/field_vec_empty_control.ruu', { why: 'the empty-Vec control for field-vec-three: the 7 blocks / 4,226 B baseline that row is read against', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/fn_field_call_string_arg_direct.ruu', { why: 'the direct-call control for fn-field-call-string-arg: same body, no struct, no function value', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/leakretain.ruu', { why: 'the leak bar own self-test: keeps k one-MiB buffers alive so a memory check can be seen going red. A tool for testing instruments, not a shape', run: 'tests/leak_zero.test.js' }],
  ['examples/leak/slg_m1.ruu', { why: 'probe from the struct-local series that separated the family; slg_m2 is the rowed member and this is the measurement record of a variant', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m1b.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m2b.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m2p.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m3.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m4.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/slg_m5.ruu', { why: 'probe from the struct-local series; slg_m2 is the rowed member, this is a variant kept as its measurement record', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/struct_local_flat.ruu', { why: 'the flat-field control for struct-local-one-string (return-built-string-field)', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/struct_local_global.ruu', { why: 'the module-global variant of the struct-local family, measured while cutting return-built-string-field', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/struct_local_loop.ruu', { why: 'the plain-block variant of the struct-local family: a declared struct local never dropped, the smallest shape of the family', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/struct_local_prim.ruu', { why: 'the primitive-field control for the struct-local family', run: 'tests/leak_unrowed_build.test.js' }],
  ['examples/leak/struct_passthrough_readback.ruu', { why: 'read-after-call passthrough probe from the struct-local family', run: 'tests/leak_unrowed_build.test.js' }],
  ['tools/leak/fixtures/three_point_escaping.ruu', { why: 'the escaping program behind the three-point numbers in tools/leak/MEASUREMENTS.md; no row names it and no row measures it', run: 'tests/leak_unrowed_build.test.js' }],
  ['tools/leak/fixtures/three_point_nonescaping.ruu', { why: 'the non-escaping program behind the three-point numbers in tools/leak/MEASUREMENTS.md; no row names it and no row measures it', run: 'tests/leak_unrowed_build.test.js' }],
]);

if (!informational) {
  // THE KEY IS THE PATH, and the set is the rowed set: every .ruu in examples/leak plus every file a
  // row names outside it. Keyed by basename against the examples/leak listing, the two were different
  // sets - a row pointing anywhere else was invisible in both directions.
  const rowed = new Map(SHAPES.filter((s) => s.src).map((s) => [s.src, s.shape]));
  const files = [...new Set([
    ...readdirSync(join(root, 'examples/leak')).filter((f) => f.endsWith('.ruu')).map((f) => `examples/leak/${f}`),
    ...rowed.keys(),
  ])].sort();
  // A row naming a file that is not there. Without this the file is in neither list below: it is not
  // in the directory listing, and it is rowed, so it is not unrowed either.
  const absent = files.filter((p) => !existsSync(join(root, p)));
  const unrowed = files.filter((f) => !rowed.has(f) && !UNROWED_OK.has(f));
  // A line is stale when its file is gone, or when the file has since got a row. The existence test is
  // on the disk, not on the census set: an entry may sit outside the set on purpose (the two records in
  // tools/leak/fixtures), and holding it to a set it is not in would call a correct line stale.
  const stale = [...UNROWED_OK.keys()].filter((f) => !existsSync(join(root, f)) || rowed.has(f));
  // THE RUNNER, CHECKED RATHER THAN NAMED. A line that names a file which does not exist, or a file
  // that never mentions the fixture, is a line claiming a runner it does not have.
  const runnerless = [...UNROWED_OK].filter(([f, e]) => {
    const p = join(root, e.run);
    if (!existsSync(p)) return true;
    // The runner must name the file. Runners name it differently - a test that builds one path writes
    // the path, a test that builds a family writes the basename - so either is accepted, and nothing
    // weaker than the file's own name is.
    const text = readFileSync(p, 'utf8');
    return !text.includes(f) && !text.includes(f.split('/').pop());
  });
  const rowedCount = files.filter((f) => rowed.has(f)).length;
  const controlCount = files.filter((f) => UNROWED_OK.has(f)).length;
  const outsideCount = UNROWED_OK.size - controlCount;
  const outsideNote = outsideCount ? `, plus ${outsideCount} control(s) kept outside the set` : '';
  if (!absent.length) ok('every fixture a row names is on disk', `${files.length} files in the set: ${rowedCount} rowed, ${controlCount} controls${outsideNote}`);
  else fail('every fixture a row names is on disk', `no such file: ${absent.join(', ')} - a row whose fixture is gone measures nothing, and this is the line that names the file rather than reporting the row as SKIPPED somewhere above`);
  if (!unrowed.length) ok('every fixture in the census is measured by a row or listed as a control', `${files.length} files: ${rowedCount} with a row, ${controlCount} controls with a reason and a runner each${outsideNote}`);
  else fail('every fixture in the census is measured by a row or listed as a control', `no row and no reason: ${unrowed.join(', ')} - add a row to tools/leak/shapes.mjs, or a line to UNROWED_OK in this file saying what the program is, why a row would measure nothing new, and which file runs it. A program no row names is never built, so nothing it does can red anything`);
  if (!stale.length) ok('the unrowed list still describes the census', `${UNROWED_OK.size} entries, every file present and none of them rowed`);
  else fail('the unrowed list still describes the census', `stale: ${stale.map((f) => `${f} (${existsSync(join(root, f)) ? 'it has a row now' : 'the file is gone'})`).join(', ')} - a line that outlives its file is a list nobody re-read`);
  if (!runnerless.length) ok('every control names a runner that mentions it', `${UNROWED_OK.size} entries, each runner on disk and naming its fixture`);
  else fail('every control names a runner that mentions it', `${runnerless.map(([f, e]) => `${f} -> ${e.run}`).join(', ')} - an entry whose runner is missing, or which the runner never mentions, is a reason with no execution behind it. Name the test or tool that runs the file, and make it name the file`);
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
    // A MOVED ANSWER IS ITS OWN FAILURE, not a program red: a program red is a row leaking where the
    // table says it frees, and this is a row whose VALUE is wrong while its count is perfect. The two
    // get different lines because a reader who fixes one has not fixed the other. The comparison itself
    // is the shared judge's, in tools/leak/verdict.mjs, so this file cannot drift from the measurement.
    const answerMoved = nativeRows.filter((r) => String(verdictOf(r)).startsWith('THE ANSWER MOVED'));
    const answerDeclared = nativeRows.filter((r) => r.answerExpected != null);
    // BY THE DECLARATION, NOT BY THE KIND. This filtered on `kind === 'bounded'`, which agrees with a
    // filter on capBytes for every row that existed before a freed row carried one - and disagrees on
    // exactly the rows the caps exist for. A row that declares a total and was not measured is red
    // too: silence is not a pass.
    const overCap = nativeRows.filter((r) => typeof r.capBytes === 'number'
      && (typeof r.boundedBytes !== 'number' || r.boundedBytes > r.capBytes));
    const staleDecl = nativeRows.filter((r) => r.expect === 'leak' && r.kind !== 'bounded' && typeof r.blocksPer === 'number' && (() => {
      const row = ROW_OF.get(r.shape) || {};
      return !(r.bytesPer >= (row.floor ?? 0) && r.blocksPer >= (row.floorBlocks ?? 0));
    })());
    if (!unjudged.length) ok('every row judged by the exact counter', `${nativeRows.length} llvm rows, one instrument each`);
    else fail('every row judged by the exact counter', `not judged: ${unjudged.map((r) => r.shape).join(', ')} - a row the counter could not measure is not a green`);
    // THE ROWS THAT DECLARE NOTHING ARE NAMED, NOT COUNTED AWAY. "the other N make a count-only
    // claim" read the same whether those rows were exempt on purpose or forgotten, which is the
    // difference this line exists to show: every expect-leak row either declares an answer or
    // carries the table's own sentence saying why it cannot, and the echo-only ones are listed here
    // by name so a reader of the gate knows which claims are count-only BY DECISION.
    const answerNoneRows = nativeRows.filter((r) => r.answerNone);
    const answerNoneNames = answerNoneRows.length ? ` (echo-only, named in the table: ${answerNoneRows.map((r) => r.shape).join(', ')})` : '';
    if (!answerMoved.length) ok('every declared answer is the answer its fixture printed', `${answerDeclared.length} of ${nativeRows.length} llvm rows declare one; the other ${nativeRows.length - answerDeclared.length} make a count-only claim${answerNoneNames}`);
    else fail('every declared answer is the answer its fixture printed', `the row and its fixture disagree: ${answerMoved.map((r) => `${r.shape}: printed "${r.answerActual}" at n=${r.rowN}, declares "${r.answerExpected}"`).join('; ')}`);
    if (!overCap.length) ok('no row over the total it declares', 'every row that declares a cap is at or under it');
    else fail('no row over the total it declares', `over the total they declare: ${overCap.map((r) => `${r.shape} ${r.boundedBytes ?? 'NOT MEASURED'} B at n=${r.boundedAt ?? r.atN} against cap ${r.capBytes} B`).join(', ')}`);
    if (!freedLeaks.length) ok('no program red', 'every row the table says frees reports the same [blocks, bytes] at n and 2n');
    else fail('no program red', `leaking where the table says freed: ${freedLeaks.map((r) => `${r.shape}: ${pairResidual(r)}`).join('; ')}`);
    // THE CEILING IS THE SHARED JUDGE'S VERDICT, not a second comparison here: after the verdict moved
    // into tools/leak/verdict.mjs, a rule about what a row's verdict is has exactly one home, and a
    // check that re-derived the comparison would be the drift that refactor removed.
    const ceilBreach = nativeRows.filter((r) => String(verdictOf(r)).startsWith('CEILING BREACHED'));
    // COVERAGE, IN THE LINE ITSELF, AS A RULE RATHER THAN A COUNT. A ceiling here is a PER-ITERATION
    // rate, only the rows that declare one are held to it, and no row's ceiling can see a one-time
    // allocation: a constant allocated once reads the same at n and at 2n, so it cancels in the pair
    // and sits under any rate. The mechanism that can see it is a declared TOTAL (`capBytes` at
    // `atN`), judged for every row that carries one whatever its kind. This line prints the count of
    // rows carrying a ceiling so a green cannot read as a statement about the whole table; the rule
    // above is why that count is not the coverage it looks like. It carried the count 7 of 48 here
    // once, which was wrong on both numbers within a week - a comment that carries a count will be
    // wrong again, so it carries the rule.
    const ceilingRows = nativeRows.filter((r) => {
      const row = ROW_OF.get(r.shape) || {};
      return row.ceilBlocks != null || row.ceil != null;
    });
    if (!ceilBreach.length) ok('no ceiling breached', `every row that declares a ceiling is at or under it (${ceilingRows.length} of ${nativeRows.length} llvm rows declare one)`);
    else fail('no ceiling breached', `over the ceiling they declare, so a construct measured clean has started leaking: ${ceilBreach.map((r) => `${r.shape} ${r.blocksPer.toFixed(2)} blocks / ${r.bytesPer.toFixed(2)} B per iteration against ceiling ${(ROW_OF.get(r.shape) || {}).ceilBlocks} blocks / ${(ROW_OF.get(r.shape) || {}).ceil} B`).join(', ')} - this is not a stale declaration: nothing about it is expected to move`);
    if (!staleDecl.length) ok('no stale declaration', 'every declared-leak row is at or above its floor');
    else fail('no stale declaration', `under its floor, so the leak it declares is gone: ${staleDecl.map((r) => `${r.shape} ${r.blocksPer.toFixed(2)} blocks / ${r.bytesPer.toFixed(2)} B per iteration against floor ${(ROW_OF.get(r.shape) || {}).floor} B`).join(', ')} - move the row in tools/leak/shapes.mjs with a reason that names the commit`);
    // NOT A VERDICT, AND NOT NOTHING. Peak RSS growing by more than the row's own bytes, over the same
    // window, while the exact counter read flat is the one thing the counter cannot report about
    // itself: either it stopped seeing something real or it stopped interposing. It must not red - it
    // would be a row with two judges - but it is printed on every run as a count, so the day it stops
    // being zero the run says so in a sentence instead of in a red somebody deletes.
    // A COUNT IS ONLY EVIDENCE WHERE THE INSTRUMENT CAN RESOLVE IT. The RSS witness rides on a
    // 0.31 MB swing in peak RSS, so its resolution at a row's own n is PAGE_SWING_BYTES / n. Three
    // rows are measured at n=2,000, where that is 162.5 B/iteration - twenty times the 8 B bar - so
    // on those rows the witness is a coin flip and the count it produced was read as a finding.
    // It was: three runs of the same three rows on e6477ddf gave -6.1 / +41.0 / -14.3, then
    // +63.5 / -4.1 / -30.7, then +6.1 / -100.4 / +20.5 B/iteration, with the exact counter at
    // 0.00 / 0.00 on all nine. The whole observed range fits inside a single page.
    //
    // So the count is over the rows that can decide, and the rows that cannot are named with the
    // number that says why. Suppressing them would hide that the instrument cannot see there; a
    // count that includes them says something the instrument does not know.
    // THE ROW'S OWN n, from whichever field it declares - the table's n, the record's n, or the
    // record's rowN. Reading only the first two left every row that declares only rowN unclassified.
    const resolutionOf = (r) => rssResolution(ROW_OF.get(r.shape), r);
    const undecidable = nativeRows.filter((r) => rssUndecidable(ROW_OF.get(r.shape), r, BAR));
    const decidable = nativeRows.filter((r) => !undecidable.includes(r));
    const witnesses = decidable.filter((r) => typeof r.blocksPer === 'number' && typeof r.perIter === 'number'
      && r.bytesPer <= r.blocksPer * 0 && r.perIter > r.bytesPer + BAR);
    console.log(`witness: ${witnesses.length} row${witnesses.length === 1 ? '' : 's'} where peak RSS grew more than the row's own bytes plus the ${BAR} B noise bar while the exact counter read flat${witnesses.length ? ` (${witnesses.map((r) => `${r.shape} +${r.perIter.toFixed(1)} B/iteration against ${r.bytesPer.toFixed(2)} counted`).join('; ')})` : ''}`);
    if (undecidable.length) {
      console.log(`witness: ${undecidable.length} row${undecidable.length === 1 ? '' : 's'} are measured at an n where ONE PAGE SWING exceeds the ${BAR} B bar, so peak RSS cannot decide anything on them and they are NOT counted above: ${undecidable.map((r) => `${r.shape} (n=${(ROW_OF.get(r.shape) || {}).n ?? r.n ?? r.rowN}, ${resolutionOf(r).toFixed(1)} B/iteration of page granularity)`).join('; ')} - their counter verdict stands and their RSS is not evidence either way`); 
    }
    // THE ANSWER IS THE LAST NUMBER ON THE SCREEN. The verdict line used to print above the two
    // witness lines, so a reader taking the bottom number took the witness count - a 0 that says
    // "nothing grew" and reads as "nothing found" - while the five counts that are the verdict sat
    // three lines up. The witness lines are diagnostics; they now come first, and the verdict is the
    // last thing printed before the PASSED/FAILED line, which carries no number at all.
    console.log(`verdict: ${freedLeaks.length} program red, ${answerMoved.length} answer moved (${answerDeclared.length} of ${nativeRows.length} rows declare an answer), ${staleDecl.length} stale declaration, ${ceilBreach.length} ceiling breached (${ceilingRows.length} of ${nativeRows.length} rows carry a ceiling), ${unjudged.length} not judged (of ${nativeRows.length} llvm rows)`);
  }
}

if (informational) {
  console.log('LEAK GATE: informational run, not part of the verdict');
  process.exit(0);
}
console.log(failures.length === 0 ? 'LEAK GATE PASSED' : `LEAK GATE FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'}`);
process.exit(failures.length === 0 ? 0 : 1);
