// EVERY VEC METHOD THAT MUTATES ITS HEADER MUST BE IN VEC_HEADER_MUTATORS, AND THE LIST IS DERIVED.
//
// llvm.js:1080 names the methods that can change a Vec's header, and the loop-hoist proof refuses to
// hoist when it sees one (:1161). The safety of that refusal does not live in the set alone: :1162
// accepts any method in the two-name VEC_HEADER_READERS set, so a mutator missing from MUTATORS is
// refused today only because it is also absent from READERS. Ordering saves it, and ordering stops
// saving it the moment READERS grows.
//
// So this test does not ask whether a member works. It asks whether the ENUMERATION is complete, and it
// derives the enumeration from the one place that decides what a Vec method is: the checker's Vec
// method table in compiler/semantic/checker.js, where every method is declared with `self(true)` when
// it takes a mutable borrow and `self(false)` when it does not. A method added to the language with
// `self(true)` therefore reds this test until someone classifies it here - which is the point: a new
// mutator must be a decision, not an omission.
//
// `set` IS THE ONE DOCUMENTED EXCEPTION. It takes `self(true)` because it writes through the vector,
// but it writes an ELEMENT through the data pointer and cannot change the length or the capacity, so a
// hoisted length stays true across it. The exception is listed rather than inferred, and the test
// asserts that every listed exception is still a method the table declares - a stale exception reds
// too, so the list cannot quietly rot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHECKER = join(root, 'compiler/semantic/checker.js');
const BACKEND = join(root, 'compiler/backend/llvm.js');

// The methods the language declares as taking a mutable self, read out of the checker's Vec table.
const mutatingMethods = () => {
  const src = readFileSync(CHECKER, 'utf8');
  const start = src.indexOf('installVec(key, elem)');
  assert.ok(start > 0, 'the Vec method table (installVec) is gone from compiler/semantic/checker.js - this test cannot find the enumeration it derives from');
  // The table is the argument to this.methods.set inside installVec, so the window starts there and
  // runs past the entries; a fixed window with a content check is steadier than matching a closing brace.
  const table = src.slice(start, start + 4000);
  assert.ok(table.includes('push: m([self(true)'), 'installVec no longer contains a Vec method table with push in it, so this test is reading the wrong window');
  const found = [...table.matchAll(/^\s{6}([a-z_][a-z0-9_]*): m\(\[self\(true\)/gm)].map((x) => x[1]);
  assert.ok(found.length > 0, 'no method in the Vec table takes self(true), so the table changed shape and this test is reading nothing');
  return found;
};

// The members of VEC_HEADER_MUTATORS, read out of the backend.
const headerMutators = () => {
  const src = readFileSync(BACKEND, 'utf8');
  const at = src.indexOf('const VEC_HEADER_MUTATORS = new Set([');
  assert.ok(at > 0, 'VEC_HEADER_MUTATORS is gone from compiler/backend/llvm.js - this test has nothing to check');
  const body = src.slice(at, src.indexOf(']);', at));
  const names = [...body.matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((x) => x[1]);
  assert.ok(names.length > 0, 'VEC_HEADER_MUTATORS parsed to nothing, so the set changed shape and this test would pass over an empty list');
  return names;
};

// Methods that take a mutable self and still cannot move the header. Each one needs a reason, and the
// reason is why it is safe to hoist a length across it.
const EXCEPTIONS = new Map([
  ['set', 'writes an element through the data pointer; the length and the capacity are untouched'],
]);

test('every Vec method that takes self(true) is classified in VEC_HEADER_MUTATORS', () => {
  const mutating = mutatingMethods();
  const mutators = headerMutators();
  const unclassified = mutating.filter((name) => !mutators.includes(name) && !EXCEPTIONS.has(name));
  assert.deepEqual(unclassified, [],
    `these Vec methods take a mutable self but are in neither VEC_HEADER_MUTATORS nor the documented exceptions: ${unclassified.join(', ')}. A mutator that is not listed is refused today only because it is also absent from VEC_HEADER_READERS, and that ordering is not a guarantee. Classify each one: add it to VEC_HEADER_MUTATORS, or add it to EXCEPTIONS with the reason it cannot move the header`);
});

test('every documented exception is still a method the Vec table declares', () => {
  const mutating = mutatingMethods();
  const stale = [...EXCEPTIONS.keys()].filter((name) => !mutating.includes(name));
  assert.deepEqual(stale, [],
    `these names are listed as exceptions but the Vec table no longer declares them as taking self(true): ${stale.join(', ')}. Remove them, so the exception list stays a record of real decisions rather than of methods that no longer exist`);
});

// A DIAGNOSTIC, NOT A FAILURE: names in VEC_HEADER_MUTATORS that no Vec method in the checker table
// declares. They cannot fire today, and they are the forward-looking half of the set - a name that
// arrives in the language later is already covered. Reported on every run so the number is visible
// rather than rediscovered: on f454d766 it is 12 of 17.
test('reports mutator names the language does not declare yet', (t) => {
  const declared = new Set(mutatingMethods());
  const unknown = headerMutators().filter((n) => !declared.has(n));
  t.diagnostic(`VEC_HEADER_MUTATORS holds ${headerMutators().length} names, ${unknown.length} of which no Vec method declares: ${unknown.join(', ')}`);
  assert.ok(headerMutators().length > unknown.length, 'every name in VEC_HEADER_MUTATORS is undeclared, so the set and the language have drifted apart entirely');
});

test('the mutator list is not empty and does not overlap the reader list', () => {
  const mutators = headerMutators();
  assert.ok(mutators.length >= 5, `VEC_HEADER_MUTATORS parsed to ${mutators.length} names, which is fewer than the table has ever held - check the parse before trusting a green run`);
  const src = readFileSync(BACKEND, 'utf8');
  const at = src.indexOf('const VEC_HEADER_READERS = new Set([');
  assert.ok(at > 0, 'VEC_HEADER_READERS is gone, and this test exists because of the ordering between the two sets');
  const readers = [...src.slice(at, src.indexOf(']);', at)).matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((x) => x[1]);
  const both = mutators.filter((n) => readers.includes(n));
  assert.deepEqual(both, [], `these names are in BOTH VEC_HEADER_MUTATORS and VEC_HEADER_READERS: ${both.join(', ')}. MUTATORS is checked first so the mutator wins, but a name in both is a contradiction in the file and should be settled, not ordered around`);
});
