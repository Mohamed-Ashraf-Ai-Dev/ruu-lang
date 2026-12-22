// THE EMITTED-LOOKUP LINT, AND ITS OWN PROOF THAT IT STILL BITES.
//
// A miss in a proof costs a leak and shows up as a number in the gate. A miss in an emission costs
// a wrong program and shows up as nothing. tools/lint-emitted-lookup.mjs exists for the second
// kind: a lookup result must not reach emitted text unresolved.
//
// A lint that has stopped matching looks exactly like a lint that has found nothing, so the tool
// runs a selftest of known-bad and known-good lines on every invocation and exits 2 if the selftest
// stops biting. This file asserts that, and asserts the tool still reports the sites it was built
// to find.
//
// THE FINDING COUNT BELOW IS A RECORD OF BEHAVIOUR, NOT A STANDARD. Six sites were red when the
// lint landed. When they are fixed the count goes to zero and the last case here must be flipped
// from "exit 1 with a named site" to "exit 0" - in the same commit that fixes the last one, not
// before and not silently. Until then a green run here would mean the lint had gone blind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { findingsInLine } from '../tools/lint-emitted-lookup.mjs';

const cli = new URL('../tools/lint-emitted-lookup.mjs', import.meta.url).pathname;

test('the rule flags a lookup pasted into emitted text and not a lookup that is answered', () => {
  // Pasted into the artifact: the result becomes part of the program.
  assert.equal(findingsInLine('return `spawn(${JSON.stringify(this.fnNames.get(worker))})`;').length, 1);
  assert.equal(findingsInLine('lines.push(`export {${this.fnNames.get(name)} as x};`);').length, 1);
  // Answered, guarded, or a table where "not there" is a fact about the program.
  assert.equal(findingsInLine('const callee = this.fnNames.get(key); if (!callee) throw new Error("no method"); return `f(${callee})`;').length, 0);
  assert.equal(findingsInLine('const n = (counts.get(k) ?? 0) + 1;').length, 0);
  assert.equal(findingsInLine('if (m.has(k)) return `v=${m.get(k)}`;').length, 0);
  // A call the EMITTED program makes is text, not a compiler lookup.
  assert.equal(findingsInLine('const get = `${this.expr(t.operand)}.$r.get()`;').length, 0);
  // A comment is prose about a program.
  assert.equal(findingsInLine('// (`v.get(0)` then `f.xs.set(0, 99)` printed 99)').length, 0);
});

test('the tool runs its selftest and does not go vacuous', () => {
  const r = spawnSync(process.execPath, [cli, '--quiet'], { encoding: 'utf8' });
  // 2 is the selftest failing: the lint is not looking at anything, so a clean run would be a lie.
  assert.notEqual(r.status, 2, `the lint's selftest stopped biting: ${r.stderr}`);
  assert.match(r.stderr + r.stdout, /^(?![\s\S]*SELFTEST)/, 'no selftest failure is reported');
});

test('the lint is clean on this tree, and this case reds the moment a lookup reaches emitted text again', () => {
  const r = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  const out = r.stderr + r.stdout;
  assert.match(out, /selftest ok \(\d+ known-bad flagged/, `the selftest line is printed: ${out}`);
  // Six sites were red when the lint landed: js.js consts, the two globals in $initGlobals, byName
  // in the match chain, the near-guarded globalReady, and llvm.js cStructTypes. All six are fixed,
  // so this asserts the tool is CLEAN - and it reds if any lookup result reaches emitted text again,
  // which is the direction a check on a fixed tree should fail in.
  assert.equal(r.status, 0, `the lint must be clean: ${out}`);
  assert.match(out, /no lookup result reaches emitted code unresolved/);
});
