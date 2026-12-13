// A closure body did not get the append cell a function body gets. `localAppend` is set in run(), which
// a closure body never calls, so `wantsRecord` was false for every local in it and `t = t + "z"` lowered
// to ruu_rt_concat where the identical named function emits ruu_rt_append_local_take. The block the
// local was initialised with was orphaned by the concat: 1.00 block / 2.00 B per iteration on the shape
// `let f = move ||->string{ var t = to_string(5); t = t + "z"; return t; }` called in a loop.
//
// The body now gets the same flag and the same borrow scan a function body gets, so a reference that
// can outlive a read of the binding keeps its string immutable exactly as before. Measured host llvm,
// live-block counter, 2000 vs 4000 iterations: 1.00 / 2.00 before, 0.00 / 0.00 after, move and
// non-move alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skipWithoutZig } from './helpers/toolchain.js';
const NO_ZIG = skipWithoutZig();

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-body-append-')); dirs.push(d); return d; };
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
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}
function perIteration(src, so) {
  const a = build(src, 2000, so), b = build(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
}

const shape = (kw, body) => `fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let f = ${kw}||->string{ ${body} };
    acc = acc + (len(f()) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`;

for (const [label, kw] of [['move', 'move '], ['non-move', '']]) {
  test(`a closure body appends with the cell a function body uses, ${label}`, { timeout: 900000, skip: NO_ZIG }, () => {
    assert.ok(zigOk, 'zig is missing: the llvm backend cannot be built, and this test must not be skipped silently');
    const got = perIteration(shape(kw, 'var t: string = to_string(5); t = t + "z"; return t;'), shim());
    assert.equal(got.blocks.toFixed(2), '0.00', `${label}: blocks per iteration ${got.blocks} want 0.00`);
    assert.equal(got.bytes.toFixed(2), '0.00', `${label}: bytes per iteration ${got.bytes} want 0.00`);
  });
}

// The shape that must keep working: an append inside a closure that also hands the value out through a
// second call, so the cell's record has to be exact rather than "always free at the end".
const KEEP = `fn build() -> string {
  let f = move ||->string{ var t: string = to_string(9); t = t + "q"; return t; };
  return f();
}
fn main() {
  var i: int64 = 0;
  var bad: int64 = 0;
  while i < 200 {
    let s: string = build();
    if s != "9q" { bad += 1; }
    i += 1;
  }
  print("bad " + to_string(bad));
}
`;

test('a value built and appended inside a closure survives being returned', { timeout: 900000, skip: NO_ZIG }, () => {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, KEEP);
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
    assert.equal(r.stdout, 'bad 0\n', `${backend}: the returned string was corrupted`);
  }
});
