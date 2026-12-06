#!/usr/bin/env node
// Ownership fuzz that records a verdict instead of counting crashes.
//
// The question is not whether a strange program crashes the front end. It is whether the checker
// ACCEPTS a program whose rule it is supposed to enforce: every program here is one the ownership
// model says must be refused. For each one this tool asks two things and prints both:
//
//   verdict  what the checker did: refused (and with which code) or accepted
//   run      when accepted, what the program then did: exit code and the bytes it printed
//
// An accepted program that runs and prints is a hole: the language says that read is not allowed,
// and the interpreter keeps the memory, so the value it prints is one the rule says is dead.
// A refused program is the checker doing its job, and the code it used is recorded so a rule that
// changes shape is visible.
//
//   node tools/fuzz_ownership.mjs            survey, one line per program
//   node tools/fuzz_ownership.mjs --strict   exit 1 if any program was accepted
//   node tools/fuzz_ownership.mjs --json     the same as JSON
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkSource } from '../compiler/semantic/checker.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-fuzzown-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

// The element types a Vec can hold here, so one shape is exercised for a Copy element, for an
// element that owns a buffer, and for one that owns a buffer inside a struct.
const ELEMS = {
  copy: { decl: 'Vec<int32>', init: 'Vec::from([1, 2])', name: 'int32', one: '1' },
  owned: { decl: 'Vec<Vec<int32>>', init: 'Vec::new()', name: 'Vec<int32>', one: 'Vec::new()' },
  struct: { decl: 'Vec<Bag>', init: 'Vec::new()', name: 'Bag', one: 'Bag { items: Vec::new(), n: 1 }' },
};
const PRE = 'struct Bag { items: Vec<int32>, n: int32 }\n';

const shapes = [];
// expect is 'refuse', 'accept', or a function of the element kind for a shape whose answer depends
// on it (a Copy element is a plain read, an element that owns a buffer is not).
const add = (name, expect, body) => shapes.push({ name, expect, body });

// A reference to a value a block declared, stored in a binding that outlives the block.
add('ref-outlives-block/one-statement', 'refuse', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  var out = &a;
  { let b: ${e.decl} = ${e.init}; out = &b; }
  print(to_string(out.len()));
}`);
add('ref-outlives-block/never-read', 'accept', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  var out = &a;
  { let b: ${e.decl} = ${e.init}; out = &b; }
}`);
add('ref-outlives-block/read-inside', 'accept', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  var out = &a;
  { let b: ${e.decl} = ${e.init}; out = &b; print(to_string(out.len())); }
}`);
add('ref-returned-from-block', 'refuse', (e) => `fn main() {
  let r = { let b: ${e.decl} = ${e.init}; &b };
  print(to_string(r.len()));
}`);
add('borrow-then-reassign-the-borrowed-value', 'refuse', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  let r = &a;
  a = ${e.init};
  print(to_string(r.len()));
}`);
add('borrow-then-move-the-borrowed-value', 'refuse', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  let r = &a;
  let m = a;
  print(to_string(r.len()));
  print(to_string(m.len()));
}`);
add('two-mutable-borrows', 'refuse', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  let r = &mut a;
  let s = &mut a;
  print(to_string(r.len()));
  print(to_string(s.len()));
}`);
add('borrow-stored-through-a-reference', 'refuse', () => `struct Holder { r: &Vec<int32> }
fn stash(h: &mut Holder, r: &Vec<int32>) { h.r = r; }
fn main() {
  var a: Vec<int32> = Vec::from([1]);
  var h = Holder { r: &a };
  { let b: Vec<int32> = Vec::from([2, 3]); stash(&mut h, &b); }
  print(to_string(h.r.len()));
}`);
add('ref-arrives-as-a-call-result', 'refuse', () => `fn pick(a: &Vec<int64>, b: &Vec<int64>) -> &Vec<int64> { return b; }
fn main() {
  let a: Vec<int64> = Vec::from([1]);
  var out = &a;
  { let b: Vec<int64> = Vec::from([2, 3]); out = pick(&a, &b); }
  print(to_string(out.len()));
}`);
add('closure-captures-a-borrowed-local', 'refuse', (e) => `fn main() {
  var a: ${e.decl} = ${e.init};
  var f: fn() -> uint64 = || a.len();
  { let b: ${e.decl} = ${e.init}; f = || b.len(); }
  print(to_string(f()));
}`);
// An element read out of a Vec is a copy for every element kind: the container keeps its own and
// the binding gets its own buffer, so nothing here is a move and nothing is refused. `&v[i]` is the
// borrowing spelling and `remove(i)` the moving one, and both are accepted too.
add('element-copied-out-of-a-vec', 'accept', (e) => `fn main() {
  var v: Vec<${e.name}> = Vec::new();
  v.push(${e.one});
  let w = v[0];
  print("took it");
}`);

