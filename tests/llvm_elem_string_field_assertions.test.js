// TWO ASSERTIONS THE STRING-ELEMENT-FIELD FIX DEPENDS ON, each proved able to fail.
//
// The fix (commit "llvm: a Vec element's heap string field is freed by the element walk") rests on
// two facts that nothing asserted, and a guarantee nothing asserts is exactly what this project keeps
// getting hurt by. The first: the element's field table admits a string field at all - and it did not
// for a reason nobody could see, because a string field's own type is k:'prim', so the prim/enum
// continue matched it one line above the string test and the function returned null without ever
// looking at a string. A table that cannot be consulted reads exactly like a table that looked and
// said no. The second: the push proof exempts the one expression it is proving from the mention walk
// BY NODE IDENTITY, which is only narrow if two mentions of one local are two node objects. If a
// parser or a rewriter ever shared one node between two positions, exempting it would exempt both
// mentions and the walk would stop seeing the second holder - a free taken on someone else's block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { parse } from '../compiler/parser/parser.js';

// A struct with a scalar field and a string field, in the shape the element-field table reads:
// g.structInfo(name).fields[i].ty, where a string field's type is k:'prim' with name 'string'.
const stubGenerator = (fields) => ({ structInfo: () => ({ fields }) });
const prim = (name) => ({ k: 'prim', name });

test('ownedFieldsOfType admits a string field, and it is not swallowed by the prim continue', () => {
  const g = stubGenerator([{ ty: prim('int32') }, { ty: prim('string') }]);
  const plan = llvmInternals.ownedFieldsOfType(g, 'Tag');
  assert.ok(plan, 'a struct with a string field has a field plan; null means the table never looked');
  assert.deepEqual(plan, [{ index: 1, kind: 'string' }],
    'the string field is in the plan as its own kind, so the element walk frees it as one block');
  // The control: a struct of scalars alone produces NO ENTRIES - an empty list, not a plan with a
  // zero-kind field in it - which is what keeps the walk off elements that own nothing. It is an
  // empty list rather than null because the function returns the field list it built; a null here
  // would mean it refused to look, and that is the bug this file is about.
  assert.deepEqual(llvmInternals.ownedFieldsOfType(stubGenerator([{ ty: prim('int32') }]), 'Tag'), []);
});

test('two mentions of one local are two node objects, which is what makes the exemption narrow', () => {
  const ast = parse([
    'fn main() -> Result<()> {',
    '  var s: string = "a";',
    '  print(s);',
    '  print(s);',
    '  return core::ok(());',
    '}',
  ].join('\n'));
  const mentions = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Path' && n.segments?.length === 1 && n.segments[0] === 's') mentions.push(n);
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(ast);
  assert.ok(mentions.length >= 2, `expected at least two mentions of s, found ${mentions.length}`);
  assert.equal(new Set(mentions).size, mentions.length,
    'every mention is its own object: an exemption by node identity can only be as narrow as this');
});
