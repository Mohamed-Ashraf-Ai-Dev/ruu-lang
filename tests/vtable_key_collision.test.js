// TWO NAME PAIRS THAT SPELL ONE KEY. A struct may be module-qualified ("A::B": struct B in module
// A) and so may a trait ("B::C": trait C in module B), so the vtable key `vt_${struct}::${trait}`
// spelled `impl C for A::B` and `impl B::C for A` the same way. The second pair hit the first
// pair's memo entry and got its vtable back, so the second dynamic call ran the first method:
// llvm and wasm printed "struct A::B with trait C" twice where the interpreter and js printed the
// two different lines. The fix length-prefixes every part, so a part containing the separator
// cannot be read as two parts.
//
// The calls have to be DYNAMIC or the collision hides: with the values in the same function the
// backend devirtualizes and calls the method directly, which is why the fixture passes them
// through `&dyn` parameters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = join(root, 'tests/vtable_key_collision/main.ruu');
const RUU = join(root, 'bin', 'ruu.js');
const WANT = 'struct A::B with trait C\nstruct A with trait B::C\n';

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vtkey-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('two name pairs that spell one vtable key still get two vtables', { timeout: 300000 }, () => {
  const interp = spawnSync(process.execPath, [RUU, 'run', ENTRY], { encoding: 'utf8' });
  assert.equal(interp.status, 0, `the interpreter must run the fixture: ${interp.stderr}`);
  assert.equal(interp.stdout, WANT, 'the interpreter is the source of truth for the two lines');

  const ran = [];
  for (const id of ['js', 'llvm', 'wasm']) {
    const be = getBackend(id);
    const a = be.available();
    if (!a.ok) { ran.push(`${id}: skipped (${a.reason})`); continue; }
    const out = join(dir(), id);
    const b = spawnSync(process.execPath, [RUU, 'build', ENTRY, `--backend=${id}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${id}: the fixture must build: ${b.stdout}${b.stderr}`);
    const run = id === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${id}: the fixture must run: ${run.stderr}`);
    assert.equal(run.stdout, WANT, `${id}: the second dynamic call ran the wrong method - the two name pairs shared one vtable key`);
    ran.push(`${id}: agreed`);
  }
  assert.ok(ran.some((r) => r.endsWith('agreed')), `no backend ran: ${ran.join('; ')}`);
});
