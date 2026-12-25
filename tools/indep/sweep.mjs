#!/usr/bin/env node
// Same program, same backend, twice: does it answer the same way, and how long does it take?
//
// Two questions the rest of this lane cannot ask. A differential compares backends against each
// other, so a program that answers differently on two runs of the SAME backend looks like agreement
// whenever the two runs happen to line up. And a hang is a silent failure with no message: a run
// that never returns reports nothing, so nothing in a pass/fail suite can name it.
//
// So this tool runs each unit's program twice per backend and records, per pair: both wall-clock
// times, whether the two runs printed the same bytes, exited the same way and wrote the same
// diagnostic, and whether either run exceeded the limit. It reports a table and never a verdict
// per pair - the numbers are the answer, and a pair at 1,900 ms and a pair at 19,000 ms are the
// same word "pass" in any suite that only asks whether it finished.
//
// usage:
//   node tools/indep/sweep.mjs                                  # every unit, interp and js
//   node tools/indep/sweep.mjs --backends=interp,js,llvm,wasm
//   node tools/indep/sweep.mjs --units=arith,contract --limit=20000
//   node tools/indep/sweep.mjs --json=/tmp/sweep.json
//
// Exit status is nonzero when two runs disagree or when any run exceeded the limit, so it can be a
// gate; the table is printed either way, because the interesting number is the margin, not the flag.
import { writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genProgram, UNIT_NAMES } from './gen.mjs';
import { runInterp, build, rerun, ROOT } from './run.mjs';

