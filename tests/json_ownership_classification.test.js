// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// EVERY json:: NATIVE MUST BE CLASSIFIED BY WHAT IT HANDS BACK, AND AN UNCLASSIFIED ONE IS RED.
//
// Why this file exists. The JsonValue drop cannot be an automatic free at block end, because on the
// llvm backend a JsonValue is a block and several json natives hand back a POINTER INTO THE DOCUMENT
// the caller passed in: json::get and json::at return a sub-node, json::as_string's Ok payload is the
// string inside the node (compiler/backend/llvm.js:1008), and json::object_keys returns a Vec whose
// slots are copies but whose element pointers are the document's own keys (:1004). Freeing a document
// while one of those is live is a use-after-free.
//
// A hand-written veto list is a stale refusal waiting to happen: the first person to add a seventh
// accessor will not think about ownership, and the list will keep saying what it said yesterday. So
// the classification is DATA HERE and the test walks the two tables that register the natives - the
// llvm native table and std/signatures.js - and requires every json:: name in either to appear in
// exactly one list below. A new native with no classification reds this test by name.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// HANDS BACK A POINTER INTO THE DOCUMENT IT WAS GIVEN. A document local may NOT be freed while a
// value from one of these is live.
export const RETURNS_A_NODE = {
  'json::get': 'returns ?JsonValue: the sub-node at a key, a pointer into the document',
  'json::at': 'returns ?JsonValue: the sub-node at an index, a pointer into the document',
  'json::as_string': "its Ok payload is the string INSIDE the node (llvm.js:1008), so the wrapper is fresh and the payload is borrowed",
  'json::object_keys': "js_vec_copy of the key vector: the eight-byte slots are copies, every element pointer is the document's own key (llvm.js:1004)",
};

// HANDS BACK A COPY OR A SCALAR. Nothing it returns keeps a pointer into the document.
export const KEEPS_NOTHING = {
  'json::array_len': 'a count',
  'json::object_len': 'a count',
  'json::as_bool': 'a bool',
  'json::as_int': 'an int64',
  'json::as_float': 'a float64',
  'json::as_decimal': 'a decimal value, copied',
  'json::is_null': 'a bool',
  'json::kind': 'a tag string, built fresh',
  'json::stringify': 'a fresh string',
  'json::stringify_pretty': 'a fresh string',
};

// BUILDS A TREE THIS EXPRESSION OWNS. A local bound to one of these holds a document nothing else
// holds - which is what makes it the candidate for the automatic drop in step two.
export const BUILDS_A_TREE = {
  'json::parse': 'parses text into a tree this expression built',
  'json::null': 'a fresh leaf',
  'json::bool': 'a fresh leaf',
  'json::int': 'a fresh leaf',
  'json::float': 'a fresh leaf',
  'json::decimal': 'a fresh leaf',
  'json::str': 'a fresh leaf holding its own copy of the string',
  'json::arr': 'a fresh array node over a Vec it is given',
  'json::obj': 'a fresh object node over the Vecs it is given',
};

const namesIn = (file) => {
  const text = readFileSync(join(root, file), 'utf8');
  return new Set([...text.matchAll(/'json::([a-z_]+)'/g)].map((m) => `json::${m[1]}`));
};

test('every json:: native in either table is classified exactly once', () => {
  const registered = new Set([...namesIn('compiler/backend/llvm.js'), ...namesIn('std/signatures.js')]);
  const lists = { RETURNS_A_NODE, KEEPS_NOTHING, BUILDS_A_TREE };
  const problems = [];
  for (const name of [...registered].sort()) {
    const hits = Object.keys(lists).filter((k) => Object.prototype.hasOwnProperty.call(lists[k], name));
    if (hits.length === 0) problems.push(`${name} is registered and NOT CLASSIFIED - decide whether it hands back a pointer into the document, a copy, or a tree of its own`);
    if (hits.length > 1) problems.push(`${name} is classified in more than one list: ${hits.join(', ')}`);
  }
  for (const [listName, list] of Object.entries(lists)) {
    for (const name of Object.keys(list)) {
      if (!registered.has(name)) problems.push(`${name} is in ${listName} but is not registered in either table - a classification for a native that does not exist`);
    }
  }
  assert.deepEqual(problems, [], `\n${problems.join('\n')}\n`);
});

test('the two tables register the same json:: set', () => {
  const llvm = namesIn('compiler/backend/llvm.js');
  const sigs = namesIn('std/signatures.js');
  const onlyLlvm = [...llvm].filter((n) => !sigs.has(n));
  const onlySigs = [...sigs].filter((n) => !llvm.has(n));
  assert.deepEqual(onlyLlvm, [], `registered in the llvm table but not in std/signatures.js: ${onlyLlvm.join(', ')}`);
  assert.deepEqual(onlySigs, [], `in std/signatures.js but not in the llvm table: ${onlySigs.join(', ')}`);
});
