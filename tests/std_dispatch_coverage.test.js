// Every std native in the signature sources must have an entry in the js dispatch table, with the same
// arity - and every name in the table must be in the signatures. The runner found this the hard way:
// std/image.js registered eight img:: names while the module had fifteen, so img::create and
// img::scale typechecked on the js backend and then answered a different error there than on the
// interpreter, and tests/std_differential.test.js went red on those two names only.
//
// THE RULE IS PER MODULE, NOT GLOBAL: some modules are deliberately absent from the js side (mz::,
// sql:: are C-only), so a module that registers nothing here is not a failure. A module that
// registers SOME of its names is, because that is the state a program cannot reason about: a name
// that exists, typechecks, and behaves differently on one backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNATURES } from '../std/signatures.js';
import { createRegistry } from '../std/registry.js';
import { STD_IMPL as CRYPTO_IMPL } from '../std/crypto.js';
import { STD as SEMANTIC_STD } from '../compiler/semantic/stdlib.js';

// THE INTERPRETER HAS TWO TABLES, NOT ONE. compiler/interpreter/interpreter.js builds
// `{ ...CRYPTO_IMPL, ...implTable(createRegistry()) }`: the registry below is the js backend's table and
// the interpreter's, one table serving both, and crypto:: is a second table of its own on both sides.
// So both are checked here - a guard over the registry alone would leave thirty-two names unguarded,
// which is the half-a-surface failure this file exists to prevent.
// crypto:: IS NOT IN std/signatures.js - it is declared in compiler/semantic/stdlib.js, which is where
// the checker reads its parameter and result types from. So the signatures this guard compares against
// are the two sources together, and a name is signed if either one knows it.
const SIGNED = { ...SEMANTIC_STD, ...SIGNATURES };

const reg = createRegistry({ out: () => {}, err: () => {} });
const registered = [...reg.names(), ...Object.keys(CRYPTO_IMPL)];
const mod = (name) => name.slice(0, name.indexOf('::'));
// The crypto table is a plain object of functions that each take ONE argument array, so fn.length is 1
// for every one of them and says nothing about the arity - the arity check therefore applies to the
// registry only, where reg.arity(name) is the number that was declared. Crypto is checked for presence.
const inCrypto = (name) => Object.hasOwn(CRYPTO_IMPL, name);
const registeredModules = new Set(registered.map(mod));

test('the table is not empty and the comparison is not vacuous', () => {
  assert.ok(registered.length > 300, `only ${registered.length} names are registered`);
  assert.ok(Object.keys(SIGNED).length > 300, `only ${Object.keys(SIGNED).length} signatures exist`);
});

test('a module that registers any name registers all of its names, with the signature arity', () => {
  const missing = [];
  const arity = [];
  for (const [name, sig] of Object.entries(SIGNED)) {
    if (!registeredModules.has(mod(name))) continue; // a C-only module: absent on purpose
    if (inCrypto(name)) continue;
    const a = reg.arity(name);
    if (a < 0) { missing.push(name); continue; }
    const want = (sig.params ?? []).length;
    if (a !== want) arity.push(`${name}: dispatch ${a}, signature ${want}`);
  }
  assert.deepEqual(missing, [],
    `these names are in std/signatures.js and in a module the js backend implements, but have no dispatch entry: ${missing.join(', ')}`);
  assert.deepEqual(arity, [], `these dispatch entries take a different number of arguments than their signature: ${arity.join('; ')}`);
});

test('every dispatched name has a signature', () => {
  const extra = registered.filter((n) => !SIGNED[n]);
  assert.deepEqual(extra, [], `these names are dispatched by the js backend and have no signature: ${extra.join(', ')}`);
});
