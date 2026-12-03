import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A for loop over a Vec or an array walks a copy: a push or a write in the body does not change what the loop sees (interpreter and js semantics).
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const PROGRAMS = {
  "push in a for body over a Vec": "fn main() {\n  var v: Vec<int32> = Vec::new();\n  v.push(1); v.push(2);\n  var n = 0;\n  for x in v {\n    v.push(x + 10);\n    n += 1;\n    if n > 20 { break; }\n  }\n  print(to_string(n));\n  print(to_string(v.len()));\n}\n",
  "writes in the body and a fixed array": "fn main() {\n  var v: Vec<int32> = Vec::new();\n  v.push(1); v.push(2); v.push(3);\n  for x in v {\n    v[2] = 99;\n    v[0] += 10;\n    print(to_string(x));\n  }\n  print(to_string(v[0] + v[2]));\n  var arr: [int32; 3] = [1, 2, 3];\n  for y in arr {\n    arr[2] = 50;\n    print(to_string(y));\n  }\n  var w: Vec<int32> = Vec::new();\n  w.push(5); w.push(6);\n  var s = 0;\n  for q in w { s += q; }\n  for q in w { w.push(q); if w.len() > 6 { break; } }\n  print(to_string(s));\n  print(to_string(w.len()));\n}\n"
};

function reference(src) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ref-'));
  try {
    writeFileSync(join(d, 'p.ruu'), src);
    return spawnSync(process.execPath, [BIN, 'run', join(d, 'p.ruu')], { encoding: 'utf8' });
  } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const id of ['llvm', 'wasm']) {
  const a = getBackend(id).available();
  for (const [name, src] of Object.entries(PROGRAMS)) {
    test(`${name} prints what the interpreter prints on ${id}`, a.ok ? {} : { skip: a.reason }, () => {
      const ref = reference(src);
      const d = mkdtempSync(join(tmpdir(), 'ruu-bk-'));
      try {
        writeFileSync(join(d, 'p.ruu'), src);
        const b = spawnSync(process.execPath, [BIN, 'build', `--backend=${id}`, join(d, 'p.ruu')], { encoding: 'utf8', cwd: d });
        assert.equal(b.status, 0, b.stderr);
        const run = id === 'llvm' ? spawnSync(join(d, 'build', 'program'), [], { encoding: 'utf8' })
          : spawnSync(process.execPath, [join(d, 'build', 'program.mjs')], { encoding: 'utf8' });
        assert.equal(run.stdout, ref.stdout);
        assert.equal(run.status, ref.status);
      } finally { rmSync(d, { recursive: true, force: true }); }
    });
  }
}
