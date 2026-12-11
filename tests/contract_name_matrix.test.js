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
// qualified name is the right one - a bare `bump` stops distinguishing two types' contracts, and the
// position cannot disambiguate a name across a program - so js was already right and the other three
// moved to match it. This file pinned both forms while they differed and now asserts the one form.
//
// The position is not written down here: it is read from the interpreter's own message and the
// three compiled backends are required to match it. A copied line and column would go stale on the
// first comment added to a fixture and would then report a position mismatch when the position is
// right; and the fact this file is about is the NAME, not the position.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';
import { makeInterp } from '../compiler/interpreter/interpreter.js';

const dir = tmp();
test.after(() => clean(dir));

// `msg` is what the reference states, or what all four backends print where the reference is silent.
const CASES = [
  { file: 'name_free_post.ruu', msg: "postcondition failed in 'abs64'" },
  { file: 'name_free_pre.ruu', msg: "precondition failed in 'withdraw'" },
  { file: 'name_meth_post.ruu', msg: "postcondition failed in 'Counter::bump'" },
  { file: 'name_meth_pre.ruu', msg: "precondition failed in 'Account::withdraw'" },
  { file: 'name_meth_invariant.ruu', msg: "invariant of 'Account' violated" },
];

const firstLine = (r) => (r.err ?? '').trim().split('\n')[0];
const literal = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

for (const c of CASES) {
  const path = join(import.meta.dirname, 'contract', c.file);

  test(`${c.file}: the interpreter names it as recorded, and the others match its position`, () => {
    const i = interp(path);
    assert.equal(i.status, 1, `the fixture must fail: ${firstLine(i)}`);
    assert.match(firstLine(i), literal(`runtime error [contract] ${c.msg}`), `interpreter: ${firstLine(i)}`);
    // The interpreter names the file it was given, so the position is read with the file name it
    // printed rather than with a literal `prog.ruu`: these fixtures are run by their own paths.
    const at = firstLine(i).match(/^(\S+\.ruu):(\d+:\d+):/);
    assert.ok(at, `the interpreter locates the trap: ${firstLine(i)}`);

    for (const backend of ['js', 'llvm', 'wasm']) {
      const b = built(path, backend, dir);
      assert.ok(!b.buildFailed, `${backend} build: ${firstLine(b)}`);
      assert.equal(b.status, 1, `${backend}: the fixture must fail`);
      assert.match(firstLine(b), literal(`${at[1]}:${at[2]}: runtime error [contract]`),
        `${backend}: same position and code as the interpreter: ${firstLine(b)}`);
      // One form on every backend: the qualified name for a method, the bare name for a free
      // function. A backend that drifted back to the bare method name fails here.
      assert.match(firstLine(b), literal(c.msg), `${backend} names it as the others do: ${firstLine(b)}`);
    }
  });
}

// The fallback, pinned rather than argued.
//
// The interpreter builds the contract name with `f.kind === 'method' ? `${f.owner}::${f.name}` : f.name`.
// The free-function rows above exercise the else branch on a node where `kind` is present and is not
// 'method', which is not the same thing as a node where `kind` is absent. `makeInterp` loads through
// the front end and interprets the AST rather than the lowered IR, so the node it calls genuinely has
// no `kind` and no `owner` - the case the fallback exists for. This test asserts that the node it
// built really is missing them before asserting the message, so the case cannot silently become a
// duplicate of the free-function row if the loader changes.
test('a node with no kind falls back to the bare name, never undefined::name', () => {
  const it = makeInterp(`struct C { n: int64 }

impl C {
  fn bump(&mut self) -> int64
    ensure self.n == self.n + 1
  {
    self.n = self.n + 1;
    return self.n;
  }
}

fn main() {
  var c: C = C { n: 1 };
  c.bump();
}`);
  const sig = it.env.methods.get('C').get('bump');
  assert.equal(sig.node.kind, undefined, 'the AST node carries no kind, which is the case under test');
  assert.equal(sig.node.owner, undefined, 'the AST node carries no owner, which is the case under test');
  let trapped = null;
  try { it.callByName('main', []); } catch (e) { trapped = e; }
  assert.ok(trapped, 'the fixture must trap');
  assert.equal(trapped.kind, 'contract', `trapped: ${trapped && trapped.message}`);
  assert.match(trapped.message, /postcondition failed in 'bump'$/,
    `the fallback prints the bare name: ${trapped.message}`);
  assert.doesNotMatch(trapped.message, /undefined/, `never undefined::name: ${trapped.message}`);
});