const results = [];
for (const shape of shapes) {
  for (const [elemName, elem] of Object.entries(ELEMS)) {
    if (shape.name === 'borrow-stored-through-a-reference' || shape.name === 'ref-arrives-as-a-call-result') {
      if (elemName !== 'copy') continue;
    }
    const src = PRE + shape.body(elem) + '\n';
    let ds;
    try {
      ds = checkSource(src).diagnostics.filter((d) => d.severity === 'error');
    } catch (e) {
      // A shape that does not parse is a broken template, not a hole: record it and move on.
      const expect = typeof shape.expect === 'function' ? shape.expect(elemName) : shape.expect;
      results.push({ shape: shape.name, elem: elemName, expect, accepted: false, codes: ['parse-error'], run: null, template: String(e.message).split('\n')[0] });
      continue;
    }
    const accepted = ds.length === 0;
    let run = null;
    if (accepted) {
      const file = join(dir, `${shape.name.replace(/[^a-z0-9]+/gi, '_')}_${elemName}.ruu`);
      writeFileSync(file, src);
      const r = spawnSync(process.execPath, [ruu, 'run', file], { encoding: 'utf8', timeout: 30000 });
      run = { status: r.status, stdout: (r.stdout ?? '').trim().slice(0, 120), stderr: (r.stderr ?? '').trim().split('\n')[0]?.slice(0, 120) };
    }
    const expect = typeof shape.expect === 'function' ? shape.expect(elemName) : shape.expect;
    results.push({ shape: shape.name, elem: elemName, expect, accepted, codes: ds.map((d) => d.code), run });
  }
}

const json = process.argv.includes('--json');
const strict = process.argv.includes('--strict');
// A hole that is already written down in the checker's limits is not news: --allow names it, and
// --strict then fails only on a hole nobody has recorded yet.
const allowed = new Set(process.argv.flatMap((a, i, all) => (a === '--allow' ? [all[i + 1]] : [])).filter(Boolean));
const isHole = (r) => r.expect === 'refuse' && r.accepted;
const holes = results.filter((r) => isHole(r) && !allowed.has(r.shape));
const known = results.filter((r) => isHole(r) && allowed.has(r.shape));
const surprises = results.filter((r) => r.expect === 'accept' && !r.accepted);
if (json) {
  console.log(JSON.stringify({ results, holes: holes.length, surprises: surprises.length }, null, 2));
} else {
  for (const r of results) {
    const verdict = r.accepted ? 'ACCEPTED' : `refused ${r.codes.join(',')}`;
    const ran = r.run ? ` run: exit ${r.run.status}${r.run.stdout ? ` stdout ${JSON.stringify(r.run.stdout)}` : ''}${r.run.stderr ? ` stderr ${JSON.stringify(r.run.stderr)}` : ''}` : '';
    const mark = isHole(r) ? (allowed.has(r.shape) ? 'KNOWN' : 'HOLE ') : r.expect === 'accept' && !r.accepted ? 'OVER ' : '     ';
    console.log(`${mark}${r.shape}/${r.elem}: ${verdict}${ran}`);
  }
  console.log(`\n${results.length} programs, ${results.length - holes.length - known.length - surprises.length} as expected, ${holes.length} new holes, ${known.length} known holes, ${surprises.length} over-refusals`);
}
if (strict && (holes.length || surprises.length)) process.exit(1);
