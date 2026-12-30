// Every native the checker accepts has an answer in the llvm backend, and the answer is one of three
// shapes rather than a guess.
//
// THE DOOR THIS CLOSES is the one this morning's crypto::to_hex finding came through, one layer out:
// tests/stdlib_registry.test.js walks the INTERPRETER's registry against std/signatures.js and goes
// red when a declared native has no implementation there. Nothing walked the three compiled backends,
// so a name could be declared, absent from every backend table, and read as checked.
//
// The llvm answer has exactly three shapes, and the dispatcher is the source of truth for all three
// (compiler/backend/llvm.js):
//
//   13976  a core:: or reflect:: name in CORE_LOWERED   -> this.coreCall
//   13977  testing::eq                                  -> this.testingEq
//   13979  collections::map and collections::filter     -> this.vecMapFilter
//   else   a key in STD_NATIVES                         -> the C native it names
//
// So the assertion is: every name in STD_TYPES is in one of those sets, and each of the three
// dispatcher lines still names what this test credits it with. A name that falls through all four
// is the finding, not a list entry - it means the checker accepts a call llvm cannot answer.
//
// WHAT IS NOT HERE, deliberately: wasm has no table of its own (it imports llvmInternals and compiles
// the same C runtime), and js routes std calls into compiler/backend/runtime.js functions rather than
// a key table. For those two the question is "does a name resolve at emission", which is a read of
// each backend's resolution path; writing this test for them from the shape of the tables would be a
// green that means nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STD_TYPES } from '../std/signatures.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const LLVM_SRC = readFileSync(join(process.cwd(), 'compiler', 'backend', 'llvm.js'), 'utf8');

// The three names dispatched by hand, each credited only if the dispatcher still names it.
const SPECIAL = new Map([
  ['testing::eq', "if (t.fn === 'testing::eq' && !this.g.fnTypes.get(t.fn)) return this.testingEq(e);"],
  ['collections::map', "if ((t.fn === 'collections::map' || t.fn === 'collections::filter') && !this.g.fnTypes.get(t.fn)) return this.vecMapFilter(e, t.fn.slice(13));"],
  ['collections::filter', "if ((t.fn === 'collections::map' || t.fn === 'collections::filter') && !this.g.fnTypes.get(t.fn)) return this.vecMapFilter(e, t.fn.slice(13));"],
]);

test('every declared native resolves on llvm: a C native, a lowered core/reflect call, or a special', () => {
  const natives = llvmInternals.STD_NATIVES;
  const lowered = llvmInternals.CORE_LOWERED;
  assert.ok(natives && typeof natives === 'object', 'STD_NATIVES is not exposed to the test');
  assert.ok(lowered instanceof Set, 'CORE_LOWERED is not exposed to the test');
  const unanswered = Object.keys(STD_TYPES).filter(
    (n) => !Object.hasOwn(natives, n) && !lowered.has(n) && !SPECIAL.has(n),
  );
  assert.deepEqual(
    unanswered,
    [],
    'the checker accepts these and llvm has no answer for them: ' + unanswered.join(', '),
  );
});

test('each hand-dispatched name is still named by the dispatcher that is credited for it', () => {
  for (const [name, line] of SPECIAL) {
    assert.ok(LLVM_SRC.includes(line), `${name} is credited to a dispatcher line that is no longer in llvm.js`);
  }
  assert.ok(
    LLVM_SRC.includes('CORE_LOWERED.has(t.fn)) return this.coreCall(e, t.fn);'),
    'the CORE_LOWERED dispatch is no longer in llvm.js, so the lowered set proves nothing',
  );
});

test('the lowered set is not a place to park a name that should be a native', () => {
  // A lowered name must start with core:: or reflect::, because the dispatcher only consults the set
  // for those two namespaces. A name from anywhere else in it would be inert and read as covered.
  const stray = [...llvmInternals.CORE_LOWERED].filter((n) => !n.startsWith('core::') && !n.startsWith('reflect::'));
  assert.deepEqual(stray, [], 'these names are in CORE_LOWERED but the dispatcher would never consult them: ' + stray.join(', '));
});
