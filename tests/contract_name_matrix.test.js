// What a contract failure names, on all four backends.
//
// docs/REFERENCE.md states two of these and is silent on the rest: section 11's transcripts show
// `postcondition failed in 'abs'` and `precondition failed in 'withdraw'`, both free functions, and
// nothing in the section says how the name is formed when the contract belongs to a method. Section
// 5 states the invariant message, and it names the type (`invariant of 'Account' violated`).
//
// So the method cases below are measured, not derived. When they were first measured they disagreed:
// js qualified a method's name (`Counter::bump`, `Account::withdraw`) while the interpreter, llvm and
// wasm printed the bare name (`bump`, `withdraw`), with the same position and code on all four. The
// ruling was that the qualified name is right - a bare `bump` stops distinguishing two types'
// contracts, and the position cannot disambiguate a name across a program - so js was already right
// and the other three moved to match it on 2026-12-11. This file pinned both forms while they
// differed and now asserts the one form, which is what "the fix turns the assertions over with it"
// means; the free-function and invariant rows never differed and are unchanged.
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

// `msg` is what the reference states, or what all four backends print where the reference is silent.
// It is the same expectation for every backend now; while the divergence was live this table carried
// js's form separately, and the git history of this file is the record of that.
const CASES = [
  { file: 'name_free_post.ruu', msg: "postcondition failed in 'abs64'" },
  { file: 'name_free_pre.ruu', msg: "precondition failed in 'withdraw'" },
  { file: 'name_meth_post.ruu', msg: "postcondition failed in 'Counter::bump'" },
  { file: 'name_meth_pre.ruu', msg: "precondition failed in 'Account::withdraw'" },
  { file: 'name_meth_invariant.ruu', msg: "invariant of 'Account' violated" },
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
      // One form on every backend: the qualified name for a method, the bare name for a free
      // function. A backend that drifted back to the bare method name fails here.
      assert.match(firstLine(b.run), literal(c.msg), `${backend} names it as the others do: ${firstLine(b.run)}`);
    }
  });
}
