// Step 1 of the receiver design: the escape summary is recorded and counted, and nothing consumes it.
//
// The proof that a borrowed argument cannot leave a callee is a body walk (nonRetainingBorrowParam),
// and it is asked today only for a free function named by a path. A method call and a call through a
// closure stored in a field are never asked at all, so both are assumed retaining and the value
// leaks. Step 1 puts the storage in place - per callee, per slot - and a counter that says WHY a
// site fell back to deny, so a summary that denies everywhere cannot look identical to one that
// works. borrowClearedAt still returns exactly what it returned before this landed; the suites that
// pin emission are the evidence for that, not this file.
//
// What this file pins, and why each one can fail:
//   * a call through a closure held in a field is counted as fieldCallable, because there is no name
//     to key a summary to at all - `(m.hash)(k)` is the shipped shape this comes from
//   * a bare name that two modules both define is counted as ambiguous, because a summary keyed on
//     the guessed module would be a proof about a body that may not be the one emitted
//   * a plain path callee with one body counts nothing: the counter has to be able to stay still,
//     or "it moved" would mean nothing
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

const { escapeSummary, summaryDenyLine, bareNameCount } = llvmInternals;

// The smallest generator the summary needs: the function table, and the caches the walk fills.
function gen(entries = []) {
  return { fnByName: new Map(entries), fnTypes: new Map(), _ctx: [] };
}
const path = (...segments) => ({ type: 'Call', callee: { type: 'Path', segments }, args: [] });
const fieldCall = () => ({ type: 'Call', callee: { type: 'Field', object: { type: 'Path', segments: ['m'] }, name: 'hash' }, args: [] });

test('a call through a closure in a field is counted, and it is a deny', () => {
  const g = gen();
  const s = escapeSummary(g, fieldCall(), 0);
  assert.equal(s.ok, false);
  assert.equal(s.reason, 'fieldCallable');
  assert.match(summaryDenyLine(g), /fieldCallable=1/);
  assert.match(summaryDenyLine(g), /ambiguous=0/);
});

test('a bare name two modules both define is counted as ambiguous', () => {
  const g = gen([['a::helper', { name: 'helper', body: null }], ['b::helper', { name: 'helper', body: null }]]);
  assert.equal(bareNameCount(g, 'helper'), 2);
  escapeSummary(g, path('helper'), 0);
  assert.match(summaryDenyLine(g), /ambiguous=1/);
  // One body, one name: nothing ambiguous about it.
  const h = gen([['a::solo', { name: 'solo', body: null }]]);
  escapeSummary(h, path('solo'), 0);
  assert.match(summaryDenyLine(h), /ambiguous=0/);
});

test('a path callee that resolves to one body moves no deny counter', () => {
  // A bare name only resolves through the module context (qkey), so the qualified call is the one
  // that reaches a body at all; the bare form is the ambiguous case above, not this one.
  const g = gen([['a::solo', { name: 'solo', body: null, params: [] }]]);
  const s = escapeSummary(g, path('a', 'solo'), 0);
  assert.equal(s.reason, 'walk');
  assert.equal(summaryDenyLine(g), 'summary-deny noBody=0 ambiguous=0 fieldCallable=0');
});

test('a builtin with no body is counted as noBody, and the table still decides', () => {
  const g = gen();
  const s = escapeSummary(g, path('print'), 0);
  assert.equal(s.reason, 'noBody');
  assert.match(summaryDenyLine(g), /noBody=1/);
});
