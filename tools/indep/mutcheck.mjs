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
// WHAT THE ZERO CEILING OBLIGES, and who it lands on. Now that every unit type has a mutation, a new
// generator unit has to arrive with its mutation IN THE SAME COMMIT or this workflow reddens. That is
// deliberate, and it means a lane adding a unit mid-PR can see a red that is not its bug: the red is
// this gate doing its job, and the fix is to add the entry below rather than to raise the ceiling.
// The file to edit is this one, the MUTATIONS table in tools/indep/mutcheck.mjs; the standard for an
// acceptable entry is in tools/indep/COVERAGE.md under "can fail at all". Mutate what varies with the
// seed, not what the seed happens to make constant: mapset sat unmapped for weeks because its two
// obvious mutations fixed the answer (map_get was asked for a key that was just set, map_has about a
// literal no seed can make a key), while the length moves on every seed.
// THE UNMAPPED CEILING, and why it lives here rather than in the workflow. A plain count of unmapped
// units lets the map rot back to 10 of 52 with nothing going red, and "fail while any unit is
// unmapped" blocks on today's gap. So this is a ratchet: the number of unit types with no declared
// mutation may not go UP. It only ever comes down, and when the last one lands the ceiling is 0 and
// the gate is a completeness gate without anyone deciding to tighten it. The ceiling travels with
// the map so a change to one is visible next to the other.
const MAX_UNMAPPED = 0;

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
  money: [{ label: 'an add becomes a subtract', from: 'print(to_string(m + e));', to: 'print(to_string(m - e));' }],
  struct: [{ label: 'the sum is doubled before it is printed', from: 'print(to_string(p.sum()));', to: 'print(to_string(p.sum() * 2));' }],
  enum: [{ label: 'a different value is classified', from: 'print(classify0(2));', to: 'print(classify0(3));' }],
  // The first attempt narrowed the first call, whose argument is even, so the fallback never ran and
  // the mutation changed nothing: GREEN, and the tool refused the unit. The odd argument is the one
  // that takes the fallback.
  opt: [{ label: 'the fallback changes', from: 'half0(9) ?? -999', to: 'half0(9) ?? -998' }],
  closure: [{ label: 'the closure is called with a different argument', from: 'print(to_string(add(1)));', to: 'print(to_string(add(2)));' }],
  generic: [{ label: 'the larger argument changes', from: 'largest0(-31, 5)', to: 'largest0(-31, 6)' }],
  array: [{ label: 'a different element is added', from: 'print(to_string(xs[0] + xs[2]));', to: 'print(to_string(xs[0] + xs[1]));' }],
  recursion: [{ label: 'a different base case is asked for', from: 'print(to_string(fib0(0)));', to: 'print(to_string(fib0(1)));' }],
  unicode: [{ label: 'bytes are counted as characters', from: 'print(to_string(string::byte_len(s)));', to: 'print(to_string(string::char_len(s)));' }],
  // Same lesson as opt: find0(4) returns a value, so its fallback never runs. find0(0) returns none.
  optchain: [{ label: 'the chain fallback changes', from: 'find0(0)?.v ?? -1', to: 'find0(0)?.v ?? -2' }],
  vec2: [{ label: 'a different element is printed', from: 'print(to_string(v[0]));', to: 'print(to_string(v[1]));' }],
  interp: [{ label: 'the interpolated literal changes', from: 'print("a={a} name={name}");', to: 'print("A={a} name={name}");' }],
  contractfail: [{ label: 'the call no longer breaks the contract', from: 'print(to_string(overdraw0(177, 177)));', to: 'print(to_string(overdraw0(177, 176)));' }],
  bytes: [{ label: 'a different byte string is compared', from: 'crypto::utf8("hi")', to: 'crypto::utf8("ho")' }],
  timestamp: [{ label: 'the comparison is reversed', from: 'print(to_string(a < b));', to: 'print(to_string(a > b));' }],
  fnval: [{ label: 'the function value is called with a different argument', from: 'twice0(inc0, 4)', to: 'twice0(inc0, 5)' }],
  nested: [{ label: 'a nested field is off by one', from: 'print(to_string(o.inner.v));', to: 'print(to_string(o.inner.v + 1));' }],
  modvar: [{ label: 'a read becomes a bump', from: 'print(to_string(peekmv0()));', to: 'print(to_string(bumpmv0()));' }],
  // Two attempts were rejected by the checker before this one: *s0 and *b0 both dereference an int64,
  // because s0 and b0 are values and only r0 is a reference. Swapping which branch the if takes is
  // the mutation that stays inside the type system.
  ifptr: [{ label: 'the if takes the other branch', from: 'let r0 = if t0 { &a0 } else { &b0 };', to: 'let r0 = if t0 { &b0 } else { &a0 };' }],
  blocktail: [{ label: 'the block tail is computed differently', from: 'let k0: int64 = 2; k0 * 2', to: 'let k0: int64 = 2; k0 * 3' }],
  ownedfield: [{ label: 'the owned field is printed with a suffix', from: 'print(o.label);', to: 'print(o.label + "!");' }],
  vecofstruct: [{ label: 'the total is off by one', from: 'print(to_string(s0));', to: 'print(to_string(s0 + 1));' }],
  closurecap: [{ label: 'the captured closure is called with a different argument', from: 'print(to_string(add0(1)));', to: 'print(to_string(add0(2)));' }],
  leakcopy: [{ label: 'the total is off by one', from: 'print(to_string(total0));', to: 'print(to_string(total0 + 1));' }],
  leakstr: [{ label: 'the accumulator is off by one', from: 'print(to_string(acc0));', to: 'print(to_string(acc0 + 1));' }],
  vec: [{ label: 'a different value is stored', from: 'v.set(0, -88);', to: 'v.set(0, -87);' }],
  result: [{ label: 'a different input is parsed', from: 'match twice0("97")', to: 'match twice0("98")' }],
  tuple: [{ label: 'the first element changes', from: 'let t = (1, "delta", false);', to: 'let t = (2, "delta", false);' }],
  trap: [{ label: 'the overflow does not happen', from: 'var x: int8 = 127;', to: 'var x: int8 = 126;' }],
  secureid: [{ label: 'the id is compared with itself instead of the other id', from: 'print(to_string(a == b));', to: 'print(to_string(a == a));' }],
  secret: [{ label: 'a secret is compared with the other secret', from: 'print(to_string(crypto::secret_eq(k, k)));', to: 'print(to_string(crypto::secret_eq(k, j)));' }],
  refs: [{ label: 'the mutation adds a different amount', from: 'bump0(&mut s, 5);', to: 'bump0(&mut s, 6);' }],
  // The map and set unit. The obvious mutations here do not change the answer: map_get is asked for a
  // key that was just set, so its ?? fallback never runs, and map_has is asked about "zzz", which no
  // seed can make a key, so flipping it to a real key would be a no-op for every seed but the one it
  // was written against. The length is the one number in the unit that always moves, and it is the
  // unit's first assertion, so an off-by-one there is a real behaviour change on any seed.
  mapset: [{ label: 'the map length is off by one', from: 'print(to_string(collections::map_len(&m)));', to: 'print(to_string(collections::map_len(&m) + 1));' }],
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
console.log('answer: the "measured N unit type(s), not measured M, F failed" line below; the UNMAPPED line after it is what still has no mutation');
console.log(`measured ${measured} unit type(s), not measured ${unmeasured}, ${failed} failed`);
// The ratchet is judged on a full run only: --only measures one unit by design, so the other 51 would
// read as unmapped and the ceiling would fire for the wrong reason.
const ceiling = Number(argOf('max-unmapped', String(MAX_UNMAPPED)));
if (!only && unmeasured > ceiling) {
  const named = UNIT_NAMES.filter((n) => !MUTATIONS[n]);
  console.log(`UNMAPPED ${unmeasured} unit type(s) have no declared mutation, above the ceiling of ${ceiling}: ${named.join(', ')}`);
  console.log('The ceiling only comes down. A new unit type arrives with its mutation, or the ceiling is not raised.');
  console.log('A new generator unit arrives with its mutation in the same commit, or this workflow reddens.');
  console.log('Add it to the MUTATIONS table in tools/indep/mutcheck.mjs: one narrow edit to that unit\'s own generated source,');
  console.log('with the reason it turns the program red. Mutate what varies with the seed, not what the seed makes constant.');
  console.log('The standard for an acceptable entry is in tools/indep/COVERAGE.md under "can fail at all".');
  process.exit(1);
}
process.exit(failed ? 1 : 0);
