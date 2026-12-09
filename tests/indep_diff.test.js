// Independent testing: the same generated program on the interpreter, js, llvm and wasm.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The toolchain gate follows tests/_fourway.js: a missing zig fails the lane instead of skipping
// it, so a checkout without zig cannot report this file green with the native backends never run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { genProgram } from '../tools/indep/gen.mjs';
import { runSeed, runInterp, build, vsRef, compareFile, ROOT } from '../tools/indep/run.mjs';
import { knownByText, knownFor, staleKnown } from '../tools/indep/known.mjs';

const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error('RUU_ZIG is not set, so the llvm and wasm lanes cannot run; set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine that cannot have zig');
})();

const dir = mkdtempSync(join(tmpdir(), 'ruu-indep-d-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const opts = { root: dir, backends: HAVE_ZIG ? ['js', 'llvm', 'wasm'] : ['js'], timeout: 60000, slow: 120000 };

test('generated programs agree on the interpreter, js, llvm and wasm, and with the model', () => {
  const bad = [];
  for (const seed of [1, 4, 5, 11]) {
    const res = runSeed(seed, opts);
    for (const f of res.findings) bad.push(`seed ${seed} [${f.target ?? '-'}] ${f.cls}: ${f.detail}`);
  }
  assert.deepEqual(bad, []);
});

// docs/REFERENCE.md section 7 used to say "llvm and wasm refuse a &dyn parameter, with
// `parameter 'animal' has a type this backend cannot represent`". That was not true on v1.0.0:
// both backends build the program and print the same lines as the interpreter. The reference
// paragraph now says what was measured; this test keeps it measured.
test('a &dyn parameter compiles and runs on llvm and wasm, and matches the interpreter', () => {
  const src = [
    'trait Named { fn name(&self) -> string; }',
    'struct C { label: string }',
    'struct D { label: string }',
    'impl Named for C { fn name(&self) -> string { return "c " + self.label; } }',
    'impl Named for D { fn name(&self) -> string { return "d " + self.label; } }',
    'fn describe(n: &dyn Named) -> string { return n.name(); }',
    'fn main() { print(describe(&C { label: "x" })); print(describe(&D { label: "y" })); }',
    '',
  ].join('\n');
  const f = join(dir, 'dyn.ruu');
  writeFileSync(f, src);
  const ref = runInterp(f, dir, 60000);
  assert.equal(ref.status, 0, `the interpreter runs it: ${ref.stderr}`);
  assert.equal(ref.stdout.toString('utf8'), 'c x\nd y\n');
  if (!HAVE_ZIG) return;
  for (const backend of ['llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} refused a program it compiles on this tree: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(vsRef(ref, b.run), null, `${backend} disagrees with the interpreter on a trait object`);
  }
});

// The program has to run cleanly for the doctored comparison to mean anything, and which seed does
// that is not stable: the generator's weights change, and seed 3 now includes the deliberate int64
// overflow trap, which exits 1 by design. This test used to pin seed 3 and started failing on a
// tree where nothing it tests had changed. It finds the first seed that runs cleanly instead, and
// fails loudly if none does, so a generator change cannot quietly leave the comparison unproved.
test('the comparator refuses a doctored backend output on a real program', () => {
  let ref = null;
  let seed = null;
  for (let s = 1; s <= 20 && ref === null; s++) {
    const f = join(dir, `doctored-${s}.ruu`);
    writeFileSync(f, genProgram(s).source);
    const r = runInterp(f, dir, 60000);
    if (r.status === 0) { ref = r; seed = s; }
  }
  assert.notEqual(seed, null, 'no seed in 1..20 produced a program that runs cleanly, so the doctored comparison has no subject');
  assert.equal(ref.status, 0, `seed ${seed} runs cleanly, which is why it was chosen`);
  const honest = { ...ref, stdout: Buffer.from(ref.stdout) };
  assert.equal(vsRef(ref, honest), null);
  const tampered = { ...ref, stdout: Buffer.concat([Buffer.from('0\n'), ref.stdout]) };
  assert.match(vsRef(ref, tampered), /stdout line 1/);
});

// A trait object made from a primitive impl - `impl Show for int32`, passed as `&dyn Show` - is
// a different story, and the backends disagree about it. The interpreter runs it. llvm and wasm
// refuse it at build with E-BACKEND at the Borrow site, which is the honest shape. js accepts the
// program and then fails at run time with `runtime error [internal] no implementation of 'show'
// for 'this value'`, which is filed as a defect: a build gate that says yes to a program the
// backend cannot run, reported as an internal error rather than a language diagnostic.
//
// The three refusal/behaviour pins below are true today. The js pin is deliberately a property
// rather than the current behaviour: js must either refuse at build or produce the interpreter's
// output byte for byte, and it must never print anything different. That stays green when js
// learns to refuse, and it goes red if the backend is "fixed" by dispatching to the wrong
// implementation - the failure mode a behaviour pin would have missed.
const PRIMITIVE_DYN = [
  'trait Show { fn show(&self) -> string; }',
  'impl Show for int32 { fn show(&self) -> string { return "i32:" + to_string(*self); } }',
  'struct S { n: int32 }',
  'impl Show for S { fn show(&self) -> string { return "S"; } }',
  'fn describe(x: &dyn Show) -> string { return x.show(); }',
  'fn main() { let a: int32 = 7; let s = S { n: 1 }; print(describe(&a)); print(describe(&s)); }',
  '',
].join('\n');

function primitiveDynProgram() {
  const f = join(dir, 'primitive-dyn.ruu');
  writeFileSync(f, PRIMITIVE_DYN);
  const ref = runInterp(f, dir, 60000);
  assert.equal(ref.status, 0, `the interpreter runs a primitive trait object: ${ref.stderr}`);
  assert.equal(ref.stdout.toString('utf8'), 'i32:7\nS\n');
  return { f, ref };
}

test('the interpreter runs a trait object made from a primitive impl', () => {
  primitiveDynProgram();
});

for (const backend of ['llvm', 'wasm']) {
  test(`${backend} refuses a primitive trait object at build with E-BACKEND`, () => {
    if (!HAVE_ZIG) return;
    const { f } = primitiveDynProgram();
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, false, `${backend} accepted a primitive trait object; if that is now supported, replace this pin with an output comparison`);
    const err = b.build.stderr;
    assert.match(err, /E-BACKEND/, `${backend} refused without an E-BACKEND diagnostic: ${err.split('\n')[0]}`);
    assert.match(err, new RegExp(`a trait object from this value is not in the ${backend} backend yet`), `${backend} refused for a different reason: ${err.split('\n')[0]}`);
  });
}

test('js never prints a different answer for a primitive trait object', () => {
  const { f, ref } = primitiveDynProgram();
  const b = build(f, 'js', dir, 60000);
  if (!b.ok) {
    // Refused at build: the shape llvm and wasm already have.
    assert.match(b.build.stderr, /E-BACKEND/);
    return;
  }
  const out = b.run.stdout.toString('utf8');
  if (b.run.status !== 0) {
    // Today's state: js accepts the program and stops at run time. Loud, and nothing wrong printed.
    assert.equal(out, '', `js failed at run time but printed output first: ${JSON.stringify(out)}`);
    assert.notEqual(b.run.stderr.toString('utf8').trim(), '', 'js failed at run time without a message');
    return;
  }
  assert.equal(vsRef(ref, b.run), null, 'js produced output that differs from the interpreter for a primitive trait object');
});

// The shapes a primitive-backed trait object can be built in, measured on this tree rather than
// assumed. The first two are the shapes a fixture already covered; the rest were measured
// because nobody had: a trait object built inside a match arm, inside an if branch, from a Vec
// element, and from an optional's payload. All six behave identically on every backend, and the
// construction site is not where the disagreement starts: llvm and wasm refuse at build at the
// construction site with E-BACKEND, while js accepts the program and stops at run time inside
// dynCall with an empty stdout, because tagOf gives a primitive no tag. So the property below is
// the same for every shape, and llvm/wasm refusal stays pinned once on the representative shape
// above rather than once per shape, since it is shape-independent too.
const DYN_SHAPES = {
  "let annotation": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'fn out(v: &Show) -> string { return v.show(); }\n',
    'fn main() -> Result<()> {\n',
    '  let n: int32 = 7;\n',
    '  let picked: &Show = &n;\n',
    '  print(out(picked));\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
  "struct field": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'struct Box2 { w: &Show }\n',
    'fn main() -> Result<()> {\n',
    '  let n: int32 = 7;\n',
    '  let b: Box2 = Box2 { w: &n };\n',
    '  print(b.w.show());\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
  "match arm": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'fn out(v: &Show) -> string { return v.show(); }\n',
    'fn main() -> Result<()> {\n',
    '  let n: int32 = 7;\n',
    '  let m: int32 = 9;\n',
    '  let k: int32 = 0;\n',
    '  let picked: &Show = match k { 0 => &n, _ => &m };\n',
    '  print(out(picked));\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
  "if branch": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'fn out(v: &Show) -> string { return v.show(); }\n',
    'fn main() -> Result<()> {\n',
    '  let n: int32 = 7;\n',
    '  let m: int32 = 9;\n',
    '  let k: int32 = 0;\n',
    '  let picked: &Show = if k == 0 { &n } else { &m };\n',
    '  print(out(picked));\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
  "vec element": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'fn out(v: &Show) -> string { return v.show(); }\n',
    'fn main() -> Result<()> {\n',
    '  var v: Vec<int32> = Vec::new();\n',
    '  v.push(7);\n',
    '  let picked: &Show = &v[0];\n',
    '  print(out(picked));\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
  "optional payload": [
    'trait Show { fn show(&self) -> string; }\n',
    'impl Show for int32 { fn show(&self) -> string { return \"int \" + to_string(*self); } }\n',
    'fn out(v: &Show) -> string { return v.show(); }\n',
    'fn main() -> Result<()> {\n',
    '  let o: ?int32 = 7;\n',
    '  let picked: &Show = &(o ?? 0);\n',
    '  print(out(picked));\n',
    '  return core::ok(());\n',
    '}\n',
  ].join(''),
};

for (const [shape, source] of Object.entries(DYN_SHAPES)) {
  test(`js refuses or matches the interpreter for a primitive trait object built in a ${shape}`, () => {
    const f = join(dir, `primdyn-${shape.replace(/\s+/g, '-')}.ruu`);
    writeFileSync(f, source);
    const ref = runInterp(f, dir, 60000);
    assert.equal(ref.status, 0, `the interpreter runs a primitive trait object built in a ${shape}: ${ref.stderr}`);
    assert.equal(ref.stdout.toString('utf8'), 'int 7\n', `the interpreter prints the primitive's own value for a ${shape}`);
    const b = build(f, 'js', dir, 60000);
    if (!b.ok) {
      assert.match(b.build.stderr, /E-BACKEND/, `js refused a ${shape} for a reason other than the trait-object gap`);
      return;
    }
    const out = b.run.stdout.toString('utf8');
    if (b.run.status !== 0) {
      assert.equal(out, '', `js failed at run time for a ${shape} but printed output first: ${JSON.stringify(out)}`);
      assert.notEqual(b.run.stderr.toString('utf8').trim(), '', `js failed at run time for a ${shape} without a message`);
      return;
    }
    assert.equal(vsRef(ref, b.run), null, `js produced output that differs from the interpreter for a ${shape}`);
  });
}

// On this tree the pin above cannot go red for a shape js refuses at build or traps on, so its
// comparison is proved separately: for every shape, the interpreter's own output with one byte
// changed is refused by the same vsRef call the pin uses when js does produce output.
test('the primitive-dyn pin refuses a js run whose output differs from the interpreter', () => {
  for (const [shape, source] of Object.entries(DYN_SHAPES)) {
    const f = join(dir, `primdyn-ref-${shape.replace(/\s+/g, '-')}.ruu`);
    writeFileSync(f, source);
    const ref = runInterp(f, dir, 60000);
    assert.equal(ref.status, 0, `the interpreter runs a ${shape}`);
    const doctored = { status: 0, stdout: Buffer.from(ref.stdout.toString('utf8').replace('7', '8')), stderr: Buffer.from('') };
    assert.match(vsRef(ref, doctored) ?? '', /stdout line 1/, `the pin would accept a doctored answer for a ${shape}`);
  }
});

// The generator had no trait objects at all, so no generated program could reach the family and every
// shape in it had to be found by a person thinking of it. These pin the class: every trait-object
// unit has to generate a program the interpreter runs with the model's answer, the family has to
// cover all three impl targets and every dispatch form, and the registry that excuses this tree's
// two tracked divergences has to fire for them and go stale when they stop reproducing.
const TRAIT_UNITS = ['dynval', 'dynfield', 'dynret', 'dynvec', 'dynopt', 'dynbranch', 'traitenum', 'traitprim', 'dynvecelem'];

test('every trait-object unit generates a program the interpreter runs with the model answer', () => {
  for (const name of TRAIT_UNITS) {
    const p = genProgram(900, { only: name });
    assert.deepEqual(p.drops, [], `${name} dropped while generating, so it was never tested`);
    assert.match(p.source, /trait Show\d+ \{/, `${name} emits no trait`);
    const f = join(dir, `${name}.ruu`);
    writeFileSync(f, p.source);
    const ref = runInterp(f, dir, 60000);
    assert.equal(ref.status, 0, `${name}: the interpreter refuses a program the generator calls legal: ${ref.stderr}`);
    assert.deepEqual(ref.stdout.toString('utf8').split('\n').slice(0, -1), p.expected.lines, `${name} prints something other than the model's answer`);
  }
});

test('the trait family covers all three impl targets and every dispatch form', () => {
  const src = (n) => genProgram(900, { only: n }).source;
  assert.match(src('dynval'), /struct Sq0 \{/);
  assert.match(src('traitenum'), /enum Sh0 \{/);
  assert.match(src('traitprim'), /impl Show0 for int32/);
  assert.match(src('dynfield'), /struct Hold0 \{ w: &Show0 \}/, 'no trait object held in a struct field');
  assert.match(src('dynret'), /-> &Show0 \{ return v; \}/, 'no trait object returned from a function');
  assert.match(src('dynvec'), /Vec<&Show0>/, 'no trait object stored in a Vec');
  assert.match(src('dynopt'), /\?&Show0/, 'no optional trait object');
  assert.match(src('dynvecelem'), /Vec<int32>/, 'no trait object made from a Vec element');
  assert.match(src('dynbranch'), /match k0/, 'no trait object built in a match arm');
});

test('--program mode calls a struct-backed trait object clean and a primitive-backed one KNOWN', () => {
  const o = { root: dir, backends: ['js'], timeout: 60000, slow: 120000 };
  const structProg = join(dir, 'prog-struct.ruu');
  writeFileSync(structProg, genProgram(900, { only: 'dynval' }).source);
  assert.deepEqual(compareFile(structProg, o, null, []).findings, [], 'js disagrees with the interpreter about a struct-backed trait object');
  const primProg = join(dir, 'prog-prim.ruu');
  writeFileSync(primProg, genProgram(900, { only: 'traitprim' }).source);
  const findings = compareFile(primProg, o, null, []).findings;
  assert.notDeepEqual(findings, [], 'the primitive trait object no longer diverges on js: delete its entry from tools/indep/known.mjs and update this test');
  for (const f of findings) {
    const k = knownByText(f);
    assert.notEqual(k, null, `a finding the registry does not know: ${f.cls} ${f.target} ${f.detail}`);
    assert.equal(k.id, 'js-primitive-trait-object', `the wrong entry excused ${f.cls}: ${f.detail}`);
  }
});

test('the known-divergence registry goes stale when its unit runs and the divergence does not', () => {
  assert.deepEqual(staleKnown(['traitprim'], new Set(['js-primitive-trait-object']), ['js']), [], 'an entry that fired was called stale');
  assert.deepEqual(staleKnown(['traitprim'], new Set(), ['js']).map((k) => k.id), ['js-primitive-trait-object'], 'a fixed defect left its excuse in place');
  assert.deepEqual(staleKnown(['arith'], new Set(), ['js']).map((k) => k.id), [], 'an entry went stale for a unit the run never drew');
  assert.deepEqual(staleKnown(['traitenum'], new Set(), ['js']).map((k) => k.id), [], 'an llvm entry went stale in a run that never built llvm');
  assert.equal(knownFor({ cls: 'diff', target: 'js', detail: "trap: 3:43 [internal] no implementation of 'show' for 'this value'" }, ['arith']), null, 'an excuse fired for a program that did not draw its unit');
  assert.equal(knownFor({ cls: 'diff', target: 'js', detail: "trap: 3:43 [internal] no implementation of 'show' for 'this value'" }, ['traitprim']).id, 'js-primitive-trait-object');
});
