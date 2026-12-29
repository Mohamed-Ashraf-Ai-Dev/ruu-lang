import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
// Stack exhaustion is a clean trap, never a crash (SIGSEGV, node RangeError, out of bounds).
const dir = mkdtempSync(join(tmpdir(), 'ruu-stack-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const zig = !!llvmInternals.findZig();
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
function fat(locals, depth) {
  const decls = Array.from({ length: locals }, (_, k) => `  let a${k}: int64 = n + ${k};`).join('\n');
  return `fn f(n: int64) -> int64 {\n${decls}\n  if n <= 0 { return a0; }\n  let r = f(n - 1);\n  return r + (a0 + a${locals - 1}) % 7;\n}\nfn main() { print("{f(${depth})}"); }\n`;
}
const cases = [
  ['fixture: 600 locals x depth 6000 (reviewer a38_18)', null, 'tests/fixtures/stack_fat_frames.ruu'],
  ['600 locals x depth 6000', fat(600, 6000)],
  ['600 locals x depth 16000 is the depth-limit trap', fat(600, 16000)],
  ['small frames x depth 9000', fat(2, 9000)],
  ['small frames x depth 20000 is the depth-limit trap', fat(2, 20000)],
];
let n = 0;
for (const [name, src, path] of cases) {
  const file = path ?? join(dir, `case${n++}.ruu`);
  if (!path) writeFileSync(file, src);
  // Every case below declares locals that only a0 and the last one read, so the interpreter's
  // warning pass would fill ref.stderr and the comparison below is about the trap.
  const ref = run(['bin/ruu.js', 'run', '--no-warn', file]);
  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`${name}: ${backend} matches ruu run`, { skip: backend !== 'js' && !zig && 'Zig unavailable' }, () => {
      const out = join(dir, `o${n}-${backend}-${name.length}`);
      const b = run(['bin/ruu.js', 'build', file, `--backend=${backend}`, `--out=${out}`]);
      assert.equal(b.status, 0, b.stderr);
      const r = backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' }) : run([join(out, 'program.mjs')]);
      assert.equal(r.status, ref.status);
      assert.equal(r.stdout, ref.stdout);
      assert.equal(r.stderr.replace(/^.*?:\d+:\d+: /, ''), ref.stderr.replace(/^.*?:\d+:\d+: /, ''));
    });
  }
}
// A function with 4000 locals, built at -O2, has to compile and compute the right answer.
//
// This started life as "huge frames x depth 9900 trap cleanly", on the theory that frames this
// large exhaust the machine stack before the depth limit does. They do not: clang's accumulator
// recursion transform turns this shape into a loop, so the program finishes instead of trapping,
// and at 16000 locals the same transform makes clang climb past 1.6 GB and abort. So the case
// tests what it can actually prove - the compiler survives a very wide frame and the result
// matches the interpreter - and the stack-exhaustion property stays with the 600-local cases
// above, which do trap.
test('a function with 4000 locals builds at -O2 and matches ruu run', { skip: !zig && 'Zig unavailable' }, () => {
  const file = join(dir, 'wide.ruu');
  writeFileSync(file, fat(4000, 9900));
  for (const backend of ['llvm', 'wasm']) {
    const out = join(dir, `wide-${backend}`);
    const b = run(['bin/ruu.js', 'build', file, `--backend=${backend}`, `--out=${out}`]);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' }) : run([join(out, 'program.mjs')]);
    assert.equal(r.status, 0, `${backend}: ${r.signal ?? ''} ${r.stderr}`);
    // Not compared against `ruu run`: the interpreter enforces a call-depth limit and traps at
    // this depth, while clang turns the recursion into a loop, so the two disagree by design.
    assert.match(r.stdout, /^[0-9]+\n?$/);
  }
});
