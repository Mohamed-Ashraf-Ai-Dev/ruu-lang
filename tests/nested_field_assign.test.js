// The assignment form of a nested owned field: `x = v[0].inner` inside a loop, where x is an existing
// binding and the value is a nested owned field read out of a Vec element. It is not a clone and does
// not take the binding-registration path that b1468c8e fixed.
//
// This row exists because the numbers the board carried for this shape - 3.00 and 9.00 - came from
// two different fixtures, one of them with no base-compiler number and no before/after. So the row
// asserts the PRINTED VALUE at two sizes (a free of the wrong block changes the answer, which a count
// cannot see) and the count the one program reads today: 1.00 block / 8.00 B a call on 260fbb07.
// It is a declared LEAK and it stays one until part (iii) - the assigned local never freeing its
// final value at exit - lands, at which point this row moves with its reason, not silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-nested-assign-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the assignment form of a nested owned field prints its value and costs what one program says', { skip: !ZIG && 'RUU_ZIG is unset', timeout: 300000 }, () => {
  const so = join(dir, 'mtrack.so');
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/nested_assign/nested_field_assign.ruu'), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const at = (n) => {
    const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, `n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${n}: no counter line: ${r.stderr}`);
    // The answer is the assertion a count cannot make: four bytes of "seed" per iteration, and the
    // final value still readable after the loop, which is what a free of the stored block breaks.
    assert.equal(r.stdout.trim(), `done ${n} ${4 * n} seed`, `n=${n}: the printed value changed, so a block was freed that the answer still reads`);
    return { blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = at(2000), c = at(4000);
  const blocksPer = (c.blocks - a.blocks) / 2000, bytesPer = (c.bytes - a.bytes) / 2000;
  assert.equal(blocksPer, 1, `the assignment form costs ${blocksPer} blocks a call, not the 1.00 this row declares on 260fbb07: if part (iii) landed, move the row with its reason`);
  assert.equal(bytesPer, 8, `the same shape costs ${bytesPer} B a call, not the 8.00 this row declares`);
});
