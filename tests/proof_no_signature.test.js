// A PROOF THAT HAS NO SIGNATURE TO ASK ABOUT IS NOT A PROOF THAT LOOKED AND SAID NO.
//
// byValueAggArg decides whether a call hands an aggregate over by value, and it reads the callee's
// parameter table to do it. A callee this backend holds no signature for - a std native, a builtin -
// returned the same false as a callee whose parameter it read and found to be a scalar, so a site
// that never had the information was indistinguishable from one that had it and refused. That is
// the same defect the method-call row carried, one layer down, and it is why the reason is counted
// separately: a gate line that says noSig=N says how often the proof declined for lack of a
// signature, which is a fact about the emitter, not about the program.
//
// Both cases below are end-to-end: the summary-deny line is printed by the build itself under
// RUU_DBG_SUMMARY, so the counter is read from a real compilation rather than from a fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;

function summaryLine(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-nosig-'));
  try {
    const file = join(dir, 'm.ruu');
    writeFileSync(file, src);
    const r = spawnSync(process.execPath, [cli, 'build', '--backend=llvm', `--out=${join(dir, 'o')}`, file], {
      encoding: 'utf8',
      env: { ...process.env, RUU_DBG_SUMMARY: '1' },
    });
    const out = r.stdout + r.stderr;
    const line = /summary-deny [^\n]*/.exec(out);
    assert.ok(line, `the build printed no summary-deny line: ${out}`);
    return line[0];
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a callee with no signature counts noSig, and it is its own column', () => {
  // `string::trim` is a std native: the backend has no parameter table for it, so the proof has
  // nothing to ask and used to answer false silently.
  const line = summaryLine(`fn main() {
  let s = "abc";
  let t = string::trim(s);
  print(t);
}
`);
  assert.match(line, /noSig=1/, `the miss is counted: ${line}`);
  // noDecl is its OWN count and it is not zero here, which is the census working rather than a
  // failure: a std native has no declaration to find, so every proof that asks for one on the way
  // past it records an absence. That is a fact about the program, not about the callee, and it is
  // why the two reasons are separate columns rather than one "denied".
  assert.match(line, /noDecl=[1-9][0-9]*/, `the native's missing declaration is counted separately: ${line}`);
  assert.match(line, /retains=0/, `nor with a callee that keeps the pointer: ${line}`);
});

test('a program that calls no native keeps both counters still', () => {
  const line = summaryLine(`fn main() {
  let a = "x" + "y";
  print(a);
}
`);
  assert.match(line, /noSig=0/, `no signature lookup missed: ${line}`);
  assert.match(line, /noDecl=0/, `and no declaration lookup missed either: ${line}`);
});

test('a callee that HAS a signature counts nothing, so the counter can stay still', () => {
  const line = summaryLine(`fn take(s: string) -> int64 { return len(s) as int64; }
fn main() {
  let s = "abc";
  print(to_string(take(s)));
}
`);
  assert.match(line, /noSig=0/, `a user function is not a miss: ${line}`);
  assert.match(line, /retains=0/, line);
});
