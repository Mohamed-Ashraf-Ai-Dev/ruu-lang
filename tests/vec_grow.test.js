import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// vec_grow frees the buffer it replaces. That is only safe if nobody holds a raw pointer into the
// old buffer across a push. The hazard programs push to a module Vec from inside the right-hand
// side of an assignment, a compound assignment, push, set, insert and a closure call, so a slot
// address taken before the right side would be written into freed memory. Output must equal the
// interpreter's on every backend (the verifier also runs them under malloc poisoning).
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const CASES = [
  ['push inside the right side of a store', "var G: Vec<int32> = Vec::new();\nstruct W { items: Vec<int32> }\nfn addg(n: int32) -> int32 { var i = 0; while i < n { G.push(i); i += 1; } 7 }\nfn main() {\n  G.push(1);\n  G[0] = addg(200);\n  print(to_string(G[0]) + \" \" + to_string(G.len()));\n  G[1] += addg(300);\n  print(to_string(G[1]) + \" \" + to_string(G.len()));\n  G.push(addg(500));\n  print(to_string(G[G.len() - 1]) + \" \" + to_string(G.len()));\n  G.set(0, addg(900));\n  G.insert(0, addg(1800));\n  print(to_string(G[0]) + \" \" + to_string(G.len()));\n  var k: Vec<int32> = Vec::new(); k.push(1);\n  let grow = || { var i = 0; while i < 300 { k.push(i); i += 1; } 5 };\n  k[0] = grow();\n  print(to_string(k[0]) + \" \" + to_string(k.len()));\n}\n", '7 201\n7 501\n7 1002\n7 3703\n5 301\n'],
  ['100 pushes per call, 100000 calls', "fn fill(n: int32) -> int32 {\n  var v: Vec<int32> = Vec::new();\n  var i = 0;\n  while i < 100 { v.push(i + n); i += 1; }\n  v[99] - v[0]\n}\nfn main() {\n  var t = 0; var k = 0;\n  while k < 100000 { t += fill(k % 5); k += 1; }\n  print(to_string(t));\n}\n", '9900000\n'],
];
for (const [name, src, expected] of CASES) {
  const file = join(tmp('ruu-grow-'), 'main.ruu');
  writeFileSync(file, src);
  test(`${name}: interpreter reference`, () => {
    const r = ruu('run', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected);
  });
  for (const be of ['llvm', 'wasm']) {
    const a = getBackend(be).available();
    test(`${name}: ${be} matches`, a.ok ? {} : { skip: a.reason }, () => {
      const out = join(tmp('ruu-grow-o-'), 'out');
      const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
      assert.equal(b.status, 0, b.stderr);
      const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
      assert.equal(run.stdout, expected);
    });
  }
}
