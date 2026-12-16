// ONE PREDICATE, TWO SITES, AND A TEST THAT FAILS IF THEY DISAGREE.
//
// The by-value temp free lives at two consumers: a call argument and a struct literal's field store.
// Both call freshAggTemp, and the whole point of that function is that neither site can restate part
// of the condition. That property cannot be asserted by reading the code, so this file drives the
// SAME four shapes through BOTH sites and asserts the same verdict in each column:
//
//   shape                          expected, at BOTH sites
//   fresh call result, arrays      the block the clone copied is freed, and the value is correct
//   fresh call result, Vec field   the Vec survives (it is shared with the copy) and is usable
//   live local, read afterwards    NOT freed at the consumer, and the local still reads its value
//   moved local ($owned)           NOT freed at the consumer (the consumer took the block)
//
// A site that answers a shape differently from its sibling reds here. That is the test the #352
// segfault needed and did not have: the field store freed a live local while the call site refused
// to, and every existing test asserted one site at a time, so the disagreement was invisible.
//
// The observable for each shape is the PROGRAM'S OWN ANSWER and its exit status, not a block count:
// a count cannot see a use-after-free, which is the other half of the same lesson.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-sites-agree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const skipNoZig = (t) => { if (!getBackend('llvm').available()) t.skip('llvm backend unavailable'); };

let n = 0;
const run = (src) => {
  n += 1;
  const file = join(dir, `s${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `s${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '170' } });
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  return { status: r.status, out: r.stdout.trim(), ir };
};
const freesIn = (ir, fn) => {
  const m = new RegExp(`define [^@]*@${fn}\\([\\s\\S]*?\\n\\}`).exec(ir);
  assert.ok(m, `${fn} must be in the module`);
  return (m[0].match(/call void @ruu_rt_free/g) ?? []).length;
};
const cloneSourceFreed = (ir, fn) => {
  const m = new RegExp(`define [^@]*@${fn}\\([\\s\\S]*?\\n\\}`).exec(ir);
  assert.ok(m, `${fn} must be in the module`);
  const c = /call ptr @ruuh_d?clone_struct\$3a\w+\(ptr (%\w+)\)/.exec(m[0]);
  if (!c) return null;
  return new RegExp(`ruu_rt_free\\(ptr ${c[1]}\\)`).test(m[0]);
};

// ---- the four shapes, written once, driven through both sites -------------------------------

const ARR = `struct Inner { n: int64, xs: [float64; 8] }
fn mk(k: int64) -> Inner { return Inner { n: k, xs: [0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0] }; }
fn peek(q: &Inner) -> int64 { return q.n; }
fn byval(p: Inner) -> int64 { return peek(&p); }
`;
const VEC = `struct Inner { xs: Vec<int64>, n: int64 }
fn mk(k: int64) -> Inner { return Inner { xs: Vec::new(), n: k }; }
fn peek(q: &Inner) -> int64 { return q.n; }
fn byval(p: Inner) -> int64 { return peek(&p); }
fn pass(p: Inner) -> Inner { return p; }
`;

// SITE 1: the call argument.  SITE 2: the field store of a struct literal.
const callSite = (head, body) => `${head}fn main() -> Result<()> {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 3 { ${body} i = i + 1; }
  print("acc " + to_string(acc));
  return core::ok(());
}`;
const storeSite = (head, field) => `${head}struct Box { inner: Inner }
fn main() -> Result<()> {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 3 { var b: Box = Box { inner: ${field} }; acc = acc + peek(&b.inner); i = i + 1; }
  print("acc " + to_string(acc));
  return core::ok(());
}`;

// SHAPE 1: a fresh call result. Both sites free the block the clone copied, and both answer 3.
test('fresh call result: both sites free the clone source and answer the same', (t) => {
  skipNoZig(t);
  const a = run(callSite(ARR, 'acc = acc + byval(mk(i));'));
  const b = run(storeSite(ARR, 'mk(i)'));
  assert.equal(a.status, 0);
  assert.equal(b.status, 0);
  assert.equal(a.out, 'acc 3');
  assert.equal(b.out, 'acc 3');
  assert.equal(cloneSourceFreed(a.ir, 'ruuf_main'), true, 'call site must free the block its clone copied');
  assert.equal(cloneSourceFreed(b.ir, 'ruuf_main'), true, 'field store must free the block its clone copied');
});

// SHAPE 2: a fresh call result carrying a VEC field. The Vec is shared with the copy, so neither site
// may free it, and the program must still read through the Vec after the consumer ran.
test('fresh call result with a Vec field: neither site frees the shared Vec', (t) => {
  skipNoZig(t);
  const a = run(`${VEC}fn main() -> Result<()> {
  var r: Inner = pass(mk(40));
  r.xs.push(1);
  r.xs.push(2);
  print("len " + to_string(r.xs.len() as int64) + " n " + to_string(r.n));
  return core::ok(());
}`);
  const b = run(`${VEC}struct Box { inner: Inner }
fn main() -> Result<()> {
  var b: Box = Box { inner: mk(7) };
  b.inner.xs.push(5);
  b.inner.xs.push(6);
  print("len " + to_string(b.inner.xs.len() as int64) + " n " + to_string(b.inner.n));
  return core::ok(());
}`);
  assert.equal(a.status, 0, 'the call site must not free a Vec the copy shares');
  assert.equal(b.status, 0, 'the field store must not free a Vec the copy shares');
  assert.equal(a.out, 'len 2 n 40');
  assert.equal(b.out, 'len 2 n 7');
});

// SHAPE 3: a live local that the program reads afterwards. Neither site may free it. This is the
// shape that segfaulted at the field store while the call site refused it.
test('a live local read afterwards: neither site frees it', (t) => {
  skipNoZig(t);
  const a = run(callSite(ARR, 'let x: Inner = mk(i); acc = acc + byval(x) + peek(&x);'));
  const b = run(`${ARR}struct Box { inner: Inner }
fn main() -> Result<()> {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 3 { let x: Inner = mk(i); var b: Box = Box { inner: x }; acc = acc + peek(&b.inner) + peek(&x); i = i + 1; }
  print("acc " + to_string(acc));
  return core::ok(());
}`);
  assert.equal(a.status, 0, 'the call site must not free a local read afterwards');
  assert.equal(b.status, 0, 'the field store must not free a local read afterwards');
  assert.equal(a.out, 'acc 6', 'each iteration adds i twice');
  assert.equal(b.out, 'acc 6', 'each iteration adds i twice');
});

// SHAPE 4: a value the consumer MOVES ($owned - the local's last use). Nothing is copied, so there is
// no clone source to free at either site, and the value must still arrive intact.
test('a moved value: neither site has a clone to free', (t) => {
  skipNoZig(t);
  const a = run(callSite(ARR, 'let x: Inner = mk(i); acc = acc + byval(x);'));
  const b = run(`${ARR}struct Box { inner: Inner }
fn main() -> Result<()> {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 3 { let x: Inner = mk(i); var b: Box = Box { inner: x }; acc = acc + peek(&b.inner); i = i + 1; }
  print("acc " + to_string(acc));
  return core::ok(());
}`);
  assert.equal(a.status, 0);
  assert.equal(b.status, 0);
  assert.equal(a.out, 'acc 3');
  assert.equal(b.out, 'acc 3');
  assert.equal(cloneSourceFreed(a.ir, 'ruuf_main'), null, 'a moved argument is not cloned');
  assert.equal(cloneSourceFreed(b.ir, 'ruuf_main'), null, 'a moved field value is not cloned');
});
