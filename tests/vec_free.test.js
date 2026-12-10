import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A `let/var v: Vec<scalar> = Vec::new()` whose block only touches v through the Vec's own
// methods (push, len, is_empty, get, pop, contains_int, index_of_int), a prelude len(v), or
// v[i] is freed at the end of its block. Everything else - a return, a call argument, a
// closure capture, a store into another value, an assignment to the name, a loop over it -
// leaves the Vec to leak, as before. These tests pin both halves: the IR carries exactly one
// `ruu_rt_vec_free` call for the shape that is freed and none for every escape shape, and the
// program's output is identical on the interpreter, wasm and llvm, so a wrong free would show
// up as a crash, a trap or a changed line rather than as a silent leak.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-vecfree-'));
  dirs.push(d);
  return d;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

const llvm = getBackend('llvm');
const wasm = getBackend('wasm');
const haveLlvm = llvm.available().ok;
const haveWasm = wasm.available().ok;
const skipLlvm = haveLlvm ? {} : { skip: `llvm backend unavailable: ${llvm.available().reason}` };
const skipWasm = haveWasm ? {} : { skip: `wasm backend unavailable: ${wasm.available().reason}` };

// The one shape that must be freed: created in a loop body, pushed to, indexed, never escaping.
const CONTROL = `fn main() {
  var i = 0;
  var total = 0;
  while i < 1000 {
    var v: Vec<int32> = Vec::new();
    v.push(i);
    v.push(i + 1);
    total += v[0] + v[1];
    i += 1;
  }
  print(to_string(total));
}
`;

// Every way a Vec can leave the block that created it, plus a `Vec<string>`: string elements are
// covered by the rule because a push stores the borrowed pointer, so freeing the buffer and the
// block never frees an element.
const ESCAPES = `struct Holder {
  v: Vec<int32>
}

fn make() -> Vec<int32> {
  var v: Vec<int32> = Vec::new();
  v.push(7);
  return v;
}

fn take(v: Vec<int32>) -> uint64 { return v.len(); }

fn early(n: int32) -> int32 {
  var v: Vec<int32> = Vec::new();
  v.push(n);
  if n > 5 { return -1; }
  return v[0];
}

fn main() {
  let r = make();
  print("returned len " + to_string(r.len()));
  print("returned[0] " + to_string(r[0]));

  var p: Vec<int32> = Vec::new();
  p.push(1);
  p.push(2);
  print("passed " + to_string(take(p)));

  var c: Vec<int32> = Vec::new();
  c.push(3);
  let f = move || { return c.len(); };
  print("captured " + to_string(f()));

  var g: Vec<int32> = Vec::new();
  g.push(4);
  g = Vec::new();
  g.push(5);
  print("reassigned " + to_string(g[0]));

  var h: Vec<int32> = Vec::new();
  h.push(6);
  let holder = Holder { v: h };
  print("struct " + to_string(holder.v[0]));

  print("early " + to_string(early(3)));
  print("early " + to_string(early(9)));

  var s: Vec<string> = Vec::new();
  s.push("a");
  s.push("b");
  print("strings " + to_string(s.len()));
}
`;

function program(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}

function ir(src, backend) {
  const file = program(src);
  const out = join(tempDir(), 'out');
  const r = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(out, 'program.ll'), 'utf8');
}

const vecFrees = (text) => (text.match(/call void @ruu_rt_vec_free/g) ?? []).length;

test('a Vec local that cannot escape is freed once at the end of its block', skipLlvm, () => {
  assert.equal(vecFrees(ir(CONTROL, 'llvm')), 1);
});

test('the wasm build carries the same free', skipWasm, () => {
  assert.equal(vecFrees(ir(CONTROL, 'wasm')), 1);
});

// vec_free calls inside one function's body, so each shape is pinned where it is decided instead
// of summed into one number that cannot say which shape moved.
function vecFreesIn(text, fn) {
  const start = text.indexOf(`define `) >= 0 ? text.indexOf(`@ruuf_${fn}(`) : -1;
  assert.ok(start > 0, `no definition for ${fn} in the IR`);
  const body = text.slice(start, text.indexOf('\n}', start));
  return (body.match(/call void @ruu_rt_vec_free/g) ?? []).length;
}

