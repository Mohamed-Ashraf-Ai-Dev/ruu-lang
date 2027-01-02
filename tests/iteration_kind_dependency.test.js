// The guard on the lowering's last `iterKind` arm. `compiler/ir/lower.js` answers "what does this
// loop walk" with range | array | vec, and its final arm defaults anything else to 'vec'. That arm is
// unreachable from a well-typed program because the checker refuses every type it cannot answer for
// with E0214 (compiler/semantic/checker.js:1876). The lowering cannot raise a located diagnostic, so
// the dependency is pinned from outside: relax E0214 - a char loop over a string, a bytes loop, a
// Map's pairs - and one of these cases reds, pointing at the site that has to change with it. A red
// here is not a broken test; it is the second edit the relaxation needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dirs = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'ruu-iterkind-')); dirs.push(d); return d; }
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const SHAPES = [
  { name: 'an integer', src: 'fn main() { for x in 5 { print(to_string(x)); } }' },
  { name: 'a tuple', src: 'fn main() { for x in (1, 2) { print(to_string(x)); } }' },
  { name: 'a Map', src: 'fn main() { var m = collections::map_new(); m = collections::map_set(m, "a", 1); for kv in m { print(to_string(1)); } }' },
  { name: 'a string', src: 'fn main() { let s = "hi"; for ch in s { print(ch); } }' },
];

function run(args, dir) {
  return spawnSync(process.execPath, args, { encoding: 'utf8', cwd: dir });
}

// The one type that HAS been added since the catch-all was written, and the reason the dependency is
// a two-place edit: bytes is accepted by the checker (checker.js:1877) and named by the lowering in
// the same change, so it never reaches the last arm. Pin the result, not the arm: 104 and 105 are the
// two bytes of "hi", which is what walking a bytes value means.
test('a bytes loop walks the bytes on every surface', () => {
  const dir = tempDir();
  const p = join(dir, 'main.ruu');
  writeFileSync(p, 'fn main() { let b: bytes = binary::from_utf8("hi"); for x in b { print(to_string(x)); } }');
  const outs = [];
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  assert.equal(interp.status, 0, 'the interpreter refused the bytes loop: ' + interp.stderr);
  outs.push(['interpreter', interp.stdout.trim()]);
  for (const b of ['js', 'llvm', 'wasm']) {
    if (!getBackend(b).available().ok) continue;
    const out = join(dir, 'out-' + b);
    const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, '--backend=' + b, '--out=' + out], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${b} refused the bytes loop: ` + r.stderr);
    const run = b === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : b === 'js' ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${b} artifact failed: ` + run.stderr);
    outs.push([b, run.stdout.trim()]);
  }
  for (const [name, got] of outs) assert.equal(got, '104\n105', `${name} printed ${JSON.stringify(got)}`);
});

for (const shape of SHAPES) {
  test(`E0214 refuses a loop over ${shape.name} on every surface`, () => {
    const dir = tempDir();
    const p = join(dir, 'main.ruu');
    writeFileSync(p, shape.src);
    const surfaces = [['interpreter', ['bin/ruu.js', 'run', p]]];
    for (const b of ['js', 'llvm', 'wasm']) surfaces.push([b, ['bin/ruu.js', 'build', p, '--backend=' + b, '--out=' + join(dir, 'out-' + b)]]);
    for (const [name, args] of surfaces) {
      if (name !== 'interpreter' && !getBackend(name).available().ok) continue;
      const r = run(args, process.cwd());
      assert.equal(r.status, 1, `${name} accepted the program: ` + r.stdout + r.stderr);
      const line = (r.stderr + r.stdout).split('\n').find((l) => l.includes('E0214')) ?? '';
      assert.match(line, /main\.ruu:\d+:\d+: error\[E0214\]/, `${name} refusal is not located: ` + r.stderr + r.stdout);
    }
  });
}
