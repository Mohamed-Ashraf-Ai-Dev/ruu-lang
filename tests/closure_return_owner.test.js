// A closure that builds a string and returns it leaked that block on every call. A named function with
// the same body was already owned by its caller (freshStringReturn), but a call through a fn value goes
// through callFnValue, which never asked, so the result carried no owner and the consumers that keep no
// pointer never freed it. Measured host llvm, live-block counter, 2000 vs 4000 iterations, body
// `var t = to_string(5); t = t + "z"; return t;`: 2.00 blocks / 5.00 B per iteration before, 1.00 / 2.00
// after. The block that went is the returned one; the 2.00 B that remains is the to_string block the
// concat orphans, because a closure body does not get the append cell a named function gets - a
// separate item, recorded here so this test is not read as "the closure shape is clean".
//
// The rule is freshClosureReturn: every return in the body builds its value, judged by the same
// freshStringValue the named-function proof uses, with the closure's own parameters. A body that returns
// a parameter does not qualify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-closure-ret-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// The leaking shape: a move closure whose body builds a string and returns it, called in a loop and
// consumed by len, which keeps no pointer.
const LOOP = `fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 2000 {
    let f = move ||->string{ var t: string = to_string(5); t = t + "z"; return t; };
    acc = acc + (len(f()) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}
`;

// The same body through a named function in caller(), for the four-backend differential.
const SRC = `fn caller() -> int64 {
  let f = move ||->string{ var t: string = to_string(5); t = t + "z"; return t; };
  return len(f()) as int64;
}
fn main() { print(to_string(caller())); }
`;

// The shim the other leak rows use: the block counter counts live ruu_rt_alloc blocks at exit, so two
// iteration counts give a per-iteration number that a wrong rule cannot fake. The IR was the first idea
// and it was wrong - `caller` frees the closure's environment too, so a free count in that function
// says nothing about the returned string, and the assertion passed on the unfixed tree.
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
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}
function perIteration(src, so) {
  const a = build(src, 2000, so), b = build(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
}

test('a closure that builds its result hands it to the caller', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: the llvm backend cannot be built, and this test must not be skipped silently');
  const so = shim();
  // 2.00 / 5.00 before the closure result carried an owner, then 1.00 / 2.00 while the body still
  // lowered its append to ruu_rt_concat, and 0.00 / 0.00 once a closure body got the append cell a
  // function body gets (todo-01M97EQBYKX85DM2NAAXS54J07). The shape is clean; a regression in either
  // half shows up here.
  const got = perIteration(LOOP, so);
  assert.equal(got.blocks.toFixed(2), '0.00', `blocks per iteration ${got.blocks} want 0.00`);
  assert.equal(got.bytes.toFixed(2), '0.00', `bytes per iteration ${got.bytes} want 0.00`);
});

test('the same program prints the same thing on every backend', { timeout: 900000 }, () => {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, SRC);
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
    assert.equal(r.stdout, '2\n', `${backend}: wrong output`);
  }
});
