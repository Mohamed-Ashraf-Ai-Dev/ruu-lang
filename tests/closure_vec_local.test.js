import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A closure that declares its own Vec local and returns used to crash the llvm and wasm builds
// (borrowedLocals was never set on the closure's generator). The closure now gets the same borrow
// scan as a function. Output must equal the interpreter's on every backend.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const SRC = `fn main() {
  let a = |k: int32| -> int32 { var u: Vec<int32> = Vec::new(); u.push(k); var s = u.len() as int32; return s; };
  let b = |k: int32| -> int32 { var u: Vec<int32> = Vec::new(); u.push(k); var s = 0; for x in u { s += x; } return s; };
  let c = |k: int32| -> int32 { var u: Vec<int32> = Vec::new(); u.push(k); u.push(k + 1); let r = &u; var s = 0; for x in u { s += x; } return s + r.len() as int32; };
  let d = |k: int32| -> int32 { var w: Vec<int32> = Vec::new(); w.push(k); if k > 3 { return w.len() as int32; } w.push(1); return w.len() as int32; };
  print(to_string(a(4)) + " " + to_string(b(4)) + " " + to_string(c(4)) + " " + to_string(d(4)) + " " + to_string(d(1)));
}
`;
const file = join(tmp('ruu-clvec-'), 'main.ruu');
writeFileSync(file, SRC);
const want = ruu('run', file).stdout;
test('interpreter reference', () => { assert.equal(want, '1 4 11 1 2\n'); });
for (const be of ['llvm', 'wasm']) {
  const a = getBackend(be).available();
  test(`${be}: closure Vec locals build and match`, a.ok ? {} : { skip: a.reason }, () => {
    const out = join(tmp('ruu-clvec-o-'), 'out');
    const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.stdout, want);
  });
}
