// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The gate for a .ruu fixture: it runs the fixture on a backend and decides pass or fail from its
// output, so a case can say UNRESOLVED and be counted as a failure instead of passing quietly.
//
//   node tools/webharness/fixture-gate.mjs tests/game/physics_platform.ruu
//   node tools/webharness/fixture-gate.mjs tests/game/physics_platform.ruu --backend=js
//   node tools/webharness/fixture-gate.mjs tests/game/physics_fuzz.ruu --metric-only
//
// A fixture prints one line per case, starting PASS, FAIL or UNRESOLVED, and ends with "FAILS n".
// The rule this file exists for: UNRESOLVED is a failure. A case that cannot reach its claim must not
// print a number it cannot vouch for, and it must not pass either - if only the fixture knew about
// UNRESOLVED, then any future fixture that forgot to print the line would pass silently, which is the
// same defect one level up. So the decision lives here, in the gate, and the case's reason is printed
// with it.
//
// THE SECOND RULE, and it is the one that was missing: NO VERDICT IS NOT A PASS. A fixture that prints
// "FAILS 0" and no PASS, FAIL or UNRESOLVED line has asserted nothing, and it looks exactly the same
// from here whether its cases were never written or were deleted. That shape passed this gate until
// 11 Dec: 0 PASS, 0 FAIL, 0 UNRESOLVED, "gate: pass". The count of verdicts is now part of the
// decision, and the only way a run without verdicts is accepted is a DECLARATION that it is a
// measurement - `--metric-only`, or "kind": "bench" for that fixture in tests/game/fixture_kinds.json,
// which is the same declaration the census reads. An absence cannot be declared by being absent.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const backendArg = args.find((a) => a.startsWith('--backend='));
const backend = backendArg ? backendArg.slice('--backend='.length) : 'interp';
const expectArg = args.find((a) => a.startsWith('--expect-pass='));
const expectPass = expectArg ? Number(expectArg.slice('--expect-pass='.length)) : null;
if (!file && !args.includes('--selftest')) {
  console.error('usage: node tools/webharness/fixture-gate.mjs <fixture.ruu> [--backend=interp|js|llvm] [--expect-pass=N] [--metric-only]');
  process.exit(2);
}

// The verdict, split out so the gate's own behaviour can be tested without a fixture. `verdicts` is
// how many lines the fixture actually decided something on: a run of zero verdicts is a run that
// asserted nothing, whatever its FAILS line says.
const verdict = (text) => {
  const lines = text.split('\n');
  const pass = lines.filter((l) => l.startsWith('PASS '));
  const fail = lines.filter((l) => l.startsWith('FAIL '));
  const unresolved = lines.filter((l) => l.startsWith('UNRESOLVED'));
  const totals = lines.filter((l) => l.startsWith('FAILS '));
  const measured = lines.filter((l) => l.trim().length > 0);
  const verdicts = pass.length + fail.length + unresolved.length;
  return {
    pass, fail, unresolved, totals, measured, verdicts,
    ok: fail.length === 0 && unresolved.length === 0 && totals.length > 0 && verdicts > 0,
  };
};

// A metric-only run is accepted only when the fixture is declared as one. The declaration lives in the
// same file the census reads, so there is one place that says which fixtures measure instead of assert
// and no second list to drift from it.
const declaredMetricOnly = (path) => {
  if (!path) return false;
  const kindsFile = join(process.cwd(), 'tests', 'game', 'fixture_kinds.json');
  if (!existsSync(kindsFile)) return false;
  try {
    const kinds = JSON.parse(readFileSync(kindsFile, 'utf8'));
    const entry = kinds[path.split('/').pop()];
    return Boolean(entry && entry.kind === 'bench');
  } catch {
    return false;
  }
};

// One decision, used by the run and by the selftest, so the selftest cannot test a rule the run does
// not apply.
const decide = (text, { metricOnly = false, expect = null } = {}) => {
  const v = verdict(text);
  if (metricOnly) {
    if (v.fail.length || v.unresolved.length) return { v, ok: false, why: 'a metric-only run may not print a failing or unresolved case' };
    if (v.measured.length === 0) return { v, ok: false, why: 'declared metric-only, and it printed nothing at all - a declared measurement that measured nothing is not a pass' };
    return { v, ok: true, why: 'metric-only, declared' };
  }
  if (!v.totals.length) return { v, ok: false, why: 'no "FAILS n" line: the fixture did not run to its end' };
  if (v.verdicts === 0) return { v, ok: false, why: 'no verdict at all: 0 PASS, 0 FAIL, 0 UNRESOLVED - a fixture that asserted nothing is not a pass, whatever its FAILS line says' };
  if (v.fail.length) return { v, ok: false, why: `${v.fail.length} failing case(s)` };
  if (v.unresolved.length) return { v, ok: false, why: `${v.unresolved.length} case(s) could not reach their claim` };
  if (expect !== null && v.pass.length !== expect) return { v, ok: false, why: `expected ${expect} passing cases, saw ${v.pass.length}` };
  return { v, ok: true, why: 'every case passed' };
};

