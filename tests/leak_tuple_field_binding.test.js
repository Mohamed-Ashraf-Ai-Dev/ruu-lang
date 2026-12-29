// The binding's side of a tuple stored into a struct field. The field holds a copy of the pointer,
// so the binding still owns the block and frees it at the end of the block; before the widened gate
// `onlyFieldReadsOrDroppedArg` vetoed that free because the value was stored into an aggregate, and
// the block leaked 1.00 block / 16.00 B per iteration at edc66974.
//
// The second fixture is the case that makes the gate load-bearing rather than decorative: the struct
// escapes the block, so the binding must NOT free. With the non-escape condition removed in a
// scratch copy this program printed 68192339966282 instead of 4997000 - a use-after-free, not a
// leak. Its per-iteration growth is therefore not asserted: the leak is the safe direction there.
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
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-fieldbind-')); dirs.push(d); return d; };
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

test('a tuple field taken from a binding is freed by the binding', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the binding free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const got = perIteration('tuple_field_from_binding', so);
  assert.equal(got.blocks.toFixed(2), '0.00', `blocks per iteration ${got.blocks} want 0.00`);
  assert.equal(got.bytes.toFixed(2), '0.00', `bytes per iteration ${got.bytes} want 0.00`);
  // 2 * sum(i) + sum(i/2) over 0..3999: the free must not disturb the tuple the struct reads.
  assert.equal(got.out, '19994000', `value at 4000 iterations ${got.out}`);
});

test('a struct holding a tuple field that escapes the block is not freed by the binding', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the escape gate and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const got = build('tuple_field_escape', 2000, so);
  // The value is the whole point: freeing the binding here reuses the block under the returned
  // struct and this number changes. The block count is not asserted - the leak is the safe answer.
  assert.equal(got.out, '4997000', `value at 2000 iterations ${got.out}`);
});
