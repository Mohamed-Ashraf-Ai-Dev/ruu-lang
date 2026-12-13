// The append path, pinned on the shapes the string-return file does not cover. `s = s + to_string(n)`
// in a loop is how people build a message with numbers in it, and it leaked 3 B an append while the
// cell that holds the local had no record of what it owned. The cell keeps that record now and frees
// it at the binding's end, `len` and `print` are reads that keep nothing, and every shape below
// measures 0.00 blocks / 0.00 B per iteration.
//
// This file exists because the numbers were being re-taken by hand each time someone asked. A row
// here fails the moment the append path starts keeping a buffer again, and the rows cover the
// differences that actually change the answer: a counter suffix rather than a constant, a string
// built from empty rather than from to_string, the compound `+=` form, an append inside an `if` so
// the append is not unconditional, and an append loop inside a callee whose result the caller reads.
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
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-append-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the append path and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the allocation counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
}

const loop = (inner) => `fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { ${inner} i += 1; } print("acc " + to_string(acc)); }`;
const shapes = {
  counter_suffix: loop(`var s: string = to_string(7); s = s + to_string(i); acc = acc + (len(s) as int64);`),
  from_empty: loop(`var s: string = ""; s = s + to_string(i); acc = acc + (len(s) as int64);`),
  compound_append: loop(`var s: string = to_string(7); s += to_string(i); acc = acc + (len(s) as int64);`),
  append_inside_if: loop(`var s: string = to_string(7); if i >= 0 { s = s + to_string(34); } acc = acc + (len(s) as int64);`),
  in_callee: `fn build(n: int64) -> string { var s: string = to_string(7); var i: int64 = 0; while i < 3 { s = s + to_string(n); i += 1; } return s; } fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { let t: string = build(i); acc = acc + (len(t) as int64); i += 1; } print("acc " + to_string(acc)); }`,
};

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
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: a.out };
}

test('an append whose suffix is built frees the previous buffer, in the shapes that differ', { timeout: 600000, skip: NO_ZIG }, () => {
  requireToolchain();
  const so = shim();
  // acc is the sum of len(s) over the loop, so the printed value also pins that the strings are
  // still correct: a wrong answer would show up here as readily as a leak would show up in bytes.
  const expected = {
    counter_suffix: { blocks: 0, bytes: 0, out: 'acc 8890\n' },
    from_empty: { blocks: 0, bytes: 0, out: 'acc 6890\n' },
    compound_append: { blocks: 0, bytes: 0, out: 'acc 8890\n' },
    append_inside_if: { blocks: 0, bytes: 0, out: 'acc 6000\n' },
    in_callee: { blocks: 0, bytes: 0, out: 'acc 22670\n' },
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(shapes[name], so);
    assert.equal(got.out, want.out, `${name}: printed ${JSON.stringify(got.out)} want ${JSON.stringify(want.out)}`);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
  }
});
