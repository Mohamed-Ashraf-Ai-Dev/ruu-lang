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
  const ref = run(['bin/ruu.js', 'run', file]);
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
// Frames so large that the machine stack runs out first: still the same trap text and exit 1.
test('huge frames x depth 9900 trap cleanly on llvm and wasm (never a signal or an out-of-bounds)', { skip: !zig && 'Zig unavailable' }, () => {
  const file = join(dir, 'huge.ruu');
  writeFileSync(file, fat(16000, 9900));
  for (const backend of ['llvm', 'wasm']) {
    const out = join(dir, `huge-${backend}`);
    const b = run(['bin/ruu.js', 'build', file, `--backend=${backend}`, `--out=${out}`]);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' }) : run([join(out, 'program.mjs')]);
    assert.equal(r.status, 1, `${backend}: ${r.signal ?? ''} ${r.stderr}`);
    assert.match(r.stderr, /runtime error \[stack\] call depth limit exceeded/);
    assert.equal(r.stdout, '');
  }
});
