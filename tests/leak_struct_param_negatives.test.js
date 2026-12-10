// The four shapes a by-value struct parameter must NOT be freed through, run under the double-free
// detector rather than under a check that waits for a crash.
//
// The flag these guard (the exit-free flush skipping a proved struct-param free because the parameter
// is in borrowedLocals) is only safe while the callee frees the block the caller handed it and the
// caller does not free the same block again. The failure mode of getting that wrong is not a leak: it
// is a use-after-free or a double free in someone's program, at a place with nothing to do with the
// mistake. So each of these programs is measured in both directions at once - the live blocks at two
// sizes, and the detector's own free accounting - and the detector's report line must be PRESENT,
// because silence and cleanliness are the same output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-struct-param-negatives');
const dir = mkdtempSync(join(tmpdir(), 'ruu-neg-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function shim() {
  assert.ok(zigOk, 'zig is missing: these fixtures cannot be built and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing: the detector is built from tools/leak/mtrack_df.c and cannot be skipped');
  const so = join(dir, 'mtrack_df.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_df.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

const ITERATION_LOOP = /while\s+i\s*<\s*\d+/g;

function run(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const before = src.match(ITERATION_LOOP) ?? [];
  assert.ok(before.length > 0, `${name}: no 'while i < N' loop to scale`);
  const rewritten = src.replace(ITERATION_LOOP, `while i < ${iterations}`);
  const after = rewritten.match(ITERATION_LOOP) ?? [];
  assert.equal(after.length, before.length, `${name}: the rewrite dropped a loop bound`);
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, rewritten);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(dir, name)}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(dir, name, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} crashed: ${r.stdout}${r.stderr}`);
  const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(live, `${name}: no allocation counter: ${r.stderr}`);
  const free = /FREE total=(\d+) double=(\d+) unknown=(\d+)/.exec(r.stderr);
  assert.ok(free, `${name}: the detector reported nothing, so this row has no evidence either way: ${r.stderr}`);
  assert.equal(Number(free[2]), 0, `${name}: ${free[2]} blocks were freed twice`);
  assert.equal(Number(free[3]), 0, `${name}: ${free[3]} frees were of pointers never allocated`);
  return { blocks: Number(live[1]), bytes: Number(live[2]), stdout: r.stdout.trim(), frees: Number(free[1]) };
}

// The slope of a program between two sizes. One size is a total with a slope's name on it.
function slope(name, so) {
  const a = run(name, 2000, so), b = run(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, a, b };
}

test('a callee that returns its parameter hands the block back and nothing is freed twice', () => {
  const so = shim();
  const s = slope('passthru', so);
  assert.equal(s.blocks, 0, `passthru: ${s.blocks} blocks per iteration; the returned block must not leak`);
});

test('a callee that stores its parameter into a caller-owned aggregate keeps it alive', () => {
  const so = shim();
  const s = slope('store', so);
  // Three blocks per iteration is the struct itself (an outer block and its two array fields) held
  // by the Vec on purpose: this program keeps every value it stores, so growth here is the program,
  // not a leak. What matters is that no block was freed twice while they were stored.
  assert.equal(s.blocks.toFixed(2), '3.00', `store: ${s.blocks} blocks per iteration`);
});

test('a callee that passes its parameter onward frees nothing it does not own', () => {
  const so = shim();
  const s = slope('onward', so);
  assert.equal(s.blocks, 0, `onward: ${s.blocks} blocks per iteration`);
});

test('a callee whose body is not visible at the call site still leaks, and leaks without a double free', () => {
  const so = shim();
  const s = slope('opaque_callee', so);
  // This is the shape the proof must refuse: the callee is a function value, so nothing about its
  // body is known at the call site. The leak stays and that is the correct answer - a leak over a
  // crash in someone's program.
  assert.equal(s.blocks.toFixed(2), '3.00', `opaque_callee: ${s.blocks} blocks per iteration`);
});
