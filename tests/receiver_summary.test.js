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
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('a bare name two modules both define is counted as ambiguous, and DENIED', () => {
  const g = gen([['a::helper', { name: 'helper', body: null }], ['b::helper', { name: 'helper', body: null }]]);
  assert.equal(bareNameCount(g, 'helper'), 2);
  const s = escapeSummary(g, path('helper'), 0);
  assert.match(summaryDenyLine(g), /ambiguous=1/);
  // THE COUNT IS NOT THE DENY. If bareOwners started returning the first owner instead of refusing,
  // the counter line would still read ambiguous=1 while the summary had answered about a body that
  // may not be the one emitted - so the refusal itself is asserted here, the way the fieldCallable
  // case above asserts it.
  assert.equal(s.ok, false, 'a bare name two modules define must not be answered');
  assert.equal(s.reason, 'ambiguous');
  // One body, one name: nothing ambiguous about it.
  const h = gen([['a::solo', { name: 'solo', body: null }]]);
  const s2 = escapeSummary(h, path('solo'), 0);
  assert.match(summaryDenyLine(h), /ambiguous=0/);
  assert.notEqual(s2.reason, 'ambiguous');
});

test('a path callee that resolves to one body and keeps the pointer counts retains, not noBody', () => {
  // Step 2 added this reason for exactly this case: there IS a body, the walk read it and said no.
  // Sharing a counter with noBody would make the number stop saying which wall a site hit.
  const g = gen([['a::solo', { name: 'solo', body: null, params: [] }]]);
  const s = escapeSummary(g, path('a', 'solo'), 0);
  assert.equal(s.ok, false);
  assert.equal(s.reason, 'retains');
  assert.match(summaryDenyLine(g), /retains=1/);
  assert.match(summaryDenyLine(g), /noBody=0 ambiguous=0 fieldCallable=0/);
});

test('a forwarded parameter the walk clears moves no counter at all', (t) => {
  // The other half: a counter that always moves says nothing. A real build of a struct borrow
  // forwarded to a callee that only reads a scalar field, so the emitter asks the summary and the
  // answer is yes.
  //
  // THIS CASE BUILDS, SO IT NEEDS ZIG, AND WITHOUT ZIG IT IS A PRECONDITION RATHER THAN A RED. It
  // used to assert the build's exit status and fail with "expected 0, actual 1" and nothing about
  // why - a lane with no toolchain read a missing compiler as a broken walk, which is the mirror of
  // a gate passing over an absence. A build that fails BECAUSE zig is absent now skips with the
  // precondition named; a build that fails for any other reason still fails, with its output; and a
  // build that succeeds still has to read the zero line.
  const d = mkdtempSync(join(tmpdir(), 'ruu-summary-int-'));
  try {
    const file = join(d, 'fwd.ruu');
    writeFileSync(file, 'struct S { a: int64 }\nfn reads(h: &S) -> int64 { return h.a; }\nfn forwards(h: &S) -> int64 { return reads(h); }\nfn main() {\n  let x = S { a: 7 };\n  print(to_string(forwards(&x)));\n}\n');
    const r = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', file, '--backend=llvm', '--out=' + join(d, 'out')], {
      encoding: 'utf8', env: { ...process.env, RUU_DBG_SUMMARY: '1' }, timeout: 180000,
    });
    const out = (r.stdout || '') + (r.stderr || '');
    if (r.status !== 0 && /zig cc not found/.test(out)) {
      t.skip('precondition: no zig toolchain, so the build never ran and this case says nothing about the walk (set RUU_ZIG or put zig on PATH)');
      return;
    }
    assert.equal(r.status, 0, out);
    assert.match(r.stderr, /summary-deny noBody=0 ambiguous=0 fieldCallable=0 retains=0/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('a builtin with no body is counted as noBody, and the table still decides', () => {
  const g = gen();
  const s = escapeSummary(g, path('print'), 0);
  assert.equal(s.reason, 'noBody');
  assert.match(summaryDenyLine(g), /noBody=1/);
});
