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
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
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
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, outSmall: a.out, outBig: b.out };
}

// THE VALUE, NOT ONLY THE SLOPE. Every number above would be satisfied by a compiler that freed the
// block while something still read it - that is exactly how the leak number improved on #88 while
// the program printed garbage - so each row's own answer is asserted too. Four fixtures accumulate
// once per iteration and print the total, so the answer must GROW with the loop: the same total at
// 4,000 iterations as at 2,000 means the loop stopped doing its work. var_read_after is the one
// fixture that prints a single element rather than a total (c.v[7], the value the reassigned store
// left in the Vec), so it is asserted against that element instead - 8.0 at both sizes, which is the
// value the fixture builds, and a change there is a semantic change a person has to declare.
const CONSTANT_ANSWERS = { var_read_after: '8.0' };
function valueGrows(name, small, big) {
  const want = CONSTANT_ANSWERS[name];
  if (want !== undefined) {
    assert.equal(small, want, `${name}: printed ${JSON.stringify(small)} at 2,000 iterations, and this row prints the element it built: want ${want}`);
    assert.equal(big, want, `${name}: printed ${JSON.stringify(big)} at 4,000 iterations, want ${want}`);
    return;
  }
  const a = Number(small), b = Number(big);
  assert.ok(small !== '' && Number.isFinite(a) && Number.isFinite(b), `${name}: printed ${JSON.stringify(small)} at 2,000 and ${JSON.stringify(big)} at 4,000, and that is not a number the loop accumulated`);
  // NOT ZERO, and this is not decoration: the first version of this rule accepted 0 at both sizes,
  // because 0 === 2 * 0. A fixture that printed a constant zero passed it - the mutation that made
  // var_lit print "0" went green, which is how the hole was found. Every accumulator here counts
  // something, so a zero total means the loop did nothing.
  assert.ok(a > 0, `${name}: printed 0 at 2,000 iterations, and this row accumulates once per iteration`);
  assert.equal(b, 2 * a, `${name}: printed ${b} at 4,000 iterations and ${a} at 2,000, so the value does not grow with the loop`);
}

test('the value an assignment replaces is freed, on all three shapes that produce one', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  const expected = {
    var_lit: { blocks: 0, bytes: 0 },        // the stored value is a struct literal
    var_call: { blocks: 0, bytes: 0 },       // the stored value is a call result
    var_read_after: { blocks: 0, bytes: 0 }, // assigned in the loop, read after it
    var_scalar: { blocks: 0, bytes: 0 },     // one int64 field: ownership, not aggregates
    let_lit: { blocks: 0, bytes: 0 },        // control: already owned and already freed
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
    valueGrows(name, got.outSmall, got.outBig);
  }
});
