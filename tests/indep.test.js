// Independent testing: the model, the generator, and the negative gate.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// These tests pin the harness itself. A harness nobody has seen refuse is not evidence, so the
// negative gate is fed a case that must be reported as failing, and the comparator is fed a
// doctored run that must be reported as a divergence.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as M from '../tools/indep/model.mjs';
import { genProgram, assemble, UNIT_NAMES } from '../tools/indep/gen.mjs';
import { CASES, runCases } from '../tools/indep/neg.mjs';
import { vsModel, vsRef, vsRefusal, runInterp, check, parseTrap } from '../tools/indep/run.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ruu-indep-t-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('model: the decimal examples in the reference are reproduced exactly', () => {
  const price = { v: 1999n, s: 2 };
  const qty = { v: 3n, s: 0 };
  assert.equal(M.decToString(M.decMul(price, qty)), '59.97');
  assert.equal(M.decToString(M.decAdd(M.decMul(price, qty), { v: 1n, s: 2 })), '59.98');
  assert.equal(M.decToString(M.decAdd({ v: 1250n, s: 2 }, { v: 250n, s: 2 })), '15.00');
  const ten = { v: 1000n, s: 2 };
  const three = { v: 3n, s: 0 };
  const table = { half_even: '3.33', half_up: '3.33', floor: '3.33', ceil: '3.34', down: '3.33', up: '3.34', half_down: '3.33' };
  for (const [mode, want] of Object.entries(table)) {
    assert.equal(M.decToString(M.divRound(ten, three, 2, mode)), want, `div_round mode ${mode}`);
  }
});

test('model: integer division truncates toward zero and the remainder keeps the dividend sign', () => {
  assert.equal(M.div(-7n, 2n), -3n);
  assert.equal(M.rem(-7n, 2n), -1n);
  assert.equal(M.div(7n, 2n), 3n);
  assert.equal(M.rem(-7n, 3n), -1n);
  assert.throws(() => M.div(1n, 0n), /division by zero/);
  // Each operator names its own trap message (docs/REFERENCE.md section 2, "Division and
  // remainder by zero"): the model's remainder message is pinned here because the generated trap
  // programs compare against the generator's declaration, not against what the model throws, so
  // nothing else would notice the model copying the division message onto `%`.
  const trapOf = (fn) => { try { fn(); } catch (e) { return { code: e.trap, message: e.message }; } return null; };
  assert.deepEqual(trapOf(() => M.div(1n, 0n)), { code: 'divzero', message: 'division by zero' });
  assert.deepEqual(trapOf(() => M.rem(1n, 0n)), { code: 'divzero', message: 'remainder by zero' });
});

test('generator: a seed fixes the program, and different seeds differ', () => {
  for (const seed of [1, 7, 42, 1234]) {
    assert.equal(genProgram(seed).source, genProgram(seed).source, `seed ${seed} is reproducible`);
  }
  const sources = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => genProgram(s).source));
  assert.ok(sources.size > 5, 'different seeds produce different programs');
});

test('generator: every unit type produces a program the front end accepts', () => {
  const rejected = [];
  for (const name of UNIT_NAMES) {
    const p = genProgram(900, { only: name });
    const f = join(dir, `unit-${name}.ruu`);
    writeFileSync(f, p.source);
    const r = check(f, 30000);
    if (r.status !== 0) rejected.push(`${name}: ${r.stderr.split('\n')[0]}`);
  }
  assert.deepEqual(rejected, [], 'a unit the front end rejects is a generator bug, and it is reported, not skipped');
});

test('generator: a generated program the front end accepts prints exactly what the model says', () => {
  const mismatches = [];
  for (const seed of [1, 2, 3, 4, 5, 11, 12, 13, 21, 22]) {
    const p = genProgram(seed);
    const f = join(dir, `seed-${seed}.ruu`);
    writeFileSync(f, p.source);
    const r = runInterp(f, dir, 30000);
    const d = vsModel(r, p.expected);
    if (d) mismatches.push(`seed ${seed}: ${d.cls} ${d.detail}`);
  }
  assert.deepEqual(mismatches, []);
});

test('negative gate: every case refuses with its documented code and every source is accepted', () => {
  const res = runCases(CASES, { timeout: 30000 });
  const bad = res.filter((r) => !r.ok);
  assert.deepEqual(bad.map((r) => `${r.name}: ${r.problems.join('; ')}`), []);
  assert.ok(res.length >= 30, 'the gate has real coverage');
});

test('negative gate: a case whose "bad" program is valid is reported as a failure, not a pass', () => {
  const control = [{
    name: 'control-accepts-a-valid-program',
    code: 'E9999',
    good: 'fn main() { print("a"); }',
    bad: 'fn main() { print("b"); }',
  }];
  const res = runCases(control, { timeout: 30000 });
  assert.equal(res.length, 1);
  assert.equal(res[0].ok, false, 'the gate must refuse a case that is not actually invalid');
  assert.match(res[0].problems.join(' '), /ACCEPTED/);
});

