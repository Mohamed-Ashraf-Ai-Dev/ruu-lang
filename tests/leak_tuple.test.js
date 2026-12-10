// A tuple is a block: `let p = (a, a)` clones the value into one, and a call that returns a tuple
// allocates one in the callee that the binding used to clone again. Nothing freed either, so a
// tuple local leaked 1 block / 16 B per iteration and a returned tuple 2 blocks / 32 B, while a
// scalar-only struct local and a struct return were flat. The boundary is the tuple type.
//
// `let (n, y) = f()` is the destructuring row: the parts are copied out of the block the callee
// built and nothing freed that block, 1.00 block / 16.00 B per iteration. Its control takes the
// source from a live place instead, where the tuple binding owns the block and frees it, so the
// destructuring let must free nothing - a second free there is a double free.
//
// A call through a function value cannot be inlined, and that is the row that pins the callee's
// side of a tuple return: the callee builds the block, the binding used to clone it and free the
// clone, which orphaned the block the callee built - 1.00 block / 16.00 B per call.
//
// The rows below are the measured leak and the control that says the change did not reach the
// struct path. The negative control this file was committed with is the same three fixtures at the
// commit before the fix, where tuple_local reads 1.00 blocks / 16.00 B and tuple_call 2.00 / 32.00
// per iteration and struct_control reads 0.00 / 0.00.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-tuple');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-tuple-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A non-zero exit here is a double free, not a slow program: the block was still reachable from
  // somewhere else and the free fired anyway.
  assert.equal(r.status, 0, `${name} exited ${r.status}: the block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a tuple block is freed, local and returned, and the struct path does not move', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the tuple free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // A tuple that OWNS a string frees the string with the record, and a literal part is static so the
  // record is freed and the characters are left alone. Both read zero; before the widened gate they
  // read 2.00 and 1.00 blocks per iteration and neither block was ever released.
  const expected = { tuple_local: 0, tuple_call: 0, tuple_call_indirect: 0, destructure_call: 0, destructure_place: 0, struct_control: 0, tuple_string_local: 0, tuple_string_literal: 0 };
  // Each fixture's own answer at 4,000 iterations, computed by hand from its source: the two tuple
  // fixtures, the destructure control and the struct control add 1.0 per pass, the indirect one
  // adds 3.0, and destructure_call adds 2.0 (its callee returns acc + 1, which it then adds one to).
  const answer = { tuple_local: '4000', tuple_call: '4000', tuple_call_indirect: '12000', destructure_call: '8000', destructure_place: '4000', struct_control: '4000', tuple_string_local: '8012890', tuple_string_literal: '8010000' };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want}`);
    assert.equal(got.bytes.toFixed(2), want.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want}`);
    // The work guard: a folded loop would measure nothing and read zero on both sides.
    assert.equal(got.out, answer[name], `${name}: the loop did not run: printed ${got.out}, want ${answer[name]}`);
  }
});

// A string PARAMETER stored into a tuple literal is the shape that would free the caller's block if
// the move were not real. The rows above hold one number for blocks and bytes, which only fits a
// fixture that frees everything or nothing, so this pair is asserted on both numbers: the tuple's
// record is freed (0 blocks) and the parameter's own block is not (1 block of 5 bytes per
// iteration), because the free lands on the callee's return - an early exit - where string slots
// are skipped on purpose, since the block may still hold the string it was built with. No double
// free, and the leak is the safe direction.
test('a string parameter stored into a tuple does not free the caller\'s block', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the tuple free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // The control's pin moved when the borrow rule landed: its callee only reads the parameter, so the
  // CALLER frees the block now and the row is 0.00 where it was 1.00 / 5.00. The fixture above it
  // stores the parameter into a tuple, so that callee keeps it and the caller still leaks - 1.00 /
  // 5.00 - which is the row that proves the rule is not freeing everything in sight.
  const answers = { tuple_string_param: '8012890', tuple_string_param_control: '16014890' };
  const want = { tuple_string_param: [1, 5], tuple_string_param_control: [0, 0] };
  for (const [name, out] of Object.entries(answers)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want[name][0].toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want[name][0]}`);
    assert.equal(got.bytes.toFixed(2), want[name][1].toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want[name][1]}`);
    assert.equal(got.out, out, `${name}: the loop did not run: printed ${got.out}, want ${out}`);
  }
});
