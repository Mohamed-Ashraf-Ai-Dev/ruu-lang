// Every std native in std/signatures.js must have an entry in the js dispatch table, with the same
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

const reg = createRegistry({ out: () => {}, err: () => {} });
const registered = reg.names();
const mod = (name) => name.slice(0, name.indexOf('::'));
const registeredModules = new Set(registered.map(mod));

test('the table is not empty and the comparison is not vacuous', () => {
  assert.ok(registered.length > 300, `only ${registered.length} names are registered`);
  assert.ok(Object.keys(SIGNATURES).length > 300, `only ${Object.keys(SIGNATURES).length} signatures exist`);
});

test('a module that registers any name registers all of its names, with the signature arity', () => {
  const missing = [];
  const arity = [];
  for (const [name, sig] of Object.entries(SIGNATURES)) {
    if (!registeredModules.has(mod(name))) continue; // a C-only module: absent on purpose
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
  const extra = registered.filter((n) => !SIGNATURES[n]);
  assert.deepEqual(extra, [], `these names are dispatched by the js backend and have no signature: ${extra.join(', ')}`);
});
