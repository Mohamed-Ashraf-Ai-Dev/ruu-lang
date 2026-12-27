// THE RULE THIS FILE ENFORCES:
//
//   Every function reachable on llvmInternals has a pinned parameter list, and every parameter in
//   that list is READ in the function's own body.
//
// It exists because of a bug that passed every other gate. `unit` was added as the FIRST parameter
// of vendorDefines (wasm's refusal needs the unit to point at the line that asked), and the body was
// never taught to use it: the function took the new argument, read the old ones, and returned what
// it always returned. `node --check` cannot see arity, the type surface is JavaScript, and nothing
// in the suite called the function with a unit in first position, so the change looked green while
// being a no-op - and the callers that DID pass a unit got it read as `target`. Two of the three
// reds on that branch were exactly this: an exported function's call shape moving under a caller
// that had no way to notice.
//
// So the parameter list is pinned here, one line per function, and a change to it has to be written
// down. That is not red tape: the pin is the only place in the tree where "this function's call
// shape is a contract" is stated, so when it reds, the fix is to grep every caller (the tree, the
// tests, the wasm backend's destructuring at the top of compiler/backend/wasm.js) and change them in
// the same commit - or to revert the parameter, because a parameter added and never read is a no-op
// at best and a contract break at worst.
//
// The second half - every parameter is read - is the half that would have caught that bug. A pin
// alone only says the shape is what someone wrote down; it does not say the body uses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

// name -> the parameters as they are WRITTEN in the source, plus the declared count the language
// reports as fn.length (parameters before the first default or rest). Both are pinned: the written
// list catches a parameter added, removed, renamed or reordered; the count catches a default being
// added to or removed from a parameter that callers were already passing.
const PINNED = {
  Generator: { params: ['env', 'gopts = {}'], length: 1 },
  assertBranchConditionsDefined: { params: ['header', 'body'], length: 2 },
  bareNameCount: { params: ['g', 'bare'], length: 2 },
  calleeShape: { params: ['callNode'], length: 1 },
  capDefines: { params: ['opts'], length: 1 },
  escapeSummary: { params: ['g', 'callNode', 'i', 'onlyField = null', 'ctx = null'], length: 3 },
  findZig: { params: [], length: 0 },
  firstNodeWhere: { params: ['unit', 'pred'], length: 2 },
  firstUseOfModule: { params: ['unit', 'prefix'], length: 2 },
  fsDefines: { params: ['opts'], length: 1 },
  fsRootDef: { params: ['opts'], length: 1 },
  fsRootGlobals: { params: ['opts'], length: 1 },
  hostShimObject: { params: [], length: 0 },
  // keyFromParts became a module-level export with the memo-key register: the same function the
  // vtable key is built from, so the table has to name it like every other function on the object.
  keyFromParts: { params: ['parts'], length: 1 },
  minizLink: { params: ['target', 'll'], length: 2 },
  minizUses: { params: ['ll'], length: 1 },
  minizWasmArchive: { params: [], length: 0 },
  ownedFieldsOfType: { params: ['g', 'tyName', 'depth = 0'], length: 2 },
  pcre2Link: { params: ['target', 'll'], length: 2 },
  pcre2Uses: { params: ['ll'], length: 1 },
  pcre2WasmArchive: { params: [], length: 0 },
  requireVendor: { params: ['ll', 'opts', 'target', 'unit = null'], length: 3 },
  resolveTarget: { params: ['name'], length: 1 },
  sdl3Link: { params: ['target', 'll'], length: 2 },
  sdl3Uses: { params: ['ll'], length: 1 },
  summaryDenyLine: { params: ['g'], length: 1 },
  textArchives: { params: ['target', 'probe = vendorArchive'], length: 1 },
  textLink: { params: ['target', 'll', 'probe = vendorArchive'], length: 2 },
  textStackNote: { params: ['target', 'probe = vendorArchive'], length: 1 },
  // typeKey and keyFromParts are exported with the memo-key register: the two functions every
  // memo key in the emitter is built from, so the table names them like every other function
  // on the object rather than leaving the register's own subject unpinned.
  typeKey: { params: ['ty'], length: 1 },
  usesTextNative: { params: ['ll'], length: 1 },
  vendorDefines: { params: ['target', 'll', 'probe = vendorArchive'], length: 2 },
};

