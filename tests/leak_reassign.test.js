// A local that is assigned in its own block: what the replaced value costs per iteration. Fixtures
// live in tests/leak-reassign/.
//
// The rule these rows pin is the one this backend used to get wrong. `markFreeLets` refuses any
// `let` that is assigned in its block, because an assigned-to local's value at scope end is not the
// value it was bound to - and the free at scope end is keyed on the binding. What that refusal left
// out is the other end: the value the assignment replaced. It was owned by the local, nothing else
// had seen it, and the store overwrote the slot without freeing it, so every iteration leaked the
// block the local had been holding. The rows below are that leak, measured, on three shapes that
// produce the value differently, plus two controls.
//
// The controls are not decoration. var_scalar has one int64 field and no array, so it says the
// record is about ownership and not about aggregates. let_lit is the block-scoped local that was
// already owned and already freed; it must not move, or the change reached into the path that
// already worked.
//
// The measurement is the live-block counter, not a count of free calls in the IR: with the store's
// free removed, var_lit, var_call and var_read_after each add exactly 2.00 blocks / 80.00 B per
// iteration and the rest do not move, which is the negative control this file was committed with.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-reassign');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and the message says what it is for.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the reassignment free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the reassignment free and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-reassign-')); dirs.push(d); return d; };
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
  // A non-zero exit here is a double free, not a slow program: the replaced value was still
  // reachable from somewhere else, and the fix freed it anyway.
  assert.equal(r.status, 0, `${name} exited ${r.status}: the store freed a block something else still owns: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: [a.out, b.out] };
}

test('the value an assignment replaces is freed, on all three shapes that produce one', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  // Every row carries its expected output as well as its count, at both n. A block count cannot
  // tell a correct free from an incorrect one: a free of the wrong block removes a leak from the
  // counter and changes the answer, so a suite that only counts would report that as progress. The
  // outputs are the interpreter's, which is the semantics of record, and they are what the program
  // is for.
  const expected = {
    var_lit: { blocks: 0, bytes: 0, out: ['16000.0', '32000.0'] },        // the stored value is a struct literal
    var_call: { blocks: 0, bytes: 0, out: ['16000.0', '32000.0'] },       // the stored value is a call result
    var_read_after: { blocks: 0, bytes: 0, out: ['8.0', '8.0'] },         // assigned in the loop, read after it
    var_scalar: { blocks: 0, bytes: 0, out: ['16000', '32000'] },         // one int64 field: ownership, not aggregates
    let_lit: { blocks: 0, bytes: 0, out: ['16000.0', '32000.0'] },        // control: already owned and already freed
    // The string half of the same rule. The declaration's value is a literal, so nothing frees it;
    // what leaks without the fix is the block each store replaces, and for the loop-local shape the
    // block the binding still holds when it dies. Measured at 1.00 blocks / 4.80 B an iteration on
    // a tree without the store's free, on all three.
    str_var_lit: { blocks: 0, bytes: 0, out: ['1999', '3999'] },

    // A WHOLE-STRUCT REASSIGNMENT FREED A STATIC FIELD AND ABORTED THE PROGRAM. `var b: Box = Box { s:
    // "z" }; b = Box { s: "y" };` died with munmap_chunk(): invalid pointer at 1f71fbc14: the
    // reassignment called emitStructFieldFrees with neither exitPath nor a flag map, so a `string`
    // field fell through to the unconditional free and the old value's field was a pointer into the
    // program's own bytes. The exit path asks the per-field flag for exactly this reason. The flags
    // are not created for a binding reassigned as a whole, so the fix passes exitPath and no map and
    // the string fields are SKIPPED - the conservative direction, because a missed free is a leak
    // with a number and a wrong free is an abort on a correct program.
    reassign_static_field: { blocks: 1, bytes: 8, out: ['done', 'done'] },
    // What the skip costs, measured rather than argued: the same reassignment over a HEAP string
    // leaves that block behind, 1.00 block / 8.00 B more than the tree that freed it. The follow-up
    // row is "the field flag is not maintained across whole-struct stores", which would let this
    // path free it again with the flag as its proof.
    reassign_heap_field: { blocks: 2, bytes: 14, out: ['done', 'done'] },
    // The new value's field is the old value's own block. At 09704179d the emitter copies that field
    // before the free when the source dies at the store, so the ANSWER here is already right and this
    // row does not go red on it - I checked, and the earlier wrong-answer observation came from a
    // different shape at 1f71fbc14, not from this fixture. What the row pins is that the copy stays
    // (the output assertion) and what the reassignment free costs (the block count).
    reassign_same_field: { blocks: 2, bytes: 14, out: ['done', 'done'] },
    str_var_call: { blocks: 0, bytes: 0, out: ['1999', '3999'] },
    str_loop_var_lit: { blocks: 0, bytes: 0, out: ['6890', '14890'] },
    // The row the exit path got wrong: the slot holds the caller's parameter when the function
    // returns, so it owns nothing there. Without the flag check the exit-free releases the caller's
    // block - an abort under glibc, a wrong answer anywhere else.
    str_param_store: { blocks: 0, bytes: 0, out: ['2000', '4000'] },
  };
  // A fixture with no row here runs nowhere and proves nothing - the same defect as a row that
  // cannot fail. This suite refuses to be silent about a file it does not check.
  const onDisk = readdirSync(fixtures).filter((f) => f.endsWith('.ruu')).map((f) => f.slice(0, -4)).sort();
  const inTable = Object.keys(expected).sort();
  assert.deepEqual(inTable, onDisk, `the rows and the fixtures disagree: table ${JSON.stringify(inTable)}, files ${JSON.stringify(onDisk)}`);
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
    assert.deepEqual(got.out, want.out, `${name}: printed ${JSON.stringify(got.out)} want ${JSON.stringify(want.out)} - a free of the wrong block shows up here first`);
  }
});

