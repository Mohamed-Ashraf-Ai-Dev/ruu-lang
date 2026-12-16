// A by-value struct TEMPORARY passed to a call was copied at the call site and then named by nothing:
// the callee owned the copy, and the caller's own block had no local, field or pattern to hang a free
// on, so it leaked a whole value on every call - 6.00 blocks / 304.0 B per call on the fixture below,
// the value and its clone, where 152.0 B is one P.
//
// The free goes AFTER the call, so a callee that reads its copy has already run, and it releases only
// what a shallow clone did not copy: the block, its arrays of scalars and its nested structs. A Vec
// field and a string slot are shared with the copy by makeClone, so they stay with whoever held them.
//
// The controls are the two shapes that must NOT gain a call-site free, because the block already
// belongs to somebody else: a local the call MOVES ($owned - the callee takes the block itself), and a
// local the caller still reads after the call. Dropping either refusal makes the run after it go red
// with a double free (measured on the 15 Dec branch: DFREE fires on both, and the counts here move).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-byvaltemp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// No print and no os::args in the counted fixtures: the only frees inside main are the ones under test.
const HEAD = `struct P { n: int64, xs: [float64; 8], ys: [float64; 8] }
fn peek(q: &P) -> float64 { return q.n as float64; }
fn take_by_value(p: P) -> float64 { return peek(&p); }
fn poly(k: int32) -> P { return P { n: k as int64, xs: [0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0], ys: [0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0] }; }
`;
const main = (body) => `${HEAD}fn main() -> Result<()> {
  var acc: float64 = 0.0;
  var i: int32 = 0;
  while i < 3 { ${body} i += 1; }
  if acc > 1000000.0 { print("never"); }
  return core::ok(());
}`;

let n = 0;
const build = (src, cap = false) => {
  n += 1;
  const file = join(dir, `b${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `o${n}`);
  const args = [RUU, 'build', ...(cap ? ['--cap=args'] : []), file, '--backend=llvm', `--out=${out}`];
  const b = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(b.status, 0, `${args.join(' ')}\n${b.stderr}`);
  return { ir: readFileSync(join(out, 'program.ll'), 'utf8'), bin: join(out, 'program') };
};
const freesIn = (ir, fn) => {
  const m = new RegExp(`define [^@]*@${fn}\\([\\s\\S]*?\\n\\}`).exec(ir);
  assert.ok(m, `${fn} must be in the module`);
  return (m[0].match(/call void @ruu_rt_free/g) ?? []).length;
};
const skipNoZig = (t) => { if (!getBackend('llvm').available()) t.skip('llvm backend unavailable'); };

// THE FIX: the block the temporary built, plus one per array field, freed once after the call.
test('a by-value struct temporary is freed at the call site', (t) => {
  skipNoZig(t);
  const { ir } = build(main('acc = acc + take_by_value(poly(i));'));
  assert.equal(freesIn(ir, 'ruuf_main'), 3, 'the temporary is the struct block plus one per array field');
});

// THE CONTROL: the call MOVES this local, so the callee owns the block and a free here would be a
// second one. Zero is the whole assertion: the callee half frees it, the call site must not.
test('a by-value argument that the call moves is not freed at the call site', (t) => {
  skipNoZig(t);
  const { ir } = build(main('let x = poly(i); acc = acc + take_by_value(x);'));
  assert.equal(freesIn(ir, 'ruuf_main'), 0);
});

// THE SECOND CONTROL: the caller reads the local after the call, so the call copies it. Nothing may be
// freed between the call and that read; the three frees in the function are the block-end free.
test('a local the caller reads after the call is freed only at its block end', (t) => {
  skipNoZig(t);
  const { ir } = build(main('let x = poly(i); let a = take_by_value(x); let b = peek(&x); acc = acc + a + b;'));
  const callAt = ir.indexOf('call double @ruuf_take_by_value');
  const readAt = ir.indexOf('call double @ruuf_peek', callAt);
  assert.ok(callAt > 0 && readAt > callAt, 'the call and the after-use read must both be in the module');
  assert.equal(ir.slice(callAt, readAt).includes('call void @ruu_rt_free'), false, 'nothing is freed between the call and the read');
  assert.equal(freesIn(ir, 'ruuf_main'), 3, 'the block-end free of the local: block plus one per array field');
});

// THE PROGRAM'S OWN OUTPUT, beside the IR: under a scribbling allocator a block freed before it was
// read answers with garbage, and the value the callee saw is what the accumulator counts.
test('the value the callee read is still correct with a scribbling allocator', (t) => {
  skipNoZig(t);
  const src = `${HEAD}fn main() -> Result<()> {
  let args = os::args();
  let rounds = string::parse_int(args[0])? as int32;
  var acc: int64 = 0;
  var i: int32 = 0;
  while i < rounds { let x = poly(i); acc = acc + (take_by_value(x) as int64) + (peek(&x) as int64); i += 1; }
  print("acc " + to_string(acc));
  return core::ok(());
}`;
  const { bin } = build(src, true);
  const r = spawnSync(bin, ['200'], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '170' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'acc 39800', 'sum of 2i for i in 0..199');
});

// A VEC FIELD IS SHARED WITH THE COPY, so the free after the call must not touch it: here the callee
// returns the copy it was handed, and the caller then pushes into the Vec it gets back. Freeing the
// temporary's Vec blocks after the call left that returned value pointing at freed memory - measured
// as a segfault (exit 139) on 3eee8c57 and `len 2 n 40` with the field list corrected.
test('the free after a call does not touch a Vec field the callee handed back', (t) => {
  skipNoZig(t);
  const src = `struct Inner { xs: Vec<int64>, n: int64 }
fn mk(i: int64) -> Inner { return Inner { xs: Vec::new(), n: i }; }
fn pass(p: Inner) -> Inner { return p; }
fn main() -> Result<()> {
  var r: Inner = pass(mk(40));
  r.xs.push(1);
  r.xs.push(2);
  print("len " + to_string(r.xs.len() as int64) + " n " + to_string(r.n));
  return core::ok(());
}`;
  n += 1;
  const file = join(dir, `p${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `p${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '170' } });
  assert.equal(r.status, 0, `the program must not fault: ${r.signal ?? r.status}`);
  assert.equal(r.stdout.trim(), 'len 2 n 40');
});