test('negative gate: a case whose "good" program is invalid is reported as a failure', () => {
  const control = [{
    name: 'control-rejects-an-invalid-good',
    code: 'E0201',
    good: 'fn main() { let a: int32 = 1; let b: int64 = 2; print(to_string(a + b)); }',
    bad: 'fn main() { let a: int32 = 1; let b: int64 = 2; print(to_string(a + b)); }',
  }];
  const res = runCases(control, { timeout: 30000 });
  assert.equal(res[0].ok, false);
  assert.match(res[0].problems.join(' '), /good program is rejected/);
});

test('comparator: a doctored run is reported as a divergence, and an honest one is not', () => {
  const expected = { lines: ['1', '2'], exit: 0, trap: null, termination: { kind: 'clean' } };
  const honest = { stdout: Buffer.from('1\n2\n'), status: 0, trap: null };
  assert.equal(vsModel(honest, expected), null);
  // An expectation with no declared termination is red, not clean: the omission is the finding.
  assert.equal(vsModel(honest, { lines: ['1', '2'], exit: 0, trap: null }).cls, 'undeclared-termination');
  assert.equal(vsModel({ ...honest, stdout: Buffer.from('1\n3\n') }, expected).cls, 'model-stdout');
  assert.equal(vsModel({ ...honest, stdout: Buffer.from('1\n') }, expected).cls, 'model-stdout');
  assert.match(vsModel({ ...honest, stdout: Buffer.from('1\n') }, expected).detail, /silent loss/);
  assert.equal(vsModel({ ...honest, status: 3 }, expected).cls, 'model-exit');
  const trapExpected = { lines: [], exit: 1, trap: { code: 'divzero', message: 'division by zero' }, termination: { kind: 'trap', code: 'divzero' } };
  assert.equal(vsModel({ stdout: Buffer.from(''), status: 1, trap: { line: 2, col: 3, message: '[divzero] division by zero' } }, trapExpected), null);
  assert.equal(vsModel({ stdout: Buffer.from(''), status: 1, trap: null }, trapExpected).cls, 'model-trap');
  const ref = { stdout: Buffer.from('a\nb\n'), status: 0, trap: null };
  assert.equal(vsRef(ref, { stdout: Buffer.from('a\nb\n'), status: 0, trap: null }), null);
  assert.match(vsRef(ref, { stdout: Buffer.from('a\nc\n'), status: 0, trap: null }), /stdout line 2/);
  assert.match(vsRef(ref, { stdout: Buffer.from('a\nb\n'), status: 0, trap: { line: 1, col: 1, message: 'x' } }), /trap/);
});

// The third kind of termination: a build refusal carrying its error code. Both directions, because
// a kind nobody has seen refuse is not a kind: a declared refusal that carries the code is clean, a
// declared refusal that carries another code is a finding, a backend declared to refuse that builds
// anyway is a finding, and a backend that refuses without being declared is a finding too.
test('comparator: a declared build refusal is checked against its error code, both directions', () => {
  const declared = { termination: { kind: 'refused', code: 'E-BACKEND', backends: ['llvm', 'wasm'] } };
  const refusal = { built: false, stderr: "prog.ruu:6:40: error[E-BACKEND]: llvm cannot compile Call at 6:40\n" };
  assert.equal(vsRefusal(declared, 'llvm', refusal), null);
  assert.equal(vsRefusal(declared, 'wasm', refusal), null);
  assert.equal(vsRefusal(declared, 'llvm', { built: false, stderr: 'error[E-BACKEND]: something else\n' }), null);
  assert.equal(vsRefusal(declared, 'llvm', { built: false, stderr: 'error[E0999]: a different refusal\n' }).cls, 'model-refusal');
  assert.equal(vsRefusal(declared, 'llvm', { built: true }).cls, 'model-refusal');
  assert.equal(vsRefusal(declared, 'js', { built: true }), null);
  assert.equal(vsRefusal(declared, 'js', { built: false, stderr: 'error[E-BACKEND]: refused\n' }).cls, 'model-refusal');
  assert.equal(vsRefusal({ termination: { kind: 'refused', backends: ['llvm'] } }, 'llvm', refusal).cls, 'undeclared-termination');
  // A fixture that declares nothing is not a refusal fixture: the REFUSED column records it and no
  // assertion looks at it. That is the gap the kind closes, pinned here so it cannot be forgotten.
  assert.equal(vsRefusal({ termination: { kind: 'clean' } }, 'llvm', refusal), null);
  assert.equal(vsRefusal(null, 'llvm', refusal), null);
});

test('comparator: a trap line or column that differs is a divergence, not a pass', () => {
  const a = parseTrap('prog.ruu:4:5: runtime error [bounds] index 9 out of bounds for length 2');
  assert.deepEqual(a, { line: 4, col: 5, message: '[bounds] index 9 out of bounds for length 2' });
  const ref = { stdout: Buffer.from(''), status: 1, trap: a };
  const got = { stdout: Buffer.from(''), status: 1, trap: { ...a, line: 5 } };
  assert.match(vsRef(ref, got), /trap/);
});