// Comments are stripped before the read check, so a parameter that only appears in a comment about
// it is UNREAD, not read. That is the whole point: #513's `unit` was documented and not used.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[\s;{(,])?\/\/[^\n]*/g, (m, lead) => (lead || '') + ' ');
}

// The parameter list of a function as written, taken from the function's own source rather than
// from fn.length, because fn.length stops counting at the first default: requireVendor is written
// with four parameters and reports three.
function writtenParams(fn) {
  const src = fn.toString();
  const open = src.indexOf('(');
  assert.notEqual(open, -1, `${fn.name || 'anonymous function'} has no parameter list in its source`);
  let depth = 0;
  let close = -1;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')') {
      depth--;
      if (depth === 0) { close = i; break; }
    }
  }
  assert.notEqual(close, -1, `${fn.name || 'anonymous function'} has an unbalanced parameter list`);
  const inner = src.slice(open + 1, close);
  const raw = [];
  let cur = '';
  let d = 0;
  for (const ch of inner) {
    if ('([{'.includes(ch)) d++;
    if (')]}'.includes(ch)) d--;
    if (ch === ',' && d === 0) { raw.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) raw.push(cur);
  return { params: raw.map((s) => s.trim()).filter(Boolean), body: stripComments(src.slice(close + 1)) };
}

const functions = Object.entries(llvmInternals).filter(([, v]) => typeof v === 'function');

test('the pinned table is the whole function surface of llvmInternals', () => {
  const actual = functions.map(([k]) => k).sort();
  const pinned = Object.keys(PINNED).sort();
  const missing = actual.filter((k) => !pinned.includes(k));
  const gone = pinned.filter((k) => !actual.includes(k));
  assert.deepEqual(
    { missing, gone },
    { missing: [], gone: [] },
    `llvmInternals changed shape: ${missing.length} function(s) on the object are not pinned (${missing.join(', ') || 'none'}), ` +
      `${gone.length} pinned function(s) are no longer on it (${gone.join(', ') || 'none'}). ` +
      'Add or remove the line in PINNED, and for an addition grep every caller before you do: ' +
      'this object is destructured at the top of compiler/backend/wasm.js and imported by tests/_shim.js.',
  );
});

test('every function declares exactly the parameters it is pinned to', () => {
  const mismatches = [];
  for (const [name, fn] of functions) {
    const pin = PINNED[name];
    const { params } = writtenParams(fn);
    const firstOptional = params.findIndex((p) => p.includes('=') || p.startsWith('...'));
    const expectedLength = firstOptional === -1 ? params.length : firstOptional;
    if (JSON.stringify(params) !== JSON.stringify(pin.params)) {
      mismatches.push(
        `${name}: written (${params.join(', ') || 'no parameters'}) vs pinned (${pin.params.join(', ') || 'no parameters'})`,
      );
      continue;
    }
    if (fn.length !== pin.length) {
      mismatches.push(`${name}: fn.length is ${fn.length}, pinned ${pin.length}`);
      continue;
    }
    if (expectedLength !== pin.length) {
      mismatches.push(
        `${name}: the pinned list has ${expectedLength} parameter(s) before the first default, but the pinned count is ${pin.length}`,
      );
    }
  }
  assert.deepEqual(
    mismatches,
    [],
    `a parameter list on llvmInternals moved:\n  ${mismatches.join('\n  ')}\n` +
      'If the new parameter is intended, pin it here AND change every caller in the same commit ' +
      '(the tree, tests/, and the destructuring in compiler/backend/wasm.js). If it is not, revert it: ' +
      'a parameter added and never read is a no-op at best and a contract break at worst.',
  );
});

test('every declared parameter is read in its own body', () => {
  const unread = [];
  for (const [name, fn] of functions) {
    const { params, body } = writtenParams(fn);
    for (const raw of params) {
      const bare = raw.replace(/^\.\.\./, '').split('=')[0].trim();
      if (!bare || bare.startsWith('{') || bare.startsWith('[')) continue;
      const word = new RegExp(`\\b${bare.replace(/\$/g, '\\$')}\\b`);
      if (!word.test(body)) unread.push(`${name}(${params.join(', ')}): '${bare}' is declared and never read`);
    }
  }
  assert.deepEqual(
    unread,
    [],
    `a parameter is declared and never used - the body cannot be doing what the signature promises:\n  ${unread.join('\n  ')}\n` +
      'Either read it, or take it out and fix the callers. Do not leave it in place: it silently reads as ' +
      'the parameter after it, which is how #513 turned a target into a unit.',
  );
});
