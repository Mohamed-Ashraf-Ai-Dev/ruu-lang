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

function run(name, iterations, so, accPerIter) {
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
  if (accPerIter !== undefined) {
    // The caller reads its own value after the call, so the printed number is the check that the
    // block the callee freed was not the block the caller then read: a use-after-free shows up here
    // as a different number, not as a crash.
    assert.equal(r.stdout.trim(), `acc ${(accPerIter * iterations).toFixed(1)}`, `${name}: the printed value moved, which is what a read of a freed block looks like`);
  }
  return { blocks: Number(live[1]), bytes: Number(live[2]), stdout: r.stdout.trim(), frees: Number(free[1]) };
}

// The slope of a program between two sizes. One size is a total with a slope's name on it.
function slope(name, so, accPerIter) {
  const a = run(name, 2000, so, accPerIter), b = run(name, 4000, so, accPerIter);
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

// ---------------------------------------------------------------------------------------------
// CALLER-SIDE shapes. The four above vary the callee's body; these vary what the CALLER does with
// the local it hands over, which is where the flag's failure mode actually lives: it frees the
// block the parameter points at, correct only while that block is a copy the call site made for the
// pass. Each program below therefore reads its own value AFTER the call and prints it, and the
// printed number is checked as well as the slope - a use-after-free prints a different number long
// before it crashes.
//
// Measured: the call site clones (`ruuh_clone_struct$3aP`) whenever the argument's block is still
// live, so the freed block is the clone and the caller's local is untouched. Every row below frees
// exactly one clone per call and keeps its printed value.

test('a caller that reads its local after the call keeps its value and frees only the clone', () => {
  const so = shim();
  const s = slope('read_after', so, 4);
  assert.equal(s.blocks.toFixed(2), '0.00', `read_after: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'read_after: the detector saw no free at all, so this row proves nothing about the flag');
});

test('a caller that hands the same local to two callees in sequence frees no block twice', () => {
  const so = shim();
  const s = slope('two_calls', so, 7);
  assert.equal(s.blocks.toFixed(2), '0.00', `two_calls: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'two_calls: the detector saw no free at all');
});

test('a caller that hands the same slot over on every iteration frees one clone per call', () => {
  const so = shim();
  const s = slope('slot_in_loop', so, 3);
  assert.equal(s.blocks.toFixed(2), '0.00', `slot_in_loop: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'slot_in_loop: the detector saw no free at all');
});

test('a caller that passes a field of another struct frees the clone, not the field', () => {
  const so = shim();
  const s = slope('field_arg', so, 4);
  assert.equal(s.blocks.toFixed(2), '6.00', `field_arg: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'field_arg: the detector saw no free at all');
});

test('a caller that holds a borrow of the field it passes still reads through that borrow afterwards', () => {
  const so = shim();
  const s = slope('alias_field', so, 4);
  assert.equal(s.blocks.toFixed(2), '7.00', `alias_field: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'alias_field: the detector saw no free at all');
});

test('a caller that holds a borrow of the local it passes still reads through that borrow afterwards', () => {
  const so = shim();
  const s = slope('alias_local', so, 4);
  assert.equal(s.blocks.toFixed(2), '3.00', `alias_local: ${s.blocks} blocks per iteration`);
  assert.ok(s.a.frees > 0, 'alias_local: the detector saw no free at all');
});
