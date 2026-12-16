// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Runs a suite and refuses a pass it cannot account for: a suite that reports no case count, or a
// count of zero, fails here whatever its tests printed. This is the runner half of the rule in
// tests/helpers/cases.js - the helper records what ran, this reads the record and decides.
//
//   node tools/zero-case-gate.mjs tests/fmt_idempotent.test.js
//
// Exit 0 only when every suite in the file printed `# cases <suite> <n> floor <floor>` with n >= floor,
// or printed a skip marker, or named a nothing-to-count exemption with a reason.
//
// WHAT THIS DOES NOT COVER, and it matters: a count proves the loop ran its length, not that each
// iteration asserted anything. A suite that reports 18 cases with a gutted loop body still passes this
// gate. The count is necessary and not sufficient - the per-case assertion (the shape PR #225 added to
// the std differential) is still what makes an individual case real. Do not read a green count as a
// proof of coverage; read it as proof that the collection was not empty.
//
// AND THE SAME LIMIT ONE LEVEL UP: a count proves the collection the suite WRAPPED was not empty, not
// that the suite has no empty collection. A file with five for-of loops and one wrapped collection can
// report a count and still pass over nothing in the other four. The census carries the accounting for
// each adopted suite - collections wrapped against for-of loops in the file - so a partly covered suite
// says so rather than reading like a covered one.
import { spawnSync } from 'node:child_process';

// A suite has to run as a top-level run, not as a nested one: when this gate is itself invoked from
// inside a test (which is how tests/zero_case_gate.test.js proves it), the inherited
// NODE_TEST_CONTEXT makes the child emit no TAP of its own, and the gate would read that silence as
// "reported no count" and refuse a suite that ran fine.
const childEnv = { ...process.env };
delete childEnv.NODE_TEST_CONTEXT;

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: node tools/zero-case-gate.mjs <suite.test.js>...');
  process.exit(2);
}

let bad = 0;
for (const file of files) {
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], {
    encoding: 'utf8',
    env: childEnv,
  });
  const out = `${run.stdout || ''}${run.stderr || ''}`;
  // node's TAP reporter escapes a leading '#' printed by a test, so the line arrives as '# \# cases'.
  const lines = out.split('\n').map((l) => l.replace(/^# \\# cases /, '# cases ')).filter((l) => l.startsWith('# cases '));
  const failed = /^# fail ([1-9]\d*)/m.test(out);
  if (lines.length === 0) {
    console.log(`REFUSED ${file}: the run reported no case count, so nothing says it measured anything`);
    bad += 1;
    continue;
  }
  for (const line of lines) {
    const m = /^# cases (\S+) (\d+) floor (\d+)( skipped| nothing-to-count (.+))?/.exec(line);
    if (!m) {
      console.log(`REFUSED ${file}: unreadable case line: ${line}`);
      bad += 1;
      continue;
    }
    const n = Number(m[2]);
    const floor = Number(m[3]);
    if (m[5]) {
      const why = (m[5] || '').trim();
      if (!why) {
        console.log(`REFUSED ${file}: ${m[1]} claims nothing to count without saying why`);
        bad += 1;
      } else {
        console.log(`NOTHING-TO-COUNT ${file}: ${m[1]} (${why})`);
      }
      continue;
    }
    if (m[4]) {
      console.log(`SKIPPED ${file}: ${m[1]} executed ${n} case(s) and reported the skip - not a pass, not a refusal`);
      continue;
    }
    if (n < floor || n === 0) {
      console.log(`REFUSED ${file}: ${m[1]} executed ${n} case(s), floor ${floor} - a pass over ${n} cases measured nothing`);
      bad += 1;
    } else {
      console.log(`OK ${file}: ${m[1]} executed ${n} case(s), floor ${floor}${failed ? ' (the run itself had failures, see TAP)' : ''}`);
    }
  }
}
process.exit(bad === 0 ? 0 : 1);
