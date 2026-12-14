// A reference pushed into a container outlives the call that pushes it, so it may not point at a
// value that call owns. The hole this pins: `fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }`
// compiled, ran, printed len 1, and then read a freed block. Measured on llvm, host x86_64, the
// same program printed 41 through the interpreter and 140611283842624 through the compiled binary,
// because the by-value parameter is released when the callee returns and the reference outlives it.
//
// THE NEGATIVE CASES ARE A DIRECTORY, NOT FIXTURES INSIDE THIS FILE. tests/ref_store_cases/ holds one
// program per legal shape the rule must NOT refuse, each stating in its own header which shape it
// protects and what it prints. A false refusal stops someone's build, which is worse than the hole it
// closes, so every widening of this rule adds the legal programs it might newly refuse to that
// directory BEFORE the widening lands. If a future widening refuses something in there, this test
// goes red before anyone looks at the hole.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkSource } from '../compiler/semantic/checker.js';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const HOLE = `struct P { n: int32 }
fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep(p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

const LEGAL = `struct P { n: int32 }
fn keep_ok(p: &P, out: &mut Vec<&P>) { out.push(p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep_ok(&p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

test('a reference to a by-value parameter cannot be stored in a container', () => {
  const r = checkSource(HOLE);
  const d = r.diagnostics.filter((x) => x.code === 'E0703');
  assert.equal(d.length, 1, `expected one E0703, got ${JSON.stringify(r.diagnostics)}`);
  assert.match(d[0].message, /cannot store a reference to 'p' in a container/);
  assert.equal(d[0].line, 2, `located at the push: ${JSON.stringify(d[0])}`);
});

test('a reference to a reference parameter stays legal and runs on every backend', () => {
  const ok = checkSource(LEGAL);
  assert.equal(ok.diagnostics.filter((x) => x.code === 'E0703').length, 0,
    `the legal shape must not be refused: ${JSON.stringify(ok.diagnostics)}`);
  const file = join(dir, 'legal.ruu');
  writeFileSync(file, LEGAL);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  assert.equal(i.out, '1\n41\n');
  for (const backend of ['js', 'llvm']) {
    const b = built(file, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${b.err}`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${b.err}`);
    assert.equal(b.out, '1\n41\n', `${backend} prints the interpreter's answer`);
  }
});

// Every program in the cases directory must compile and print exactly the lines its header declares
// in `// expect:` comments. A missing directory is a failure rather than a skip: an empty negative
// set would make every widening look safe.
const CASES = join(import.meta.dirname, 'ref_store_cases');
const caseFiles = readdirSync(CASES).filter((f) => f.endsWith('.ruu')).sort();
assert.ok(caseFiles.length > 0, `no legal-shape cases in ${CASES}: an empty set proves nothing`);

for (const name of caseFiles) {
  test(`legal shape survives: ${name}`, () => {
    const file = join(CASES, name);
    const src = readFileSync(file, 'utf8');
    const expected = [...src.matchAll(/^\/\/ expect: (.*)$/gm)].map((m) => m[1]);
    assert.ok(expected.length > 0, `${name} declares no expected output`);
    const r = checkSource(src);
    assert.equal(r.diagnostics.filter((x) => x.code === 'E0703').length, 0,
      `${name} is legal and must not be refused: ${JSON.stringify(r.diagnostics)}`);
    const i = interp(file);
    assert.equal(i.status, 0, `${name} on the interpreter: ${i.err}`);
    assert.equal(i.out, expected.map((l) => l + '\n').join(''), `${name} prints what its header says`);
  });
}

// THE DEPTH CASES, and they are the reason the fact is computed to a fixed point rather than read in
// one frame. Both were ACCEPTED before the fixed point and both printed a freed block read back as a
// number on llvm, where the interpreter printed 41: depth 2 printed 140401539282496 and depth 3
// printed 140222891283984, exit 0 both, check exit 0 both. A crash-shaped test would have passed on
// either of them, which is why these assert the refusal and not a crash.
const DEPTH2 = `struct P { n: int32 }
fn store(v: &mut Vec<&P>, r: &P) { v.push(r); }
fn keep(p: P, out: &mut Vec<&P>) { store(out, &p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep(p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

const DEPTH3 = `struct P { n: int32 }
fn sink(v: &mut Vec<&P>, r: &P) { v.push(r); }
fn store(v: &mut Vec<&P>, r: &P) { sink(v, r); }
fn keep(p: P, out: &mut Vec<&P>) { store(out, &p); }
fn main() {
  var v: Vec<&P> = Vec::new();
  let p = P { n: 41 };
  keep(p, &mut v);
  print(to_string(v.len()));
  let r = v[0];
  print(to_string(r.n));
}
`;

for (const [label, src, line] of [
  ['two frames', DEPTH2, 3],
  ['three frames', DEPTH3, 4],
]) {
  test(`a borrow handed through ${label} to a callee that stores it is refused at the hand-off`, () => {
    const r = checkSource(src);
    const d = r.diagnostics.filter((x) => x.code === 'E0703');
    assert.equal(d.length, 1, `expected one E0703, got ${JSON.stringify(r.diagnostics)}`);
    assert.match(d[0].message, /cannot hand a reference to 'p' to 'store'/);
    // Located at the hand-off in the frame that owns the value, not at the push two frames down.
    assert.equal(d[0].line, line, `located at the hand-off: ${JSON.stringify(d[0])}`);
  });
}
