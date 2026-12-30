// THE OWNED FIELD OF A RETURNED STRUCT, and the proof that decides whether the caller may free it.
//
// The rule is main's site-2 rule (freshStructReturn plus onlyFieldReadsOrDroppedArg); what this test
// pins is the part of the callee proof that was refusing a callee it should accept. freshFieldValue's
// Call arm asks freshStructReturn - right for a struct-valued field and null for everything else - so
// `return P { s: mk(i) }` was refused, the caller cloned every returned struct, and neither the block
// nor its field was freed: 2.00 blocks / 13.00 B an iteration, with no assignment anywhere in the
// caller, so it was not the assign-to-local veto.
//
// THE DECISION IS ASSERTED, not inferred from the number: the compiler prints one [structfree] line
// per struct local under RUU_DBG_FIELD=1 with free=<bool> and the veto that refused it, and each row
// below checks that line as well as the slope.
//
// MUTATION, run by hand on this branch: the new clause forced true (any call in a string field counts
// as fresh).
//   ret_struct_take      1.00 / 5.00 -> unchanged (it was already accepted)
//   ret_struct_pass      2.00 / 13.00 -> 1.00 / 5.00   <- the callee hands back the CALLER's own
//                        string through `pass(p)`, so the caller's block is freed under a binding
//                        that still owns it. The wrong free the strict test exists to refuse.
//   ret_struct_borrowed  2.00 / 13.00 -> unchanged (a Path field, not a Call, so the clause does not
//                        see it; its refusal comes from freshFieldValue's own Path arm)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-ret-struct-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const digits = (n) => { let t = 0; for (let i = 0; i < n; i++) t += String(i).length; return t; };

const ROWS = [
  { f: 'ret_struct_take', name: 'p', free: true, blocksPer: 1, bytesPer: 5, ans: (n) => `done ${n} ${digits(n)}`,
    note: 'the callee builds the field with mk(i): the block is freed, and the 5.00 B left is the FIELD buffer, which is the shallow-free row' },
  { f: 'ret_struct_borrowed', name: 'p', free: false, blocksPer: 2, bytesPer: 13, ans: (n) => `done ${n} ${digits(n)}`,
    note: 'the field is the CALLER own string: refused, so the caller keeps the leak instead of freeing a block it does not own' },
  { f: 'ret_struct_vec', name: 'q', free: true, blocksPer: 0, bytesPer: 0, ans: (n) => `done ${n} ${n}`,
    note: 'a Vec<string> FIELD of a returned struct: 8.00 blocks / 101.00 B an iteration -> flat, because the field is judged by the Vec ownership proof and the store into the literal is counted as the hand-over' },
  { f: 'ret_struct_pass', name: 'q', free: false, blocksPer: 2, bytesPer: 13, ans: (n) => `done ${n} ${digits(n)}`,
    note: 'the field is a passthrough call that hands back the caller own block: refused, and the mutation that accepts it frees that block' },
];

test('a returned struct frees the block it built, and refuses a field it did not', { skip: !ZIG && 'RUU_ZIG is unset', timeout: 900000 }, () => {
  const so = join(dir, 'mtrack.so');
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);

  for (const row of ROWS) {
    const src = join(root, 'tests/returned-struct', `${row.f}.ruu`);
    const out = join(dir, row.f);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', '--cap=args', `--out=${out}`], {
      encoding: 'utf8', env: { ...process.env, RUU_DBG_FIELD: '1' },
    });
    assert.equal(b.status, 0, `${row.f} build: ${(b.stdout ?? '')}${(b.stderr ?? '')}`.split('\n').slice(0, 3).join(' '));
    const lines = (b.stderr ?? '').split('\n').filter((l) => l.includes('[structfree]') && l.includes(` ${row.name} `));
    assert.ok(lines.length > 0, `${row.f}: no [structfree] line for the returned struct binding (${row.note})`);
    assert.ok(lines.some((l) => l.includes(`free=${row.free}`)),
      `${row.f}: expected free=${row.free}, saw ${JSON.stringify(lines)} (${row.note})`);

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
