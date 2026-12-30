// THE ARMED PATH, REACHED AND SHOWN TO BE LOAD-BEARING.
//
// The first fixtures written for this rule all accumulated with `acc += ...` in the same block, and
// VEC_DENY refuses any Assign in the block - so the arming never fired in them, on either tree, and
// every number measured on them was an UNARMED number. These fixtures keep the block free of
// assignments, and each one asserts the arming decision itself (RUU_DBG_ARM prints `ARMED <name>
// init=<kind> armed=<bool>` at the arming site) rather than only the number, because a flat counter
// is also what an unarmed shape reads.
//
// AND EACH HALF IS SHOWN TO BITE, by mutating the compiler and watching a reading move. Both
// mutations were run by hand on this branch; the numbers are here so the next reader can re-run them:
//
//   MUTATION A - the arming forced false at the arming site:
//     armed_local    flat  -> 1.00 block / 5.00 B an iteration   (the element the walk was freeing)
//     armed_param    flat  -> flat                               (its temporary is freed elsewhere)
//     armed_twice    1.00 / 5.00 -> 1.00 / 5.00                  (its leak is the local, not the slot)
//   MUTATION C - returnedVecStringElemsOwned forced true, so the return side arms on nothing:
//     armed_returned  flat  -> free(): double free detected   (its elements are static literals)
//     ret_vec_borrowed 1.00 / 5.00 -> flat                     (it frees the CALLER's block - the
//                                                               wrong free the strict proof exists
//                                                               to refuse; it does not abort here only
//                                                               because the caller's binding is vetoed)
//   MUTATION B - ownElemForSlot returns the value unchanged, so the store stops copying:
//     armed_param    flat  -> free(): double free detected
//     armed_twice    1.00 / 5.00 -> free(): double free detected
//     armed_local    flat  -> flat                               (its pushed value is fresh, no copy owed)
//
// So the two halves are load-bearing on different shapes, and neither mutation moves all of them:
// that is what "one rule with two halves" looks like when it is measured rather than asserted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-armed-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const ROWS = [
  { f: 'armed_local', armed: true, blocksPer: 0, bytesPer: 0, ans: (n) => `done ${n} ${n}`, note: 'a local string built in the callee and pushed once: the walk frees it, and forcing the arming off makes it 1.00 / 5.00' },
  { f: 'armed_param', armed: true, blocksPer: 0, bytesPer: 0, ans: (n) => `done ${n} ${n}`, note: 'a fresh call-result string pushed in the callee: armed and flat, but flat with the arming off too - its temporary is freed by the call-site rule' },
  { f: 'armed_twice', armed: true, blocksPer: 1, bytesPer: 5, ans: (n) => `done ${n} ${2 * n}`, note: 'the same local pushed twice: the store copies the second push, the walk frees both copies, and the 5.00 B left is the local itself' },
  { f: 'armed_returned', armed: false, blocksPer: 0, bytesPer: 0, ans: (n) => `done ${n} ${2 * n}`, note: 'a Vec RETURNED from a callee: not armed, because its own block never walked its slots, so its pushes never copied' },
  // THE RETURN SIDE: the ownership is decided in the CALLEE's body, while the elements are still the
  // callee's. A callee that walked its slots on the way out would free them and hand the caller a
  // buffer of dangling pointers, so the rule is a proof about the callee, not a free in it.
  { f: 'ret_vec_built', armed: true, blocksPer: 0, bytesPer: 0, ans: (n) => `done ${n} ${n}`, note: 'a callee returns a Vec<string> whose push was a block IT built (mk(i)): the caller arms on that proof and frees the element - was 1.00 block / 5.00 B an iteration' },
  { f: 'ret_vec_borrowed', armed: false, blocksPer: 1, bytesPer: 5, ans: (n) => `done ${n} ${n}`, note: 'THE BORROWED CASE: the callee pushes a string the CALLER owns and returns the Vec. Not armed - the caller keeps the leak rather than freeing a block it does not own, and forcing the proof true here is the mutation that double-frees armed_returned' },
];

test('the element free is armed where it should be, and the shape reaches it', { skip: !ZIG && 'RUU_ZIG is unset', timeout: 900000 }, () => {
  const so = join(dir, 'mtrack.so');
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);

  for (const row of ROWS) {
    const src = join(root, 'tests/vec-string-armed', `${row.f}.ruu`);
    const out = join(dir, row.f);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', '--cap=args', `--out=${out}`], {
      encoding: 'utf8', env: { ...process.env, RUU_DBG_ARM: '1' },
    });
    assert.equal(b.status, 0, `${row.f} build: ${(b.stdout ?? '')}${(b.stderr ?? '')}`.split('\n').slice(0, 3).join(' '));
    // THE ARMED DECISION IS ASSERTED, not inferred from the number.
    const lines = (b.stderr ?? '').split('\n').filter((l) => l.startsWith('ARMED '));
    assert.ok(lines.length > 0, `${row.f}: no ARMED line; the arming site was not reached (${row.note})`);
    assert.ok(lines.some((l) => l.endsWith(`armed=${row.armed}`)),
      `${row.f}: expected an ARMED line with armed=${row.armed}, saw ${JSON.stringify(lines)} (${row.note})`);

    const at = (n) => {
      const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
      assert.equal(r.status, 0, `${row.f} n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout.trim(), row.ans(n), `${row.f} n=${n}: the printed answer changed`);
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
      assert.ok(m, `${row.f} n=${n}: no counter line`);
      return { blocks: Number(m[1]), bytes: Number(m[2]) };
    };
    const a = at(2000), c = at(4000);
    assert.equal((c.blocks - a.blocks) / 2000, row.blocksPer, `${row.f}: blocks an iteration (${row.note})`);
    assert.equal((c.bytes - a.bytes) / 2000, row.bytesPer, `${row.f}: bytes an iteration (${row.note})`);
  }
});