if (args.includes('--selftest')) {
  // The cases are the defect and its neighbours. "zero verdicts with FAILS 0" is the one this file
  // grew a second rule for; the metric-only pair is the third state, accepted when declared and not
  // when it is silent.
  const cases = [
    ['all pass', 'PASS a\nPASS b\nFAILS 0\n', {}, true],
    ['one fail', 'PASS a\nFAIL b\nFAILS 1\n', {}, false],
    ['unresolved with FAILS 0', 'PASS a\nUNRESOLVED could not reach its claim\nFAILS 0\n', {}, false],
    ['no FAILS line', 'PASS a\n', {}, false],
    ['zero verdicts with FAILS 0', 'FAILS 0\n', {}, false],
    ['zero verdicts and nothing at all', '', {}, false],
    ['pass count short of what is expected', 'PASS a\nFAILS 0\n', { expect: 2 }, false],
    ['pass count equal to what is expected', 'PASS a\nPASS b\nFAILS 0\n', { expect: 2 }, true],
    ['declared metric-only with a measurement', 'arm0 pairs 40 sum 18680.0\n', { metricOnly: true }, true],
    ['declared metric-only with nothing measured', '', { metricOnly: true }, false],
    ['declared metric-only that failed anyway', 'FAIL arm0\nFAILS 1\n', { metricOnly: true }, false],
  ];
  // The count is printed from the table, not written beside it: a case added here changes this
  // line, and the test that reads it cannot go stale the way a pinned 4 did.
  console.log(`selftest cases: ${cases.length}`);
  let bad = 0;
  for (const [name, text, opts, want] of cases) {
    const got = decide(text, opts).ok;
    console.log(`${got === want ? 'ok  ' : 'FAIL'} gate selftest: ${name} -> ${got ? 'pass' : 'fail'} (wanted ${want ? 'pass' : 'fail'})`);
    if (got !== want) bad += 1;
  }
  process.exit(bad === 0 ? 0 : 1);
}

const root = process.cwd();
const run = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

let out;
if (backend === 'interp') {
  out = run(process.execPath, ['bin/ruu.js', 'run', file, '--module-root=compiler/stdruu']);
} else {
  const dir = mkdtempSync(join(tmpdir(), 'fixture-gate-'));
  try {
    run(process.execPath, ['bin/ruu.js', 'build', file, '--module-root=compiler/stdruu', `--backend=${backend}`, `--out=${dir}`]);
    out = backend === 'llvm'
      ? run(join(dir, 'program'), [])
      : run(process.execPath, [join(dir, 'program.mjs')]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const metricOnly = args.includes('--metric-only') || declaredMetricOnly(file);
const d = decide(out, { metricOnly, expect: expectPass });
const v = d.v;
// The sentence must not print the literal the pass line prints: tests/game_fixture_gate.test.js
// requires that a refusing run contains no pass claim anywhere in its output, and a quotation of
// that line is a pass claim to any reader scanning for it, human or grep. Say what it is instead.
console.log('answer: the "N PASS, M FAIL, K UNRESOLVED" line below; the lines after it are the cases behind it, and the last line is the gate\'s own boolean, which says pass only when every case did');
console.log(`${file} on ${backend}: ${v.pass.length} PASS, ${v.fail.length} FAIL, ${v.unresolved.length} UNRESOLVED${v.totals.length ? `, fixture says "${v.totals[v.totals.length - 1]}"` : ', no FAILS line'}${metricOnly ? ', declared metric-only' : ''}`);
for (const l of v.fail) console.log(`  ${l}`);
for (const l of v.unresolved) console.log(`  ${l}   <- a case that could not reach its claim counts as a failure`);
if (!d.ok) {
  console.log(`  ${d.why}`);
  process.exit(1);
}
console.log(`  gate: pass (${d.why})`);
