import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// `for x in xs` over a window parameter (`xs: [int64]`). The window's length is a value the caller
// passes, not a fact about the type, and two backends read it out of the type instead: llvm took the
// bound as 0, so the body never ran and sum printed 0 where the interpreter printed 3; js had no
// iterator for a window and threw before the first iteration. Both printed nothing about it - the
// llvm program exited 0. The indexed form is the control: it worked on all three backends before this
// fix, so a fix for the `for` form that moves the indexed one is the wrong fix.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const SUM = 'fn sum(xs: [int64]) -> int64 { var t: int64 = 0; for x in xs { t = t + x; } return t; }\n';
const SUMI = 'fn sumi(xs: [int64]) -> int64 { var t: int64 = 0; var i: uint64 = 0; while i < len(xs) { t = t + xs[i]; i = i + 1; } return t; }\n';
const MAIN = (call) => 'fn main() {\n  var v: Vec<int64> = Vec::new();\n  v.push(1);\n  v.push(2);\n'
  + `  print(to_string(${call}(v)));\n  let b: [int64; 3] = [4, 5, 6];\n  print(to_string(${call}(b)));\n}\n`;
// The `&mut` window: a fixed array and a Vec are both accepted by the interpreter, and llvm accepted
// only the Vec form - it refused `bump(&mut b)` on a fixed array with a message that lists arrays as
// acceptable while rejecting one, so the refusal was a missing branch and not a rule.
const MUT = 'fn bump(xs: &mut [int64]) { xs[0] = 99; }\n'
  + 'fn main() {\n  var b: [int64; 3] = [4, 5, 6];\n  bump(&mut b);\n  print(to_string(b[0]));\n'
  + '  var v: Vec<int64> = Vec::new();\n  v.push(1);\n  v.push(2);\n  bump(&mut v);\n  print(to_string(v[0]));\n}\n';
const PROGRAMS = {
  'for over a window parameter': { src: SUM + MAIN('sum'), out: '3\n15\n' },
  'indexing the same window (the control)': { src: SUMI + MAIN('sumi'), out: '3\n15\n' },
  'a mut window from a fixed array and from a Vec': { src: MUT, out: '99\n99\n' },
};

function run(tree, src, backend) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-win-'));
  try {
    writeFileSync(join(d, 'p.ruu'), src);
    if (!backend) return spawnSync(process.execPath, [BIN, 'run', join(d, 'p.ruu')], { encoding: 'utf8' });
    const b = spawnSync(process.execPath, [BIN, 'build', `--backend=${backend}`, join(d, 'p.ruu')], { encoding: 'utf8', cwd: d });
    assert.equal(b.status, 0, b.stderr);
    return backend === 'llvm'
      ? spawnSync(join(d, 'build', 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(d, 'build', 'program.mjs')], { encoding: 'utf8' });
  } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const [name, { src, out }] of Object.entries(PROGRAMS)) {
  test(`${name}: the interpreter answers what the source says`, () => {
    const ref = run(null, src, null);
    assert.equal(ref.stdout, out);
  });
  for (const id of ['js', 'llvm']) {
    const a = getBackend(id).available();
    test(`${name} agrees with the interpreter on ${id}`, a.ok ? {} : { skip: a.reason }, () => {
      const ref = run(null, src, null);
      const got = run(null, src, id);
      assert.equal(got.stdout, ref.stdout);
      assert.equal(got.status, ref.status);
    });
  }
}
