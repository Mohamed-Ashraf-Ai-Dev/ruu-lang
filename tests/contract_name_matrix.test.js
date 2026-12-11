// What a contract failure names, on all four backends.
//
// docs/REFERENCE.md states two of these and is silent on the rest: section 11's transcripts show
// `postcondition failed in 'abs'` and `precondition failed in 'withdraw'`, both free functions, and
// nothing in the section says how the name is formed when the contract belongs to a method. Section
// 5 states the invariant message, and it names the type (`invariant of 'Account' violated`).
//
// So the method cases below are measured, not derived, and the measurement found a live divergence:
// js qualifies a method's name (`Counter::bump`, `Account::withdraw`) where the interpreter, llvm
// and wasm print the bare name (`bump`, `withdraw`). Free functions agree on all four, and so do
// invariants. The divergence is pinned here as measured rather than excused, so the compiler lane's
// fix changes these assertions with it and the divergence cannot go quiet.
//
// The ruling from the parent on which side is right: the qualified name wins, because a bare `bump`
// stops distinguishing two types' contracts and the position cannot disambiguate a name across a
// program. js is therefore the one backend already matching the target, and the other three are the
// ones to move - which is why this file records both forms rather than asserting one.
//
// The position is not written down here: it is read from the interpreter's own message and the
// three compiled backends are required to match it. A copied line and column would go stale on the
// first comment added to a fixture and would then report a position mismatch when the position is
// right; and the fact this file is about is the NAME, not the position.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, runInterp } from '../tools/indep/run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ruu-names-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// `msg` is what the reference states, or what the interpreter prints where the reference is silent.
// `js` is js's measured form. Everything else is measured per backend at run time.
const CASES = [
  { file: 'name_free_post.ruu', msg: "postcondition failed in 'abs64'", js: "postcondition failed in 'abs64'" },
  { file: 'name_free_pre.ruu', msg: "precondition failed in 'withdraw'", js: "precondition failed in 'withdraw'" },
  { file: 'name_meth_post.ruu', msg: "postcondition failed in 'bump'", js: "postcondition failed in 'Counter::bump'" },
  { file: 'name_meth_pre.ruu', msg: "precondition failed in 'withdraw'", js: "precondition failed in 'Account::withdraw'" },
  { file: 'name_meth_invariant.ruu', msg: "invariant of 'Account' violated", js: "invariant of 'Account' violated" },
];

const firstLine = (r) => (r.stderr ?? '').trim().split('\n')[0];
const literal = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

for (const c of CASES) {
  const path = join(root, 'tests/contract', c.file);

  test(`${c.file}: the interpreter names it as recorded, and the others match its position`, () => {
    const interp = runInterp(path, dir, 120000);
    assert.equal(interp.status, 1, `the fixture must fail: ${firstLine(interp)}`);
    assert.match(firstLine(interp), literal(`runtime error [contract] ${c.msg}`),
      `interpreter: ${firstLine(interp)}`);
    const at = firstLine(interp).match(/prog\.ruu:(\d+:\d+):/);
    assert.ok(at, `the interpreter locates the trap: ${firstLine(interp)}`);

    for (const backend of ['js', 'llvm', 'wasm']) {
      const b = build(path, backend, dir, 180000);
      assert.ok(b.ok, `${backend} build: ${b.build && firstLine(b.build)}`);
      assert.equal(b.run.status, 1, `${backend}: the fixture must fail`);
      assert.match(firstLine(b.run), literal(`prog.ruu:${at[1]}: runtime error [contract]`),
        `${backend}: same position and code as the interpreter: ${firstLine(b.run)}`);
      // js's measured form is the one the ruling wants; the other two are what the fix must move.
      const expected = backend === 'js' ? c.js : c.msg;
      assert.match(firstLine(b.run), literal(expected), `${backend} names it as measured: ${firstLine(b.run)}`);
    }
  });
}
