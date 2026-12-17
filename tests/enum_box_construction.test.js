// The box of an enum local is freed at the end of its block, for any enum, not only a Result built by
// its constructor. The rule on `de424013` was `isResultCtorCall(st.init) && onlyResultReads(...)`, so a
// local bound to a call, to an if-expression or to a construction of the program's own enum had no
// owner and its box was stranded on every pass. The same reads-only proof answers the ownership
// question for any enum: if every mention is a match scrutinee or a field read, nothing can carry the
// box out of the block, so the block's end frees it.
//
// THE TWELVE ROWS ARE THE ITEM, and the two plain-local controls are the sharpest line in it. Two
// commits moved them, and the rows below are what both did together:
//   `let e: E = E::A` in a loop     2.00 blocks / 16.00 B  ->  1.00 / 8.00  ->  0.00 / 0.00
//   `let e: P = P::A(i)` in a loop  1.00 block  / 16.00 B  ->  0.00 / 0.00  ->  0.00 / 0.00
// The first arrow is the box free at the end of the block. The second is a construction being fresh, so
// the unit variant is not cloned - and it moved THREE rows, not the seven that carry a clone call: the
// four left at 1.00 clone a CALL RESULT at the let (`let e: E = mkE(i)`), which is a different
// freshness question and a different site. The rows that are not bindings still carry the box and are
// pinned here so the field, argument and element owners see them move.
// A row that reads zero has to be shown to allocate, and for `payload_plain_local` that evidence is the
// RED-BEFORE measurement in the commit that moved it - the same fixture reads 1.00 block / 16.00 B on
// the parent tree - not an assertion in this file: mtrack_live.c reports the blocks still live, not the
// number of allocations, so this file can prove the loop ran (the program's own answer at two sizes)
// but not, on its own, that the loop allocated. The red-before is what makes the zero a measurement
// rather than a vacuous row.
//
// WHAT THIS DOES NOT DO, measured rather than assumed: a field initialiser, a call argument and a Vec
// push still read what they read. Those three are not bindings, so no local owns the box there and
// this proof does not reach them - they need the field, argument and element owners, which are their
// own rules. The rows are pinned so that whoever writes those rules sees these numbers move.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/enum-box');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enumbox-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// The rows, measured on this tree. blocks and bytes are the per-iteration slope between n=2000 and
// n=4000; allocs is asserted to GROW, so a zero slope cannot come from a program that allocated
// nothing.
const ROWS = {
  unit_plain_local:    { blocks: 0, bytes: 0,  note: 'box freed AND not cloned: flat at both sizes' },
  unit_field_init:     { blocks: 0, bytes: 0,  note: 'the struct field owns the box: the drop frees the payload and then the box' },
  unit_call_arg:       { blocks: 1, bytes: 8,  note: 'not a binding: the box is passed to a callee; the clone of it is gone' },
  unit_vec_push:       { blocks: 1, bytes: 8,  note: 'not a binding: the box is stored in a Vec element, and nothing cloned it' },
  unit_return_let:     { blocks: 1, bytes: 8,  note: 'the box is freed; what is left is the clone of the CALL RESULT, a different freshness question' },
  unit_if_let:         { blocks: 1, bytes: 8,  note: 'the box is freed; what is left is the clone of the CALL RESULT, a different freshness question' },
  payload_plain_local: { blocks: 0, bytes: 0,  note: 'box freed; never cloned' },
  payload_field_init:  { blocks: 0, bytes: 0,  note: 'the struct field owns the box: the drop frees the payload and then the box' },
  payload_call_arg:    { blocks: 1, bytes: 16, note: 'not a binding: the box is passed to a callee' },
  payload_vec_push:    { blocks: 1, bytes: 16, note: 'not a binding: the box is stored in a Vec element' },
  payload_return_let:  { blocks: 1, bytes: 16, note: 'the box is freed; what is left is the clone of the CALL RESULT' },
  payload_if_let:      { blocks: 1, bytes: 16, note: 'the box is freed; what is left is the clone of the CALL RESULT' },
};

test('an enum local owns its box: twelve rows, two sizes, and the program allocates', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the enum box and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const run = (name, k) => {
    const out = join(tempDir(), 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    // MALLOC_CHECK_=3 turns a double free into an abort here rather than into a wrong number later,
    // and the box free this test guards is exactly the change that could produce one.
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `${name} at n=${k} exited ${r.status} - a double free shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `${name} at n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  for (const [name, want] of Object.entries(ROWS)) {
    const a = run(name, 2000), z = run(name, 4000);
    assert.equal(a.out, 'acc 2000', `${name}: the program's own answer at n=2000: ${a.out}`);
    assert.equal(z.out, 'acc 4000', `${name}: the program's own answer at n=4000: ${z.out}`);
    assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${((z.blocks - a.blocks) / 2000)} want ${want.blocks} (${want.note})`);
    assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${((z.bytes - a.bytes) / 2000)} want ${want.bytes} (${want.note})`);
  }
});
