// A Vec FIELD whose elements own a string: the replaced value's elements and their strings are freed.
//
// The descriptor that tells the field-store free which element fields to walk only existed when
// ownedFieldsOfType produced a plan, and a `string` field was classified with the scalars - "no block
// of its own" - so `struct P { name: string, n: int64 }` produced an EMPTY field list, which
// elemStructWithArrayFields refuses. A Vec of structs with a name therefore had no descriptor at all
// and every assignment over the field stranded the whole replaced Vec: measured 102.00 blocks /
// 1,676.00 B per assignment at n=500 and n=1000 on 720d8317, 2.04 blocks per element plus two for the
// header and buffer.
//
// THE FIX is one classification: a `string` (and `bytes`) field is a block of its own, kind 'struct',
// which is the runtime walker's k == 0 - free the pointer at this offset. Nothing else changes.
//
// THE ASSERTIONS ARE OUTPUT FIRST, because a free that lands on a block count alone is a free nobody
// can review: each fixture's own printed line is pinned to the digit, and the block slope is checked
// only after it. Both fixtures print a sink that depends on the work, so a compiler that deleted the
// loop cannot pass by printing the right shape.
//
// THE CONTROL IS THE ONE THAT CAN TURN THIS RED. vec_field_string_shared puts the string in a LOCAL
// first and pushes it into the element: if the struct literal borrowed instead of copying, freeing the
// element's field would double-free the local's block, and the harness treats a non-zero exit as that
// signal. On the fix it exits 0 at both sizes and the slope is flat; on the base tree the same program
// leaks 4.00 blocks an iteration, so the control is red for a different reason before the fix and
// green after, and it is not a copy of the main fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-struct-fields');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vec-field-string-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, rounds, so) {
  const d = tempDir();
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`),
    '--backend=llvm', '--module-root=compiler/stdruu', `--out=${out}`, '--cap=args'], { cwd: root, encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [String(rounds)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A non-zero exit here is the double-free signal: the block freed was still owned.
  assert.equal(r.status, 0, `${name} at ${rounds} exited ${r.status}: a block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function slope(name, so) {
  const a = run(name, 500, so), b = run(name, 1000, so);
  return { blocks: (b.blocks - a.blocks) / 500, bytes: (b.bytes - a.bytes) / 500, out: b.out };
}

test('a Vec field of structs that own a string frees the replaced elements and their strings', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the string-field descriptor and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const s = slope('vec_field_string_owned', so);
  assert.equal(s.out, 'overwrote a Vec of owning structs 1000 times, len 50000',
    'the program answer moved: the fix must change no output, only what is freed');
  assert.equal(s.blocks, 0, `the replaced Vec is still stranded: ${s.blocks} blocks per assignment`);
  assert.ok(s.bytes <= 8, `the replaced Vec is still stranded: ${s.bytes} B per assignment`);
});

test('the control: a string that came from a local is copied into the element, not borrowed', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the control that catches a double free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const s = slope('vec_field_string_shared', so);
  assert.equal(s.out, 'shared-string elements 1000, len 1000', 'the control program answer moved');
  assert.equal(s.blocks, 0, `the control leaks ${s.blocks} blocks per iteration`);
  assert.ok(s.bytes <= 8, `the control leaks ${s.bytes} B per iteration`);
});
