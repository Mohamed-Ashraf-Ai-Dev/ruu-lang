// A CALLEE THAT BUILDS AN ENUM HANDS THE CALLER THE BOX IT BUILT. The binding took a CLONE of it
// instead, so the callee's box was named by nothing: measured on this tree at 1.00 block an iteration
// on both shapes - 8 B for a unit variant, 16 B for a payload - with the binding's own free firing
// correctly on the copy. That is the same defect the unit-variant fix removed one site over, and the
// two are one rule: a construction is fresh, so nothing between the allocation and the binding may
// copy it.
//
// THE PROOF IS ABOUT THE CALLEE'S EXITS, NOT ABOUT THE RETURN PATH. `returnsOnlyEnumConstruction`
// answers yes only when every exit is `E::A` or `E::A(x)` for this enum. Everything else keeps the
// clone, because a callee that hands a parameter back may be handing back a block the CALLER still
// owns, and taking it would free a block its owner holds. `passthroughParamReturn` cannot stand in
// for that: it answers null for `fn pass(e: E) -> E { return e; }`, so a loose predicate reads
// "not a passthrough" out of a proof that never considered the question. The passthrough fixture below
// is the control that catches exactly that: with the loose predicate it went flat and the free that
// made it flat was of a block nothing else in that fixture owned - one shape away from a double free.
//
// THE READ-BACK IS LOAD-BEARING, not decoration. Every run here goes through MALLOC_PERTURB_=170, so a
// block freed while still owned reads as garbage and the printed sum stops matching. A count proves a
// block was freed and says nothing about whether the value survived; the payload fixture's `acc` is
// the only thing in this file that can tell those two apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const fixtures = join(root, 'tests/return-binding-enum');
const dir = mkdtempSync(join(tmpdir(), 'retbind-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function build(name) {
  const out = join(dir, name);
  const b = spawnSync(process.execPath,
    [join(root, 'bin/ruu.js'), 'build', '--cap=args', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`],
    { encoding: 'utf8' });
  assert.equal(b.status, 0, `build of ${name} failed:\n${b.stderr}`);
  return { ir: readFileSync(join(out, 'program.ll'), 'utf8'), bin: join(out, 'program') };
}

function mainBody(ir) {
  const start = ir.indexOf('@ruuf_main(');
  assert.ok(start > 0, 'no ruuf_main in the module');
  return ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
}

// A run that ran: exit status checked before the output, and the output matched exactly. A fixture
// that exits non-zero before its loop, or prints nothing, is the failure mode that looks like a flat
// row on a counter.
function run(bin, n, acc) {
  const r = spawnSync(bin, [String(n)], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '170' },
  });
  assert.equal(r.status, 0, `the program exited ${r.status} at n=${n}: ${r.stderr}`);
  assert.match(r.stdout, new RegExp(`^acc ${acc}$`, 'm'), `at n=${n} it printed ${JSON.stringify(r.stdout)}`);
}

test('a unit variant built by the callee is TAKEN, not copied', { timeout: 300000 }, () => {
  const { ir, bin } = build('owned_unit');
  const body = mainBody(ir);
  assert.doesNotMatch(body, /clone_enum/, `the binding still copies the box the callee built:\n${body}`);
  // The box is still freed: taking it is only correct because something releases it at block end.
  assert.match(body, /=\s*load ptr, ptr %\w+\n\s*call void @ruu_rt_free\(ptr/, `no block-end free of the binding:\n${body}`);
  run(bin, 200, 200);
  run(bin, 400, 400);
});

test('a payload variant built by the callee is taken, and the payload reads back', { timeout: 300000 }, () => {
  const { ir, bin } = build('owned_payload');
  const body = mainBody(ir);
  assert.doesNotMatch(body, /clone_enum/, `the binding still copies the box the callee built:\n${body}`);
  // The payload is read AFTER the callee's frame is gone, under a scribbling allocator.
  run(bin, 200, 19900);
  run(bin, 400, 79800);
});

test('a callee that returns its parameter is NOT taken: the copy stays', { timeout: 300000 }, () => {
  const { ir, bin } = build('passthrough');
  const body = mainBody(ir);
  // The predicate refuses this callee, so the binding still clones. If this assertion ever stops
  // holding, the rule has started taking blocks it has not proved, and the free that follows is a
  // free of a block the caller still owns.
  assert.match(body, /clone_enum/, `the binding took a block a passthrough callee handed back:\n${body}`);
  run(bin, 200, 200);
  run(bin, 400, 400);
});