test('each escape shape is pinned: a returned Vec transfers to the caller, a by-value parameter and a two-return body free', skipLlvm, () => {
  const text = ir(ESCAPES, 'llvm');
  // make() returns its Vec, so the buffer leaves with the return: the caller owns it and make()
  // frees nothing (freeing it here as well would be a double free).
  assert.equal(vecFreesIn(text, 'make'), 0);
  // take() owns its by-value parameter, so the parameter is dropped at function end.
  assert.equal(vecFreesIn(text, 'take'), 1);
  // early() keeps its Vec to itself and has two return paths, so each one frees it.
  assert.equal(vecFreesIn(text, 'early'), 2);
  // main() frees exactly five: `s` (a Vec<string> at the end of its block - the rule covers string
  // elements, which are borrowed pointers, so the buffer and the block go and no element does) and
  // `c`, whose only use after the capture is `f()`, an only-called closure: the env block, the
  // capture cell and the captured Vec are all dead when the block ends, so all three are freed.
  // A `move` closure also holds its own deep copy of `c` (the original stays with main), so the
  // closure's environment frees that copy too: one more Vec free, a different pointer. Before v51
  // the copy leaked, about 94 B per call natively and 134 B on wasm (shape movevec in leak_zero).
  // `p` is passed by value to take(), which frees it there; main must not free it again.
  // `r` is bound to `make()`, whose return hands back a Vec it built (freshVecReturn in
  // backend/llvm.js): the caller owns that buffer, so main frees it at the end of its block
  // instead of leaking it. The callee frees nothing, so each of these is one free of one
  // pointer, and leak_zero reports 0 bytes for this program on both backends.
  // The fifth is the struct literal's Vec field, freed with the struct since dfe30bd: a field whose
  // value is a path to a local this body bound once to Vec::new() owns that block, and the reads
  // alone used to be the only path that freed it.
  // Seven at 3849b606, up from five. Both new frees are on the reassigned local's slot (%t137 in
  // this IR, the `g = Vec::new()` shape): one releases the buffer the assignment replaces, before
  // the slot is re-armed, and one releases the buffer the slot holds at exit. Base 990369fe had no
  // free on that slot at all. Measured, not inferred: the reassigned-slot fixture retains 4.00
  // blocks and 136 B per call at base and 0 at this tree, at 2000 and 4000 iterations, with the
  // program's answer identical on both trees, and glibc's own double-free check
  // (MALLOC_CHECK_=3 MALLOC_PERTURB_=165) is silent at both. The counter test below is the
  // measurement; this number is only the tripwire that says the shape moved.
  assert.equal(vecFreesIn(text, 'main'), 7);
});

test('the escape program prints the same thing on the interpreter, wasm and llvm', () => {
  const file = program(ESCAPES);
  const ref = ruu('run', file);
  assert.equal(ref.status, 0, ref.stderr);
  const expected = 'returned len 1\nreturned[0] 7\npassed 2\ncaptured 1\nreassigned 5\nstruct 6\nearly 3\nearly -1\nstrings 2\n';
  assert.equal(ref.stdout, expected);
  for (const [backend, skip] of [['wasm', skipWasm], ['llvm', skipLlvm]]) {
    if (skip.skip) continue;
    const out = join(tempDir(), backend);
    const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    const run = backend === 'wasm'
      ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' })
      : spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${backend} exited ${run.status}: ${run.stderr}`);
    assert.equal(run.stdout, expected, `${backend} prints the interpreter's lines`);
  }
});

// The measurement behind the pinned seven. A free count can only say the shape changed; it cannot
// say the change released memory that used to be retained. So the reassigned-slot shape and its
// control are run at two iteration counts in the live-block counter: a shape that frees what it
// allocates has the same outstanding count at both, a shape that retains one buffer per call adds
// that buffer's blocks for every extra call. Base 990369fe measured 4.00 blocks and 136 B per call
// here; this tree measures 0 at both counts.
const mtrackShim = () => {
  const so = join(tempDir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const runFixture = (so, name) => {
  const src = join(new URL('.', import.meta.url).pathname, 'vec-reassigned', `${name}.ruu`);
  const out = join(tempDir(), name);
  const b = ruu('build', src, '--backend=llvm', `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
};
test('the reassigned-slot shape retains nothing per call at two iteration counts', skipLlvm, () => {
  const so = mtrackShim();
  const a = runFixture(so, 'reassigned_2000');
  const b = runFixture(so, 'reassigned_4000');
  assert.equal(a.out, '1999000', 'the 2000-iteration run prints its own answer');
  assert.equal(b.out, '7998000', 'the 4000-iteration run prints its own answer');
  assert.equal(b.blocks - a.blocks, 0, `the reassigned slot added ${b.blocks - a.blocks} blocks over 2000 extra calls (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `the reassigned slot added ${b.bytes - a.bytes} B over 2000 extra calls (${a.bytes} -> ${b.bytes})`);
  const c = runFixture(so, 'control_2000');
  const d = runFixture(so, 'control_4000');
  assert.equal(d.blocks - c.blocks, 0, `the control (no rebinding) moved: ${c.blocks} -> ${d.blocks}`);
});
