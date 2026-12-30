// THE KEY REGISTER, KEPT TRUE. docs/KEYS.md lists every memo key that is built from more than one
// part, with the property it must hold and how that property is known. This test holds the two
// halves of that claim to the code:
//
//   the PROBES drive two distinguishable inputs through each function registered as "tested" and
//   compare the keys - a row that cannot fail is not evidence, so every probe is a pair that would
//   collide under the naive spelling (a bare separator join);
//
//   the SCAN reads compiler/backend/llvm.js, finds every helperMemo.set and _nonRetainCache.set,
//   maps each to the function that owns it, and fails when that function has no row. A new memo
//   key therefore arrives with a row rather than after someone measures it in production.
//
// A row registered as "argued" is weaker than one registered as "tested" and the register says so
// in its own column; this test only requires that an argued row carries a real argument, not that
// it be provable by a probe nobody could write.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LLVM = join(root, 'compiler/backend/llvm.js');
const DOC = join(root, 'docs/KEYS.md');

// The register, as data. `sites` are the functions whose memo keys this row answers for: the scan
// maps each `.set` site to its enclosing function and looks it up here.
// `probe` is the function the test drives two inputs through; `sites` are the functions whose memo
// keys the row answers for, which is what the scan looks up. A row may have a probe and no sites
// (a builder the emitter calls) or sites and no probe (a row that is argued).
const REGISTER = [
  { id: 'typeKey', probe: 'typeKey', sites: [], evidence: 'tested' },
  { id: 'keyFromParts', probe: 'keyFromParts', sites: ['vtableGlobal', 'defaultMethodFn'], evidence: 'tested' },
  { id: 'nonRetainCache', probe: null, sites: ['nonRetainingFieldBorrow', 'borrowClearedForField', 'escapeSummary'], evidence: 'argued' },
  { id: 'helper', probe: null, sites: ['helper'], evidence: 'argued' },
];

const { typeKey, keyFromParts } = llvmInternals;

test('a type key is injective over the kinds it is given', () => {
  assert.equal(typeof typeKey, 'function', 'typeKey must be exported for its probe');
  const prim = (name) => ({ k: 'prim', name });
  const pairs = [
    // Two kinds that share a name: the key must carry the kind, not only the name. Before typeKey
    // enumerated its kinds, `opt` and `ref` had no case at all and fell to one default, so a `?T`
    // and a `&T` produced the same helper name.
    [{ k: 'opt', inner: prim('int64') }, { k: 'ref', mut: false, inner: prim('int64') }],
    [{ k: 'ref', mut: true, inner: prim('int64') }, { k: 'ref', mut: false, inner: prim('int64') }],
    [{ k: 'named', kind: 'struct', name: 'A::B' }, { k: 'named', kind: 'enum', name: 'A::B' }],
    [{ k: 'named', kind: 'struct', name: 'A' }, { k: 'named', kind: 'struct', name: 'A::B' }],
    [{ k: 'tuple', elems: [prim('int64'), prim('int64')] }, { k: 'array', elem: prim('int64'), len: 2 }],
  ];
  for (const [a, b] of pairs) {
    assert.notEqual(typeKey(a), typeKey(b), `typeKey produced one key for two types: ${typeKey(a)}`);
  }
  assert.throws(() => typeKey({ k: 'a-kind-nobody-handles' }), /typeKey has no case/, 'an unhandled kind must refuse rather than share a key');
});

test('a parts key is injective over its parts, including parts that contain the separator', () => {
  assert.equal(typeof keyFromParts, 'function', 'keyFromParts must be exported for its probe');
  const pairs = [
    // THE PAIR THAT FAILED: a module-qualified struct name against a module-qualified trait name.
    [['A::B', 'C'], ['A', 'B::C']],
    [['a:b', 'c'], ['a', 'b:c']],
    [['', 'a'], ['a', '']],
    [['A', 'B', 'C'], ['A::B', 'C']],
  ];
  for (const [a, b] of pairs) {
    assert.notEqual(keyFromParts(a), keyFromParts(b), `keyFromParts produced one key for two inputs: ${keyFromParts(a)}`);
  }
});

test('every memo key in the emitter is registered, and the register matches the document', () => {
  const src = readFileSync(LLVM, 'utf8').split('\n');
  const siteOf = new Map(); // function name -> the .set lines it owns
  let fn = null;
  for (const line of src) {
    const m = /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/.exec(line);
    // A control-flow head is not the function that owns the next statement: `if (...) {` would
    // otherwise become the owner of every memo key set inside an if block.
    if (m && !['if', 'for', 'while', 'switch', 'catch', 'return'].includes(m[1])) fn = m[1];
    if (/(helperMemo|_nonRetainCache)\.set\(/.test(line)) {
      if (!siteOf.has(fn)) siteOf.set(fn, []);
      siteOf.get(fn).push(line.trim());
    }
  }
  assert.ok(siteOf.size > 0, 'the scan found no memo keys at all, so it is looking in the wrong place');
  const registered = new Set(REGISTER.flatMap((r) => r.sites));
  for (const [owner, lines] of siteOf) {
    assert.ok(registered.has(owner), `a memo key is set in '${owner}' and docs/KEYS.md has no row for it: ${lines[0]}`);
  }
  // The other direction: a row that names a function which no longer sets a key is stale.
  for (const row of REGISTER) {
    for (const site of row.sites) {
      assert.ok(siteOf.has(site), `docs/KEYS.md row '${row.id}' names '${site}', which sets no memo key`);
    }
  }
  // And the document itself: every id in the table, and an argument behind every "argued".
  const doc = readFileSync(DOC, 'utf8');
  for (const row of REGISTER) {
    assert.ok(doc.includes(`\`${row.id === 'nonRetainCache' ? 'nonRetainingFieldBorrow' : row.id}\``) || doc.includes(row.id),
      `docs/KEYS.md does not mention '${row.id}'`);
    assert.ok(['tested', 'argued'].includes(row.evidence));
  }
  const arguedRows = doc.split('\n').filter((l) => l.startsWith('|') && l.includes('| argued |'));
  assert.ok(arguedRows.length >= 2, 'the argued rows lost their argument column');
  for (const l of arguedRows) {
    const why = l.split('|').slice(-2)[0].trim();
    assert.ok(why.length >= 80, `an argued row carries no real argument: ${l.slice(0, 80)}`);
  }
});
