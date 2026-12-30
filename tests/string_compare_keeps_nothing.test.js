import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A COMPARISON IS A USE THAT KEEPS NOTHING. `fn find(m: &Vec<string>, k: string)` reads `k` in
// `m[i] == k` and returns an index; nothing of the parameter survives the call. The walk that decides
// whether the caller may free its temporary reached the bare name through the generic recursion and
// vetoed it, so every callee whose only mention of a string is a comparison made its caller leak one
// block a call. That is the first thing every Map does with its key, and it is why the shape is worth
// a row rather than a note.
//
// THE MECHANISM, forced off rather than argued: with the comparison branch removed the fixture reads
// 101 blocks per 100 calls and with it 1, on the same tree and the same fixture, and the three
// controls below do not move in either direction.
//
// WHAT IT DOES NOT COVER, said here because the Map is the shape that made the row visible and it does
// NOT move: map::find compares through a closure stored in the map - `(m.eq)(a, k)` - and a call
// through a value held in a field has no name to key a summary to, so it is still assumed retaining.
// That is the fieldCallable door, its own row. map_owned reads 209.00 blocks and 5052.00 B a fill
// before and after this change.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_compare_keeps_nothing');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-sck-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};

// 2001 and 4001 before the fix, one block a call; 1 after it.
test('a string parameter only compared in the callee is freed by its caller', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`compare_${n}`), so);
    assert.equal(out, 'done\n', `compare_${n} output`);
    assert.equal(blocks, 1, `compare_${n}: the caller's temporary is freed`);
  }
});

// THE ESCAPE CONTROL, asserted on behaviour rather than on a count: the callee compares and then
// returns the parameter, so the block outlives the frame. A whitelist that over-reaches shows up here
// as a crash or a wrong string under MALLOC_CHECK_/MALLOC_PERTURB_, which a block count cannot see.
test('a comparison followed by a return does not free the caller block', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const { out } = run(build('escape_2000'), so);
  assert.equal(out, 'done\n', 'the escaped string is still readable after the call');
});

// THE PUSH CONTROL: the callee compares and then pushes, which copies. Flat before and after.
test('a comparison followed by a push stays flat', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { blocks } = run(build(`push_${n}`), so);
    assert.equal(blocks, 1, `push_${n}: flat`);
  }
});
