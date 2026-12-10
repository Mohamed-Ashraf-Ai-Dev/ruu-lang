// A closure bound from a block leaked its whole environment. `closureFree`, the record that frees a
// closure's environment and capture cells when the closure drops, was built only when the let's
// initializer IS the closure literal (st.init.type === 'Closure'). In
//
//   let f = { var s = to_string(12); s = s + "x"; move ||->string{ return s; } };
//
// the initializer is a Block, so no record was built and nothing about the closure was freed: not the
// environment block, not the cells, not the captured string. Measured host llvm, live-block counter,
// 2000 vs 4000 iterations: 4.00 blocks / 62.00 B per iteration with `move` and 3.00 / 54.00 without,
// so the private move cell was only the 8.00 B difference between two shapes that both leaked the whole
// environment. After: 2.00 / 38.00 for both, which is the captured string's buffer and its append
// buffer, the same residue the simple `let f = || ...` shape has in the closure_cell row.
//
// The captured local is declared inside that block, so the capture search now looks there first and
// then in the enclosing statement list. Who frees what follows the language: docs/REFERENCE.md:1345
// says a closure captures by reference and `move` copies at the moment the closure is made, so the
// cells a closure points at belong to the closure (5c1715f), and a block that builds a closure does
// not free them at its own end. The identity fixtures below are the check that this frees once and
// reads correctly afterwards, not twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-closure-block-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}
function build(src, iterations, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
}
function perIteration(src, so) {
  const a = build(src, 2000, so), b = build(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
}

const shape = (kw) => `fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let f = {
      var s: string = to_string(12);
      s = s + "x";
      ${kw}||->string{ return s; }
    };
    acc = acc + (len(f()) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`;

// Both shapes were 4.00 / 62.00 and 3.00 / 54.00 before the record was built for a block initializer.
for (const [label, kw] of [['move', 'move '], ['non-move', '']]) {
  test(`a closure bound from a block frees its environment, ${label}`, { timeout: 900000 }, () => {
    assert.ok(zigOk, 'zig is missing: the llvm backend cannot be built, and this test must not be skipped silently');
    const got = perIteration(shape(kw), shim());
    assert.equal(got.blocks.toFixed(2), '2.00', `${label}: blocks per iteration ${got.blocks} want 2.00`);
    assert.equal(got.bytes.toFixed(2), '38.00', `${label}: bytes per iteration ${got.bytes} want 38.00`);
  });
}

// The identity case: the block ends, the closure is called after it, and the value has to still be
// there. A free that ran once too often is silent here until it is read.
const ID = `fn main() {
  let f = {
    var s: string = to_string(12);
    s = s + "x";
    move ||->string{ return s; }
  };
  print("after " + f());
  let g = {
    var t: string = to_string(7);
    t = t + "y";
    ||->string{ return t; }
  };
  print("g " + g());
  let h = {
    var u: string = to_string(3);
    move ||->int64{ return len(u) as int64; }
  };
  print("h " + to_string(h()));
}
`;

test('a closure outlives the block that built it and reads its capture correctly', { timeout: 900000 }, () => {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, ID);
    const out = join(d, 'out');
    let r;
    if (backend === 'interp') r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8', timeout: 300000 });
    else {
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
      r = backend === 'llvm'
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000, env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'after 12x\ng 7y\nh 1\n', `${backend}: wrong output`);
  }
});

// The positive half of the copy rule, and the one that would catch a move-semantics shortcut later:
// a closure that returns a captured local hands out a COPY, so two calls see the value and the
// captured local is still readable afterwards. A fix that let the cell give its buffer away would
// make the leak numbers look right and this shape print garbage on the second call.
//
// It is flat at the same 2.00 / 38.00 the single-call row pins, because the copy each call makes is
// now freed by the caller: the residue is the cell's own buffer and its append buffer, not the copy.
const doubleCall = (kw) => `fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let f = {
      var s: string = to_string(12);
      s = s + "x";
      ${kw}||->string{ return s; }
    };
    let u = f();
    let v = f();
    print(u);
    print(v);
    acc = acc + (len(u) as int64) + (len(v) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`;

for (const [label, kw] of [['move', 'move '], ['non-move', '']]) {
  test(`two calls through a closure that returns a capture both read the value, ${label}`, { timeout: 900000 }, () => {
    assert.ok(zigOk, 'zig is missing: this test must not be skipped silently');
    const so = shim();
    const a = build(doubleCall(kw), 2000, so), b = build(doubleCall(kw), 4000, so);
    const lines = a.out.trim().split('\n');
    // Two calls per iteration, so 4,000 value lines and the accumulator line after them.
    assert.equal(lines.length, 4001, `want 4000 value lines plus the acc line, got ${lines.length}`);
    assert.ok(lines.slice(0, 4000).every((l) => l === '12x'), `a call did not read the captured value: ${lines.slice(0, 4).join(' / ')}`);
    assert.equal(lines[4000], 'acc ' + (2000 * 6), `acc ${lines[4000]} want ${2000 * 6}`);
    const blocks = (b.blocks - a.blocks) / 2000, bytes = (b.bytes - a.bytes) / 2000;
    assert.equal(blocks.toFixed(2), '2.00', `${label}: blocks per iteration ${blocks} want 2.00`);
    assert.equal(bytes.toFixed(2), '38.00', `${label}: bytes per iteration ${bytes} want 38.00`);
  });
}
