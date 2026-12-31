// THE DIFFERENTIAL'S CHANNEL POLICY, as a rule rather than as whatever compare() happens to do.
//
// On 31 December four seeds reported "stderr text differs" and had been sitting in a findings folder
// for two weeks. Reproduced by hand, all four were the same thing: the interpreter prints the front
// end's warnings during the run, a compiled program cannot because its compilation already happened
// and `ruu build` printed them then, and the runtime error underneath was identical down to the
// column. The lane was red on a channel difference that is structural, and being red on it meant it
// was never green enough to be read.
//
// So the policy has two halves and this file holds both:
//   1. stdout, exit status and RUNTIME-ERROR text are held to equality, with any directory prefix
//      stripped first - the interpreter prints a warning against the absolute path it was given and a
//      runtime error against the bare filename, so raw stderr is not stable even between two runs of
//      the same backend.
//   2. WARNINGS ARE NOT DROPPED. They are compared as a SET against what `ruu check` says about the
//      same program, because a warning that one path emits and the other swallows is a real
//      divergence - and dropping the channel would hide exactly the class those four findings were.
// Two claims, two comparisons, and neither one can be satisfied by writing nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, stripWarnings, warningSet } from '../tools/fuzz/differential.mjs';

const WARNING = '<tmp>/ruu-fuzz-X/case-1.ruu:174:6: warning[E0236]: this if condition is always false, so the body never runs; if that is deliberate, say why in a comment or delete the branch\n'
  + '     |\n 174 |   if false {\n     |      ^\n';
const RUNTIME = 'case-1.ruu:127:24: runtime error [overflow] integer overflow: 32767 does not fit in uint8\n';
const res = (interpErr, compErr, checkErr) => ({
  interp: { stdout: '', stderr: interpErr, status: 1, timedOut: false },
  build: { status: 0, stderr: '', timedOut: false },
  compiled: { stdout: '', stderr: compErr, status: 1, timedOut: false },
  checkStderr: checkErr,
});

test('a warning the interpreter prints and the compiled program cannot is not a finding', () => {
  assert.equal(compare(res(WARNING + RUNTIME, RUNTIME, WARNING)), null);
  // The same thing with the two sides writing the path differently: the prefix is not the claim.
  assert.equal(compare(res(WARNING + RUNTIME, RUNTIME, WARNING.replace('<tmp>/ruu-fuzz-X/', ''))), null);
  // And the comparison really did run: the warning was stripped from one side and kept on the other.
  assert.equal(stripWarnings(WARNING + RUNTIME), RUNTIME.trim());
  assert.deepEqual(warningSet(WARNING), [
    'case-1.ruu:174:6 warning[E0236]: this if condition is always false, so the body never runs; if that is deliberate, say why in a comment or delete the branch',
  ]);
});

test('a warning the front end does not agree with is still a finding', () => {
  const different = compare(res(WARNING + RUNTIME, RUNTIME, WARNING.replace('always false', 'always true')));
  assert.equal(different?.klass, 'warning-set', 'a run that prints a warning check does not is a divergence');
  const missing = compare(res(WARNING + RUNTIME, RUNTIME, ''));
  assert.equal(missing?.klass, 'warning-set', 'a warning no front-end reading agrees with is a divergence');
});

test('the runtime error itself is still held to equality, text and location separately', () => {
  const text = compare(res(RUNTIME, RUNTIME.replace('32767', '32768'), WARNING));
  assert.equal(text?.klass, 'stderr', 'a different runtime error is a text difference');
  const loc = compare(res(RUNTIME, RUNTIME.replace('127:24', '128:24'), WARNING));
  assert.equal(loc?.klass, 'stderr-location', 'the same error at another location is its own class');
});
