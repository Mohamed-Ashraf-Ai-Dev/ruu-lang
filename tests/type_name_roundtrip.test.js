// The inverse of ty.show: every type the checker can spell must parse back into the same type.
// This is the test that keeps a name-based type rebuild honest. A generic instantiation carries its
// type arguments as text (`Vec<(int64, int64)>`), so the backend has to parse that text back; the
// old parser only knew primitives, named types and optionals, and every other spelling came back as
// a primitive named by its own text, which no machine type can represent. That is what made a
// tuple-typed callback fail to build on llvm and wasm.
//
// The list below is built by enumerating the kinds, not by sampling: primitives from the type
// module's own set, then each aggregate kind, then the nestings that actually appear in instance
// names. A new kind has to be added here, and it will fail here until the parser knows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIM_NAMES, prim, named, opt, ref, array, tuple, fnType, dynType, rangeType, UNIT, show, equal,
} from '../compiler/types/types.js';
import { parseShownType } from '../compiler/backend/llvm.js';

// The names this "program" declares: a struct, an enum, a trait, and the Vec instances the checker
// creates for a Vec<T> type.
// Declared bases, the way a real build knows them: the backend asks whether a name is a struct or
// an enum by its base (`Vec` for `Vec<int64>`), because every instance of a declared generic is a
// named type of that kind.
const STRUCTS = new Set(['P', 'Box', 'Vec', 'Map']);
const ENUMS = new Set(['E', 'Result']);
const baseOf = (n) => (n.includes('<') ? n.slice(0, n.indexOf('<')) : n);
const isStruct = (n) => STRUCTS.has(n) || STRUCTS.has(baseOf(n));
const isEnum = (n) => ENUMS.has(n) || ENUMS.has(baseOf(n));

const types = [];
const add = (label, t) => types.push([label, t]);

// Every primitive the language has, from the type module rather than a hand-written list.
for (const name of [...PRIM_NAMES].sort()) add(`prim ${name}`, prim(name));

// Named types: a struct, an enum, and generic instances whose names carry their arguments.
add('struct P', named('struct', 'P'));
add('enum E', named('enum', 'E'));
add('Box<int64>', named('struct', 'Box'));
add('Vec<int64>', named('struct', 'Vec<int64>'));
add('Vec<string>', named('struct', 'Vec<string>'));
add('Vec<(int64, int64)>', named('struct', 'Vec<(int64, int64)>'));
add('Map<int64>', named('struct', 'Map<int64>'));
add('Result<int64>', named('enum', 'Result<int64>'));

// Aggregates, one per kind.
add('tuple 2', tuple([prim('int64'), prim('string')]));
add('tuple 3', tuple([prim('int64'), prim('int64'), prim('int64')]));
add('nested tuple', tuple([tuple([prim('int64'), prim('int64')]), prim('int64')]));
add('array', array(prim('int64'), 3));
add('array of string', array(prim('string'), 2));
add('array of tuple', array(tuple([prim('int64'), prim('int64')]), 2));
add('optional int', opt(prim('int64')));
add('optional string', opt(prim('string')));
add('optional tuple', opt(tuple([prim('int64'), prim('int64')])));
add('optional Vec', opt(named('struct', 'Vec<int64>')));
add('optional optional', opt(opt(prim('int64'))));
add('ref', ref(false, prim('int64')));
add('ref mut', ref(true, prim('int64')));
add('ref of Vec', ref(false, named('struct', 'Vec<int64>')));
add('ref of tuple', ref(false, tuple([prim('int64'), prim('string')])));
add('fn', fnType([prim('int64'), prim('string')], prim('bool')));
add('fn of tuple', fnType([tuple([prim('int64'), prim('int64')])], prim('bool')));
add('fn returning tuple', fnType([prim('int64')], tuple([prim('int64'), prim('int64')])));
add('fn of fn', fnType([fnType([prim('int64')], prim('int64'))], prim('int64')));
add('dyn', dynType('Shape'));
add('range', rangeType(prim('int64')));
add('unit', UNIT);

// The nestings an instance name can actually carry, which is where the drift showed up.
add('Vec of array', named('struct', 'Vec<[int64; 3]>'));
add('Vec of optional tuple', named('struct', 'Vec<?(int64, int64)>'));

test('every type the checker can spell parses back from its own spelling', () => {
  assert.ok(types.length >= 40, `the list must enumerate the kinds, not sample them (has ${types.length})`);
  const bad = [];
  for (const [label, t] of types) {
    const text = show(t);
    const back = parseShownType(text, isStruct, isEnum);
    if (!back || !equal(back, t)) bad.push(`${label}: show ${JSON.stringify(text)} parsed as ${JSON.stringify(back)}`);
  }
  assert.deepEqual(bad, [], `types whose spelling does not parse back:\n${bad.join('\n')}`);
});

test('the spelling is stable through a second round trip', () => {
  for (const [label, t] of types) {
    const once = parseShownType(show(t), isStruct, isEnum);
    assert.ok(once, `${label} did not parse`);
    assert.equal(show(once), show(t), `${label} changed spelling on the second round trip`);
  }
});

test('a name that is not a type stays a primitive rather than being guessed', () => {
  // A bare unknown name is a primitive by its own text, which is what the old parser did for
  // everything: the point of the test above is that no spelling in the language lands here.
  assert.deepEqual(parseShownType('T', isStruct, isEnum), { k: 'prim', name: 'T' });
});
