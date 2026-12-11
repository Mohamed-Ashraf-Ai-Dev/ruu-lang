// The tuple half of the returned-struct row, and the last of the three owned kinds. The escape
// fixture is the one that has been in the tree since 7b7d0e5d as the gate's negative control: it
// returns a struct holding a tuple taken from a binding, so the binding must not free. It read
// 8001 -> 16001 (4 blocks / 64 B per iteration) at b601d0b0 and is flat after this commit.
//
// Two halves were needed and they are one rule: freshFieldValue has to accept the tuple value (the
// Path node's own `ty` is unresolved in that pass, so the case keys off the binding's declaration),
// and the FromType builder - the one that builds a free list for a struct arriving from a call - had
// no tuple branch at all, which is where the last block was after the proof started passing.
//
// The literal builder's tuple branch is untouched: it still frees only a TupleLit, so the
// non-escaping shape a keeps its single mechanism (7b7d0e5d's binding free), which this test also
// guards by running that fixture and requiring its value.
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
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-rettup-')); dirs.push(d); return d; };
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
  assert.equal(r.status, 0, `${name} exited ${r.status}: the block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a returned struct with a tuple field is freed at the caller, and the non-escaping binding still frees', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the tuple return-side free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const escaping = perIteration('tuple_field_escape', so);
  assert.equal(escaping.blocks.toFixed(2), '0.00', `tuple_field_escape: blocks per iteration ${escaping.blocks} want 0.00`);
  assert.equal(escaping.bytes.toFixed(2), '0.00', `tuple_field_escape: bytes per iteration ${escaping.bytes} want 0.00`);
  assert.equal(escaping.out, '19994000', `tuple_field_escape: value at 4000 iterations ${escaping.out}`);
  // The non-escaping shape keeps the binding as the owner; if the field builder started freeing a
  // Path value this row would double free, and the exit status check above is what catches it.
  const bound = perIteration('tuple_field_from_binding', so);
  assert.equal(bound.blocks.toFixed(2), '0.00', `tuple_field_from_binding: blocks per iteration ${bound.blocks} want 0.00`);
  assert.equal(bound.out, '19994000', `tuple_field_from_binding: value at 4000 iterations ${bound.out}`);
});
