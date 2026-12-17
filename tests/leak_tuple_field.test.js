// The container row for a struct field: a tuple is a block of its own, and the struct that holds one
// owns that block. The struct's free released the struct's block and nothing released the tuple's,
// so this fixture read 1.00 block / 16.00 B per iteration at edc66974 while every binding shape in
// leak_tuple.test.js read zero. The negative control is that same commit: the row below reads
// 1.00 / 16.00 there and 0.00 / 0.00 after the field free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { skipWithoutZig } from './helpers/toolchain.js';
const NO_ZIG = skipWithoutZig();

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-tuple');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-field-')); dirs.push(d); return d; };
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
  // A non-zero exit here is a double free, not a slow program: the tuple block was still reachable
  // from the binding and the field freed it anyway.
  assert.equal(r.status, 0, `${name} exited ${r.status}: the block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a tuple literal stored in a struct field is freed with the struct', { timeout: 900000, skip: NO_ZIG }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the field free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const got = perIteration('struct_field_tuple_literal', so);
  assert.equal(got.blocks.toFixed(2), '0.00', `blocks per iteration ${got.blocks} want 0.00`);
  assert.equal(got.bytes.toFixed(2), '0.00', `bytes per iteration ${got.bytes} want 0.00`);
  // The value is the row's own answer at 4,000 iterations, so a free that corrupted the tuple would
  // show up as a wrong number rather than as a leak that went away.
  assert.equal(got.out, '19994000', `value at 4000 iterations ${got.out}`);
});
