// The literal-return arm of the tuple return row. The other tuple fixture returns a LOCAL, so it
// exercises proveReturnedLocal and the FromType builder; a callee that returns the struct literal
// exercises the StructLit arm and the literal builder instead. Fixing one arm left this shape at
// 1.00 block / 16 B per iteration, which no fixture could see because every tuple fixture returned
// a local.
//
// The arbitration between the two free mechanisms is tested by mutation, not by this file: removing
// the exclusivity condition in tupleStoredOnlyIntoNonEscapingLiteral makes the non-escaping fixture
// abort with a double free under tools/leak/dfree.so, so the line is load-bearing. dfree counts
// double frees, so a clean run is fires=0 - "freed exactly once" is live=0 at exit AND fires=0.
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
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-rettupl-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim(name, src) {
  const d = tempDir();
  const so = join(d, name);
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, src), '-ldl'], { encoding: 'utf8' });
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

test('a tuple field in a returned struct LITERAL is freed, and the free does not double fire', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the literal-return arm and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counters are built from tools/leak/*.c)');
  const live = shim('mtrack_live.so', 'tools/leak/mtrack_live.c');
  const dfree = shim('dfree.so', 'tools/leak/dfree.c');
  const a = build('tuple_field_returned_literal', 2000, live);
  const b = build('tuple_field_returned_literal', 4000, live);
  assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration ${(b.blocks - a.blocks) / 2000}`);
  assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration ${(b.bytes - a.bytes) / 2000}`);
  assert.equal(b.out, '15996000', `value at 4000 iterations ${b.out}`);
  // freed exactly once: the block is gone at exit (LIVE flat, above) and nothing was freed twice.
  const d = tempDir();
  const src = readFileSync(join(fixtures, 'tuple_field_returned_literal.ruu'), 'utf8');
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const bb = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(bb.status, 0, bb.stdout + bb.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: dfree } });
  assert.equal(r.status, 0, `double free under dfree: exit ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /DFREE fires=0/, `dfree reported fires: ${r.stderr}`);
});
