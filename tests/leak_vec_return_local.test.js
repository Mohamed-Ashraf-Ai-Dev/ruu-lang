// A Vec local that is declared fresh, handed a Vec this body built, re-pointed, and returned - the
// shape compiler/stdruu/ttf.ruu:1263 dict_operands has. Two things are measured here and they catch
// different failures, which is why both are asserted.
//
// The block count says whether the headers are released: the header the declaration put in the slot
// and the store replaced, the header the source slot still holds when the binding dies, and the
// header the caller is handed. On the base this was written against r1 holds 4.00 blocks / 136.00 B
// an iteration at both n, with the right answer.
//
// The printed value says whether the frees were of the right blocks. A tree that frees a header
// somebody else still holds removes the leak from the counter and changes the answer, and a suite
// that only counts reports that as progress. That is not hypothetical: the v2 attempt at this shape
// measured 1.00 block a call - better than main - and printed 68480892928000 where the interpreter
// prints 1999000.
//
// Controls: r0 is the same loop with no call at all, r2 is the same callee with the rebinding
// removed, r3 is the same two-level shape with an int64. All three must sit on the runtime's own
// 2-block row and must not move when r1 is fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-vec-return-local');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and the message says what it is for.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the returned Vec header and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the returned Vec header and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-vec-ret-')); dirs.push(d); return d; };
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
  // A non-zero exit here is a double free or an abort, not a slow program: a block was released
  // while something else still held it.
  assert.equal(r.status, 0, `${name} exited ${r.status}: a free released a block something else still holds: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: [a.out, b.out] };
}

test('a Vec local that is reassigned and returned hands the caller a header nobody else holds', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  // The expected outputs are the interpreter's - sum of 0..n-1 - and they are what the program is
  // for. The counts are the runtime's own 2-block row, which the controls already sit on.
  const expected = {
    r0_control_clean: { blocks: 0, bytes: 0, out: ['1999000', '7998000'] },  // no call in the path
    r1_shape_d: { blocks: 0, bytes: 0, out: ['1999000', '7998000'] },        // the shape itself
    r2_direct_return: { blocks: 0, bytes: 0, out: ['1999000', '7998000'] },  // control: no rebinding
    r3_scalar_control: { blocks: 0, bytes: 0, out: ['1999000', '7998000'] }, // control: int64, owns nothing
    r4_ops_rebuffer: { blocks: 0, bytes: 0, out: ['1999000', '7998000'] },   // source re-pointed to a Vec that takes a buffer
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
    assert.deepEqual(got.out, want.out, `${name}: printed ${JSON.stringify(got.out)} want ${JSON.stringify(want.out)} - a free of the wrong block shows up here first`);
  }
});
