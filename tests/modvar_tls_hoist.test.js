// A module var is a thread-local global, so a load or store written through the global's own address
// re-runs the TLS lookup. The address is now resolved once per function and reused: this test pins
// that every load goes through the hoisted pointer, that the number of resolutions follows the
// functions that touch the var, and that the program prints what the js backend prints on the same
// source. Against the parent commit the IR has no resolution at all, so the first two fail there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/modvar-tls-hoist');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-modvar-tls-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function buildLlvm(name) {
  const d = tempDir();
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stdout}${r.stderr}`);
  return { ir: readFileSync(join(out, 'program.ll'), 'utf8'), out: r.stdout };
}

function runJs(name) {
  const out = join(tempDir(), 'js');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} js build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${name} js run: ${r.stdout}${r.stderr}`);
  return r.stdout;
}

const count = (s, sub) => s.split(sub).length - 1;

// WHERE the resolution sits, not how many there are. A count is satisfied by resolving at the first
// access inside whatever block that happens to be, and that is the bug this file missed: on the head
// that failed, closure.ruu counted 2 and passed while the same shape with a store in the loop and a
// read after it did not compile. The entry block is blocks[0] of a function, so every thread-local
// address call has to appear before the second block's label.
function misplaced(ir) {
  const bad = [];
  const fns = ir.split(/^define /m).slice(1);
  for (const fn of fns) {
    const name = /@([\w.$]+)\(/.exec(fn)?.[1] ?? '?';
    const lines = fn.split('\n');
    // labels counts LABELS SEEN, so the entry block is 1 and not 0: the first version of this check
    // compared against 0 and reported every correctly placed resolution as misplaced, which is a
    // comparator failing in the direction of noise rather than of passing.
    let labels = 0;
    for (const line of lines) {
      if (/^[A-Za-z0-9._$]+:$/.test(line)) { labels += 1; continue; }
      if (line.includes('call ptr @llvm.threadlocal.address')) {
        if (labels > 1) bad.push(`${name}: resolved in block ${labels} (${line.trim()})`);
      }
    }
  }
  return bad;
}

test('a module var is read through an address resolved once per function', { timeout: 900000 }, () => {
  // gcount.ruu: bump() and main() both touch gcount, so two resolutions and no load through the global.
  const a = buildLlvm('gcount');
  assert.equal(count(a.ir, 'call ptr @llvm.threadlocal.address.p0(ptr @ruug_gcount)'), 2,
    'gcount.ruu: one resolution per function that touches the module var (2: bump and main)');
  assert.equal(count(a.ir, '= load i64, ptr @ruug_gcount'), 0,
    'gcount.ruu: a load still reads through the global address, so the lookup is back on the hot path');
  // The same source through the js backend: the answer must not change with the access path.
  assert.equal(a.out, runJs('gcount'), 'gcount.ruu: llvm and js disagree on the same source');
  assert.equal(a.out.trim(), '3000000\n3000000', 'gcount.ruu: 3,000,000 increments of a module var');

  // read_only.ruu: one function, so the count follows the functions rather than the fixture above.
  const b = buildLlvm('read_only');
  assert.equal(count(b.ir, 'call ptr @llvm.threadlocal.address.p0(ptr @ruug_gcount)'), 1,
    'read_only.ruu: one resolution for the one function that touches the module var');
  assert.equal(b.out, runJs('read_only'), 'read_only.ruu: llvm and js disagree on the same source');
  assert.equal(b.out.trim(), '5', 'read_only.ruu: the module var keeps its initializer');

  // closure.ruu: the module var is touched only from inside a closure body, called in a loop 2,000
  // times. The closure body is its own function, so the resolution count is one per function that
  // touches the var and not one per access: two in the module, not two thousand.
  const c = buildLlvm('closure');
  assert.equal(count(c.ir, 'call ptr @llvm.threadlocal.address.p0(ptr @ruug_gcount)'), 2,
    'closure.ruu: two resolutions in the module for a closure called 2,000 times');
  assert.equal(c.out, runJs('closure'), 'closure.ruu: llvm and js disagree on the same source');
  assert.equal(c.out.trim(), '2001000\n2000', 'closure.ruu: 2,000 increments of a module var from a closure');

  // loop_body.ruu: the module var is read and written directly in a while body, 2,000 times inside
  // spin(), and read again in main(). Two functions, so two resolutions of each global: not 2,000,
  // and not zero. Both assertions are needed. Compiling and running proves the address dominates
  // its uses; the count proves the fix did not buy that by resolving inside the loop.
  // buildLlvm asserts the build status and the run status before it returns, so reaching the next
  // line is the proof that the loop-body program compiles and runs.
  const d = buildLlvm('loop_body');
  assert.equal(count(d.ir, 'call ptr @llvm.threadlocal.address.p0(ptr @ruug_gcount)'), 2,
    'loop_body.ruu: one resolution per function that touches the var (2: spin and main)');
  assert.equal(count(d.ir, 'call ptr @llvm.threadlocal.address.p0(ptr @ruug_gcount_ready)'), 2,
    'loop_body.ruu: the _ready flag is resolved once per function too, not once per iteration');
  assert.equal(d.out, runJs('loop_body'), 'loop_body.ruu: llvm and js disagree on the same source');
  assert.equal(d.out.trim(), '2000\n2000', 'loop_body.ruu: 2,000 increments from inside a loop body');

  // closure_store.ruu: a module var stored inside a loop body and read after it, inside a closure.
  // This is the fixture the count above could not replace: on 07ff986b the build fails outright, so
  // reaching the next line is the red-before, and the placement check is what says the fix resolved
  // in the entry block rather than inside the loop.
  const e = buildLlvm('closure_store');
  assert.equal(e.out, runJs('closure_store'), 'closure_store.ruu: llvm and js disagree on the same source');
  assert.equal(e.out.trim(), '1:static-keep:1', 'closure_store.ruu: the module var read after the loop');
  assert.deepEqual(misplaced(e.ir), [], 'closure_store.ruu: a resolution outside the entry block');

  // Every fixture, not only the new one: the placement rule is what the previous proof lacked, so it
  // is asserted over the whole set and cannot be satisfied by a count.
  for (const name of ['gcount', 'read_only', 'closure', 'loop_body']) {
    assert.deepEqual(misplaced(buildLlvm(name).ir), [], `${name}: a resolution outside the entry block`);
  }
});
