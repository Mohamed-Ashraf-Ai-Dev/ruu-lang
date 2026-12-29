// A FRESH STRING WRITTEN STRAIGHT INTO A STRUCT LITERAL'S FIELD, and the four shapes that must not
// move when it is freed. The field took the block and nothing released it when the struct died, so
// every struct with a string field leaked that string once per call - measured 1.00 block / 6.9 B a
// call on the direct store, against a flat baseline for the same string bound to a local.
//
// The controls are the point of the file. A rule that frees a struct's string field can free a block
// it does not own, and the two ways to do that are a string a local already owns and a StringLit's
// static bytes; the last fixture would die in munmap_chunk rather than leak if that rule were wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = join(import.meta.dirname, '..');
const FIX = join(root, 'tests/string_field_store');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-sfs-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};

const measure = (name, so) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165', MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `${name} run: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

test('a fresh string stored straight into a struct field costs no block a call, at two sizes', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of ['direct_fresh', 'call_fresh_field']) {
    for (const n of [2000, 4000]) {
      const { blocks, out } = measure(`${name}_${n}`, so);
      assert.equal(out, 'done\n', `${name}_${n} output`);
      assert.equal(blocks, 1, `${name}_${n}: only the runtime arena is live - one block a call would be ${n} more`);
    }
  }
});

// THE CONTROLS. Each of these is flat before the fix and must stay flat after it: a fix that frees one
// of these blocks is freeing something the block does not own, which is a crash rather than a saving.
test('the four controls stay flat: a local string, a string through a local, an int field, and a static literal', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of ['ctrl_local_string_2000', 'ctrl_via_local_2000', 'ctrl_int_field_2000', 'ctrl_literal_field_2000']) {
    const { blocks, out } = measure(name, so);
    assert.equal(out, 'done\n', `${name} output`);
    assert.equal(blocks, 1, `${name}: flat, and it must stay flat - this is what stops the fix freeing a block it does not own`);
  }
});
