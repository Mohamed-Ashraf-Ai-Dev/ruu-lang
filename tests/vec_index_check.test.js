// A Vec index must cost a COMPARE on the hot path, with the runtime call only on the trap path.
//
// This row was closed as a code-reading artifact: an interposer over ruu_rt_check_index showed zero
// executions in a loop that indexes a Vec 200 times, and the IR says why -
//
//   %t38 = icmp ult i64 %t37, %t30
//   br i1 %t38, label %idx.ok15, label %idx.trap14
//   idx.trap14:
//   call i64 @ruu_rt_check_index(...)
//   br label %idx.ok15
//
// - the call is in a cold block that only runs when the index is out of bounds. "One call per Vec
// index" was a claim about a relocation, not about a program anyone ran, and the register-pressure
// argument that makes a call-in-a-loop expensive does not reach an icmp.
//
// A row that closes because the code is right has to leave behind the thing that notices when the code
// stops being right, so this test asserts the shape rather than the count: the check call must sit in a
// block named for the trap, that block must be entered by a conditional branch, and the program must
// still index and produce the right answer. Move the trap onto the hot path and this fails.
//
// The fixture uses a loop whose bound the compiler cannot see (counting DOWN from len-1 with
// `while k > 0`), because a loop with an obvious bound can be optimised into something that never
// indexes at all - the first measurement run used one and it would have passed for that reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
if (!ZIG) {
  // Not a skip: a skipped test exits 0, and a green suite with the guard absent is the failure this
  // file exists to prevent.
  throw new Error('the Vec index guard needs RUU_ZIG (the zig compiler); it is unset');
}

const N = 200;
const SRC = `
fn main() {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < ${N} {
    v.push(i);
    i += 1;
  }
  var sum: int64 = 0;
  var k: uint64 = ${N - 1};
  while k > 0 {
    sum = sum + v[k];
    k -= 1;
  }
  print(to_string(sum));
}
`;

const dir = mkdtempSync(join(tmpdir(), 'ruu-idxguard-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const build = () => {
  const file = join(dir, 'idx.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--emit-ir', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  return { out, ir: readFileSync(join(out, 'program.ll'), 'utf8') };
};

test('a Vec index compares on the hot path and calls the runtime only on the trap path', () => {
  const { out, ir } = build();

  const CALL = 'call i64 @ruu_rt_check_index';
  const calls = ir.split(CALL).length - 1;
  assert.ok(calls >= 1, 'no bounds check was emitted at all: the fixture must exercise the check');

  // Every check call must sit inside a block named for the trap.
  let from = 0;
  for (let n = 0; n < calls; n++) {
    const at = ir.indexOf(CALL, from);
    from = at + CALL.length;
    const before = ir.slice(0, at);
    const labels = [...before.matchAll(/^([A-Za-z0-9_.$]+):$/gm)];
    assert.ok(labels.length, 'the check call is not inside a labelled block');
    const label = labels[labels.length - 1][1];
    assert.match(label, /trap/, `the bounds-check call is in block '${label}', which is not a trap block: the check is on the hot path`);

    // That block must be entered by a conditional branch, not fallen into or branched to unconditionally.
    const blockAt = before.lastIndexOf(`${label}:`);
    const pred = ir.slice(0, blockAt);
    const conds = [...pred.matchAll(/br i1 [^\n]*label %([A-Za-z0-9_.$]+), label %([A-Za-z0-9_.$]+)/g)];
    assert.ok(conds.length, `block '${label}' is not preceded by a conditional branch`);
    const last = conds[conds.length - 1];
    assert.ok(last[1] === label || last[2] === label, `block '${label}' is not a target of the conditional branch before it`);

    // The compare itself must be on the hot path, or there is nothing cheap about this check.
    assert.match(pred, /icmp u?lt i64/, 'no compare precedes the trap block: the bounds check is not an inline compare');
  }
});

test('the program still indexes, and the answer is the one the loop computes', () => {
  const { out } = build();
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const want = (N - 1) * N / 2; // 0 + 1 + ... + (N-1)
  assert.equal(r.stdout.trim(), String(want), 'the indexed sum is wrong: the check passing does not mean the index did');
});
