#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Can each generator unit fail at all?
//
// unitcheck.mjs proves every unit's program is accepted, is the unit's own program, and answers
// what the model says. That is a green run, and a green run says nothing about whether the unit
// could ever have gone red: an assertion that cannot fail and an assertion that happens to hold
// look identical from the outside. This tool asks the other question, per unit, by breaking the
// thing the unit asserts and requiring its program to go red - and only its program, because the
// mutation is applied to that unit's generated source and nothing else is touched.
//
// Red here means the model comparison in run.mjs reports a disagreement. What red looks like, from
// the first unit measured: `require amount <= balance` narrowed to `<` gives
// "model-exit: model 0 got 1 (trap [contract] precondition failed in 'withdraw0')".
//
// A unit with no declared mutation is printed as NOT MEASURED and counted. It is never counted as
// measured: a blank reads as a pass, and the whole point of the table is that an unmeasured unit
// must not look like one that was cleared.
//
// usage:
//   node tools/indep/mutcheck.mjs              # every unit with a declared mutation
//   node tools/indep/mutcheck.mjs --only=contract
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genProgram, UNIT_NAMES } from './gen.mjs';
import { runInterp, check, vsModel } from './run.mjs';

const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const SEED = Number(argOf('seed', '900'));
const only = argOf('only', '');

// One entry per unit: a narrow edit to that unit's own generated source, and the reason it should
// turn the program red. Add entries here as units are measured; an entry whose `from` no longer
// occurs in the generated source is reported as STALE, not skipped, because a mutation that
// silently stopped applying would otherwise read as a unit that passes.
const MUTATIONS = {
  contract: [
    { label: 'precondition narrowed', from: 'require amount <= balance', to: 'require amount < balance', expect: /precondition failed/ },
    { label: 'postcondition broken', from: 'ensure result == balance - amount', to: 'ensure result == balance + amount', expect: /postcondition failed/ },
  ],
  arith: [{ label: 'doubling becomes tripling', from: 'print(to_string((w as int64) * 2));', to: 'print(to_string((w as int64) * 3));' }],
  bool: [{ label: 'and becomes or', from: 'print(to_string((a >= b) && true));', to: 'print(to_string((a >= b) || true));' }],
  // The first mutation tried here was `count("beta", "be")` -> `count("beta", "b")`, which is not a
  // behaviour change at all: "beta" holds one "b" as well as one "be". It came back GREEN and this
  // tool refused the unit, which is the tool working. The entry below actually changes the answer.
  str: [{ label: 'a suffix test asks for the wrong suffix', from: 'string::ends_with("beta", "a")', to: 'string::ends_with("beta", "b")' }],
  float: [{ label: 'a multiply becomes an add', from: 'print(to_string(a * b));', to: 'print(to_string(a + b));' }],
  dec: [{ label: 'a subtract becomes an add', from: 'print(to_string(a - b));', to: 'print(to_string(a + b));' }],
  u64: [{ label: 'a remainder becomes a division', from: 'print(to_string(a % b));', to: 'print(to_string(a / b));' }],
  i128: [{ label: 'a division becomes a multiply', from: 'print(to_string(a / b));', to: 'print(to_string(a * b));' }],
  widths: [{ label: 'doubling becomes tripling', from: 'print(to_string((e as int64) * 2));', to: 'print(to_string((e as int64) * 3));' }],
  loop: [{ label: 'a bounded loop runs one more time', from: 'for k in 0..5', to: 'for k in 0..6' }],
  // The trait-object family. Each of these changes what the object's own method returns, which is the
  // only thing these units print, so a unit whose assertion could not fail would come back green
  // here and be refused. dynvecelem and traitprim share impl text with the struct units but are
  // separate units, so each gets its own entry against its own program.
  dynval: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  dynfield: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  dynret: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  dynvec: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  dynopt: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  dynbranch: [{ label: 'the method returns different text', from: 'return "sq " + to_string(self.n);', to: 'return "SQ " + to_string(self.n);' }],
  traitenum: [{ label: 'the enum arm returns different text', from: 'Sh0::Circ(r) => "circ " + to_string(r)', to: 'Sh0::Circ(r) => "CIRC " + to_string(r)' }],
  traitprim: [{ label: 'the primitive impl returns different text', from: 'return "i32 " + to_string(*self);', to: 'return "I32 " + to_string(*self);' }],
  dynvecelem: [{ label: 'the primitive impl returns different text', from: 'return "i32 " + to_string(*self);', to: 'return "I32 " + to_string(*self);' }],
};

const root = mkdtempSync(join(tmpdir(), 'mutcheck-'));
let measured = 0, unmeasured = 0, failed = 0;
for (const name of UNIT_NAMES) {
  if (only && name !== only) continue;
  const muts = MUTATIONS[name];
  if (!muts || !muts.length) { console.log(`${name}: NOT MEASURED (no mutation declared)`); unmeasured++; continue; }
  const p = genProgram(SEED, { only: name });
  const base = join(root, `${name}.ruu`);
  writeFileSync(base, p.source);
  const baseCheck = check(base, 30000);
  if (baseCheck.status !== 0) { console.log(`${name}: CHECK FAILED on the unmutated program ${baseCheck.stderr.split('\n')[0]}`); failed++; continue; }
  const baseDiff = vsModel(runInterp(base, root, 30000), p.expected);
  if (baseDiff) { console.log(`${name}: the UNMUTATED program is red (${baseDiff.cls} ${baseDiff.detail}), so this unit cannot be measured until that is understood`); failed++; continue; }
  let unitFailed = false;
  for (const m of muts) {
    if (!p.source.includes(m.from)) { console.log(`${name}: STALE mutation "${m.label}" - ${JSON.stringify(m.from)} is not in the generated program any more`); unitFailed = true; continue; }
    const f = join(root, `${name}-mut.ruu`);
    writeFileSync(f, p.source.replace(m.from, m.to));
    const ck = check(f, 30000);
    if (ck.status !== 0) { console.log(`${name}: ${m.label} -> rejected by the checker, so it is not a behaviour mutation: ${ck.stderr.split('\n')[0]}`); unitFailed = true; continue; }
    const d = vsModel(runInterp(f, root, 30000), p.expected);
    if (!d) { console.log(`${name}: ${m.label} -> GREEN, the unit's program did not notice its own assertion being broken`); unitFailed = true; continue; }
    const rightReason = !m.expect || m.expect.test(d.detail ?? '');
    console.log(`${name}: ${m.label} -> RED${rightReason ? '' : ' FOR AN UNEXPECTED REASON'} (${d.cls} ${d.detail})`);
    if (!rightReason) unitFailed = true;
  }
  if (unitFailed) failed++; else measured++;
}
rmSync(root, { recursive: true, force: true });
console.log(`measured ${measured} unit type(s), not measured ${unmeasured}, ${failed} failed`);
process.exit(failed ? 1 : 0);