// Both spellings, because a flag that is silently ignored reads as a default that was chosen:
// `--units=a,b` and `--units a,b`. The first version of this file only took the second, and a run
// asked for three units swept all 52 while looking exactly like a run that had been obeyed.
const argOf = (name, fallback) => {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

// An argument this tool does not understand is an error, not something to ignore: the first version
// silently ignored `--units=a,b` and swept all 52 while the output looked like a completed run of
// the three units that were asked for. A tool that proceeds on an argument it did not parse reports
// on a run nobody requested.
const KNOWN_FLAGS = ['backends', 'units', 'limit', 'seed', 'json'];
const unknown = process.argv.slice(2).filter((a) => a.startsWith('--') && !KNOWN_FLAGS.some((f) => a === `--${f}` || a.startsWith(`--${f}=`)));
if (unknown.length) {
  console.error(`sweep: unknown argument(s): ${unknown.join(' ')}; known: ${KNOWN_FLAGS.map((f) => `--${f}`).join(' ')}`);
  process.exit(2);
}

const BACKENDS = argOf('backends', 'interp,js').split(',').filter(Boolean);
const UNITS = argOf('units', '') ? argOf('units', '').split(',').filter(Boolean) : UNIT_NAMES;
const LIMIT = Number(argOf('limit', '10000'));
const SEED = Number(argOf('seed', '900'));
const JSONOUT = argOf('json', '');
const BUILD_TIMEOUT = { interp: 15000, js: 30000, llvm: 90000, wasm: 90000 };

const scratch = mkdtempSync(join(tmpdir(), 'sweep-'));
const fixtures = join(scratch, 'fixtures');
mkdirSync(fixtures, { recursive: true });

const rows = [];
let exitCode = 0;
try {
  console.log(`# sweep at seed ${SEED}, backends ${BACKENDS.join('+')}, ${UNITS.length} unit(s), limit ${LIMIT} ms`);
  console.log('unit/backend                 run1     run2   same  over lines');
  for (const unit of UNITS) {
    const p = genProgram(SEED, { only: unit });
    const fx = join(fixtures, `${unit}.ruu`);
    writeFileSync(fx, p.source);
    for (const be of BACKENDS) {
      const refused = p.expected.termination?.kind === 'refused'
        && (p.expected.termination.backends ?? []).includes(be);
      let cmd = null;
      if (be !== 'interp') {
        const b = build(fx, be, scratch, BUILD_TIMEOUT[be] ?? 90000);
        if (!b.ok) {
          const detail = (b.build.stderr || '').split('\n')[0] || 'build produced no run line';
          rows.push({ unit, backend: be, built: false, refused, detail, over: false, same: null });
          console.log(`${`${unit}/${be}`.padEnd(26)} ${refused ? 'declared refused' : 'BUILD FAILED'}`);
          if (!refused) exitCode = 1;
          continue;
        }
        cmd = b.cmd;
      }
      const one = () => {
        const t0 = Date.now();
        const r = be === 'interp' ? runInterp(fx, scratch, LIMIT) : rerun(cmd, scratch, LIMIT);
        return { r, ms: Date.now() - t0 };
      };
      const a = one();
      const b2 = one();
      // Two runs that both printed nothing are identical and tell you nothing: the identity claim is
      // only worth something next to the count of lines it was identical about, and next to whether
      // that count is the one the model expects. A program that exits 0 in a millisecond having
      // printed nothing is a harness that did not run it, and comparing it to itself calls that clean.
      const lines1 = a.r.stdout.toString('utf8').split('\n').filter((l) => l !== '').length;
      const matchesModel = JSON.stringify(a.r.stdout.toString('utf8').trimEnd().split('\n').filter((l) => l !== ''))
        === JSON.stringify(p.expected.lines ?? []);
      const same = a.r.stdout.equals(b2.r.stdout)
        && a.r.status === b2.r.status
        && String(a.r.stderr).toString() === String(b2.r.stderr).toString()
        && a.r.timedOut === b2.r.timedOut;
      const over = a.ms >= LIMIT || b2.ms >= LIMIT || a.r.timedOut || b2.r.timedOut;
      rows.push({ unit, backend: be, built: true, refused: false, run1: a.ms, run2: b2.ms, same, over, lines1, linesExpected: (p.expected.lines ?? []).length, matchesModel,
        exit1: a.r.status, exit2: b2.r.status, timedOut: a.r.timedOut || b2.r.timedOut,
        stderr1: String(a.r.stderr).split('\n')[0] ?? '', stderr2: String(b2.r.stderr).split('\n')[0] ?? '' });
      console.log(`${`${unit}/${be}`.padEnd(26)} ${String(a.ms).padStart(6)} ${String(b2.ms).padStart(8)}   ${same ? 'yes ' : 'NO  '} ${over ? 'OVER' : '    '} ${lines1}/${(p.expected.lines ?? []).length} lines${matchesModel ? '' : '  NOT WHAT THE MODEL EXPECTS'}`);
      if (!same || over || !matchesModel) exitCode = 1;
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const differ = rows.filter((r) => r.same === false);
const mismatched = rows.filter((r) => r.matchesModel === false);
const over = rows.filter((r) => r.over);
const slowest = rows.filter((r) => r.built && r.run1 !== undefined).sort((x, y) => Math.max(y.run1, y.run2) - Math.max(x.run1, x.run2)).slice(0, 5);
console.log('');
const summaryLine = `${rows.length} pair(s): ${rows.filter((r) => r.same === true).length} identical, ${differ.length} differing, ${mismatched.length} not what the model expects, ${over.length} over ${LIMIT} ms, ${rows.filter((r) => !r.built && r.refused).length} declared refused, ${rows.filter((r) => !r.built && !r.refused).length} build failed`;
console.log(summaryLine);
for (const r of mismatched) console.log(`  MISMATCH ${r.unit}/${r.backend}: ${r.lines1} line(s) printed, the model expects ${r.linesExpected}`);
for (const r of differ) console.log(`  DIFFERS ${r.unit}/${r.backend}: exit ${r.exit1} vs ${r.exit2}; stderr ${JSON.stringify(r.stderr1)} vs ${JSON.stringify(r.stderr2)}`);
for (const r of over) console.log(`  OVER ${r.unit}/${r.backend}: ${r.run1} ms and ${r.run2} ms${r.timedOut ? ' (timed out)' : ''}`);
for (const r of slowest) console.log(`  slowest ${r.unit}/${r.backend}: ${Math.max(r.run1, r.run2)} ms`);
// A PERSON READS THIS TOP-DOWN, so the summary stays where it is and is repeated here: the detail
// lines above are evidence for it, and the last line is the same sentence the run opened with.
console.log(`answer: ${summaryLine}`);
if (JSONOUT) { writeFileSync(JSONOUT, JSON.stringify({ seed: SEED, limit: LIMIT, backends: BACKENDS, rows }, null, 2)); console.log(`wrote ${JSONOUT}`); }
process.exitCode = exitCode;
