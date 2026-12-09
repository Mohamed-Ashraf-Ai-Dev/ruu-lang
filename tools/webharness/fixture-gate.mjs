// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The gate for a .ruu fixture: it runs the fixture on a backend and decides pass or fail from its
// output, so a case can say UNRESOLVED and be counted as a failure instead of passing quietly.
//
//   node tools/webharness/fixture-gate.mjs tests/game/physics_platform.ruu
//   node tools/webharness/fixture-gate.mjs tests/game/physics_platform.ruu --backend=js
//
// A fixture prints one line per case, starting PASS, FAIL or UNRESOLVED, and ends with "FAILS n".
// The rule this file exists for: UNRESOLVED is a failure. A case that cannot reach its claim must not
// print a number it cannot vouch for, and it must not pass either - if only the fixture knew about
// UNRESOLVED, then any future fixture that forgot to print the line would pass silently, which is the
// same defect one level up. So the decision lives here, in the gate, and the case's reason is printed
// with it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const backendArg = args.find((a) => a.startsWith('--backend='));
const backend = backendArg ? backendArg.slice('--backend='.length) : 'interp';
if (!file && !args.includes('--selftest')) {
  console.error('usage: node tools/webharness/fixture-gate.mjs <fixture.ruu> [--backend=interp|js|llvm]');
  process.exit(2);
}

// The verdict, split out so the gate's own behaviour can be tested without a fixture. `ok` is false
// for a FAIL, an UNRESOLVED, or a run that never printed its FAILS line.
const verdict = (text) => {
  const lines = text.split('\n');
  const pass = lines.filter((l) => l.startsWith('PASS '));
  const fail = lines.filter((l) => l.startsWith('FAIL '));
  const unresolved = lines.filter((l) => l.startsWith('UNRESOLVED'));
  const totals = lines.filter((l) => l.startsWith('FAILS '));
  return { pass, fail, unresolved, totals, ok: fail.length === 0 && unresolved.length === 0 && totals.length > 0 };
};

if (args.includes('--selftest')) {
  // Three canned runs. The middle one is the defect this file exists for: a fixture that prints
  // UNRESOLVED and still says FAILS 0 must not pass the gate.
  const cases = [
    ['all pass', 'PASS a\nPASS b\nFAILS 0\n', true],
    ['one fail', 'PASS a\nFAIL b\nFAILS 1\n', false],
    ['unresolved with FAILS 0', 'PASS a\nUNRESOLVED could not reach its claim\nFAILS 0\n', false],
    ['no FAILS line', 'PASS a\n', false],
  ];
  let bad = 0;
  for (const [name, text, want] of cases) {
    const v = verdict(text);
    const got = v.ok;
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

const v = verdict(out);
console.log(`${file} on ${backend}: ${v.pass.length} PASS, ${v.fail.length} FAIL, ${v.unresolved.length} UNRESOLVED${v.totals.length ? `, fixture says "${v.totals[v.totals.length - 1]}"` : ', no FAILS line'}`);
for (const l of v.fail) console.log(`  ${l}`);
for (const l of v.unresolved) console.log(`  ${l}   <- a case that could not reach its claim counts as a failure`);
if (!v.totals.length) console.log('  no "FAILS n" line: the fixture did not run to its end, so this is a failure');
if (!v.ok) process.exit(1);
console.log('  gate: pass');