// The fast leg's coverage floor, as an assertion rather than a note in a document. The fast budget
// is seeds 5000..5100 with three units per program, and its floor is that every unit type is drawn
// at least once: a documented shortfall is the same as no floor at all once nobody reads the
// document. The strict floor (two draws for every type) belongs to the nightly run at roughly 290
// seeds, where it can be met, and that run asserts it with --min-per-unit 2.
//
// This asks the generator only, with no backend, because which units a budget draws is a property of
// the generator: a backend cannot change the draw, and running 96 programs through four backends
// here would make the assertion too slow to keep in the fast leg. Units chosen after a trap unit are
// not counted, because they never run.
//
// The window grew from 96 seeds to 101 on 2026-12-10, when the corpus gained its 53rd unit (iter):
// over 96 seeds the new draw left fnval out, and this assertion said so - which is the assertion
// working. Five more seeds restore the floor. The window is part of the budget's definition, so it
// moves with the corpus rather than the floor being quietly relaxed.
test('the fast budget draws every unit type at least once', () => {
  const seen = new Set();
  for (let seed = 5000; seed <= 5100; seed++) {
    const p = genProgram(seed, { units: 3 });
    assert.deepEqual(p.drops ?? [], [], `seed ${seed} dropped a unit while generating, so that construct was never tested`);
    for (const u of p.units) seen.add(String(u.name).split('#')[0]);
  }
  const missing = UNIT_NAMES.filter((n) => !seen.has(n));
  assert.deepEqual(missing, [], `the fast budget never drew ${missing.join(', ')}, so the run is not evidence about them`);
});

// A unit drawn twice used to emit its shared helper twice. Two copies of `fn opaque128` in one
// program is a duplicate declaration: the front end refuses the whole program with E0102, so the
// slot tested nothing - and the run still reported a clean corpus with `invalid 1` beside it.
// Seed 5010 is the program that first showed it (i128#1 and i128#2, both emitting `opaque128`).
//
// The per-unit test above cannot see this: it draws one unit at a time, so the collision is only
// reachable from a budget. Measured over seeds 5000..5999 on the unfixed tree: 205 of 1000
// programs carried an identical duplicate declaration, and no program carried two declarations
// that differed under the same name, so deduping the text is enough to close the class.
test('generator: a unit drawn twice declares its shared helper once, and the program is accepted', () => {
  const p = genProgram(5010, { units: 3 });
  assert.deepEqual(p.units.map((u) => String(u.name).split('#')[0]), ['leakstr', 'i128', 'i128']);
  const decls = p.source.split('\n').filter((l) => l.startsWith('fn opaque128('));
  assert.equal(decls.length, 1, `the shared helper is declared once, not ${decls.length} times`);
  const f = join(dir, 'dup-decl.ruu');
  writeFileSync(f, p.source);
  const c = check(f, 30000);
  assert.equal(c.status, 0, `the program is accepted: ${c.stderr.split('\n')[0]}`);
  const r = runInterp(f, dir, 30000);
  assert.equal(vsModel(r, p.expected), null, 'and it prints exactly what the model says');
});

test('generator: assemble emits an identical declaration once, and keeps every distinct one', () => {
  const shared = 'fn h() -> int64 { return 1; }';
  const src = assemble([
    { decls: ['import std::io;', shared], src: 'fn a() {}', call: '  a();' },
    { decls: ['import std::io;', shared], src: 'fn b() {}', call: '  b();' },
    { decls: ['fn h2() -> int64 { return 2; }'], src: 'fn c() {}', call: '  c();' },
  ]);
  assert.equal(src.split('fn h()').length - 1, 1, 'one copy of the shared declaration');
  assert.equal(src.split('fn h2()').length - 1, 1, 'a distinct declaration is kept');
  assert.equal(src.split('import std::io;').length - 1, 1, 'one copy of the import');
  assert.ok(src.indexOf('import std::io;') < src.indexOf('fn h()'), 'imports come first');
  // A unit's decls are line fragments. Two `}` lines inside one block are structure, and a dedupe
  // that works on lines deletes the second one: that is exactly what a first attempt did, and it
  // left 18 of 101 generated programs with a function that never closed.
  const block = assemble([{
    decls: ['fn f() -> int64 {', '  return 1;', '}', 'fn g() -> int64 {', '  return 2;', '}'],
    src: 'fn a() {}',
    call: '  a();',
  }]);
  assert.equal(block.split('\n').filter((l) => l === '}').length, 3, 'two block closers and main\'s');
  const bf = join(dir, 'block.ruu');
  writeFileSync(bf, block);
  assert.equal(check(bf, 30000).status, 0, 'and the block is still accepted');
});
