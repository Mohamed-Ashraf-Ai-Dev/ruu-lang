// A struct returned from a callee is freed at the caller only when its fields own nothing, and that
// was true for every owned kind: one owned field and the caller's binding got no free list at all,
// so the struct and everything under it leaked once per call. These two rows are the string half of
// that, measured at e619d3c9 before the fix: 3 blocks / 48 B per iteration for a string field, 5 for
// a nested struct that owns a string. The scalar-only returned struct was already flat and stays
// flat - it is the control that says the change did not stop freeing what already worked.
//
// The aliasing control lives beside these in the report rather than in the suite: two and three
// structs sharing one string pointer, returned, print 1999000 with dfree fires=0 both before and
// after, so the free the caller now takes does not land on a block somebody else still holds.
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
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-retstr-')); dirs.push(d); return d; };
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
  // A non-zero exit is a double free: the callee would have kept a free of a block it handed out.
  assert.equal(r.status, 0, `${name} exited ${r.status}: the block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a returned struct with a string field is freed at the caller', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the return-side free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const flat = { 'string_field_returned': '7998000', 'string_field_returned_nested': '7998000' };
  for (const [name, want] of Object.entries(flat)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), '0.00', `${name}: blocks per iteration ${got.blocks} want 0.00`);
    assert.equal(got.bytes.toFixed(2), '0.00', `${name}: bytes per iteration ${got.bytes} want 0.00`);
    assert.equal(got.out, want, `${name}: value at 4000 iterations ${got.out}`);
  }
});
