import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The right side of an assignment runs before the target is resolved, as in the interpreter. A push in the right side reallocates the Vec the target points into; resolving the target first stored into the old buffer.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const PROGRAMS = {
  "index assignment, compound assignment and nested index with pushes on the right": "fn main() {\n  var v: Vec<int32> = Vec::new();\n  v.push(1);\n  v[0] = {\n    v.push(2); v.push(3); v.push(4); v.push(5); v.push(6); v.push(7); v.push(8); v.push(9); v.push(10);\n    100\n  };\n  print(to_string(v[0]));\n  print(to_string(v.len()));\n  var w: Vec<int32> = Vec::new();\n  w.push(1);\n  w[0] += {\n    w.push(2); w.push(3); w.push(4); w.push(5); w.push(6); w.push(7); w.push(8); w.push(9); w.push(10);\n    100\n  };\n  print(to_string(w[0]));\n  var a: Vec<Vec<int32>> = Vec::new();\n  a.push(Vec::new());\n  a[0].push(1);\n  a[0][0] = {\n    a[0].push(2); a[0].push(3); a[0].push(4); a[0].push(5); a[0].push(6); a[0].push(7); a[0].push(8); a[0].push(9); a[0].push(10);\n    7\n  };\n  print(to_string(a[0][0]));\n  print(to_string(a[0].len()));\n}\n",
  "element of a Vec of Vec replaced by a value built after 40 pushes": "fn main() {\n  var a: Vec<Vec<int32>> = Vec::new();\n  var z: Vec<int32> = Vec::new();\n  z.push(3);\n  a.push(Vec::new());\n  a[0] = {\n    a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new()); a.push(Vec::new());\n    z\n  };\n  print(to_string(a[0].len()));\n  print(to_string(a.len()));\n}\n"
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
