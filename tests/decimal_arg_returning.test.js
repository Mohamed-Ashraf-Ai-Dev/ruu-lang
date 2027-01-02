// A COMPUTED DECIMAL IN ARGUMENT POSITION IS FREED ONCE THE NATIVE HAS READ IT - except when the
// callee is one of the three natives that hand back the argument itself. DECIMAL_ARG_RETURNING
// (llvm.js:3312) is that exclusion, and until this file existed nothing enforced it: delete
// 'math::abs_decimal' from the set and every test in the suite still passed.
//
// THE ASSERTIONS HERE ARE PRINTED VALUES, and that is deliberate rather than lazy. All three of the
// cheaper witnesses are blind to this shape, measured on 9d36ed33 with the exclusion deleted:
//   - the program exits 0, so an exit-code assertion passes;
//   - a live-block count reads 2,007 blocks / 84,226 B, which is a plausible number;
//   - the freed-page shim (/tmp/mp.so) reports fires=0, because the loop's own allocations reuse the
//     block before decimal_format reads it.
// The value is what moves: d=[3.75] against d=[-1632042062071515594581941742189379092.48], and 8,000
// characters against 78,000 at n=2000. An exclusion whose only witness is a printed value needs a
// test that asserts the printed value, or it is unenforced no matter how carefully it is reasoned.
//
// WHAT THIS FILE DOES NOT CLAIM: on a tree without the argument box at all (main f454d766) both
// programs also print the right value, because nothing frees the argument there. This test guards the
// exclusion on a tree that has the box; whether the box is present is the branch's business, not this
// file's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/decimal_arg_returning');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-decarg-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// The shape this file exists for, spelled out so the test cannot quietly stop exercising it: a CALL
// to abs_decimal, whose argument is a CALL to a block native. If someone rewrites the fixture to a
// literal, the exclusion stops being tested and this assertion says so.
const SHAPE = 'math::abs_decimal(math::decimal_mul(';

const run = (name) => {
  const raw = readFileSync(join(FIX, `${name}.ruu`), 'utf8');
  assert.ok(raw.includes(SHAPE), `${name}: the fixture no longer computes its argument (${SHAPE} is gone), so this test no longer reaches DECIMAL_ARG_RETURNING`);
  const d = dir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: build failed: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};

test('abs_decimal on a computed value hands back the block it was given: the formatted value is the value', () => {
  assert.equal(run('absarg_value'), 'd=[3.75]',
    'the argument box freed the block abs_decimal returned - delete check: with DECIMAL_ARG_RETURNING intact this reads d=[3.75]');
});

test('2,000 passes of the same shape read 4 characters each, not 39', () => {
  assert.equal(run('absarg_loop'), 'done 8000',
    'the loop is reading a freed block: 8,000 characters means 4 a pass (correct), 78,000 means 39 a pass (the block was reused)');
});
