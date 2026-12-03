// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A macro parameter (or a local the macro declares) with the same name as a struct field key is
// not substituted inside the struct literal or pattern: `macro mk(x) { P { x: x, y: 2 } }` makes
// `P { x: <arg>, y: 2 }`. It used to produce `P { 5: 5, y: 2 }` and fail to parse.
// Checked on the interpreter, js, llvm and wasm (llvm and wasm skip without zig).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-macrokey-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const node = (a) => spawnSync(process.execPath, a, { encoding: 'utf8' });

const src = `struct P { x: int32, y: int32 }
macro mk(x) { P { x: x, y: 2 } }
macro mk2(y, x) { P { y: y + 1, x: x } }
macro local() { let x = 7; P { x: x, y: x } }
macro getx(p) { let t = p; t.x * 10 + t.y }
fn main() {
  let p = mk!(5);
  print(to_string(p.x) + "," + to_string(p.y));
  let q = mk2!(3, 4);
  print(to_string(q.x) + "," + to_string(q.y));
  let r = local!();
  print(to_string(r.x) + "," + to_string(r.y));
  let n = getx!(mk!(9));
  print(to_string(n));
  let x = 1;
  let s = mk!(x + 1);
  print(to_string(s.x));
}
`;
const want = '5,2\n4,4\n7,7\n92\n2\n';

test('interpreter output', () => {
  const file = join(dir, 'm.ruu');
  writeFileSync(file, src);
  const r = node([cli, 'run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, want);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} matches`, (t) => {
    const file = join(dir, `m_${backend}.ruu`), out = join(dir, backend);
    writeFileSync(file, src);
    const b = node([cli, 'build', file, `--backend=${backend}`, `--out=${out}`]);
    if (/not available here/.test(b.stderr)) return t.skip(`${backend} needs zig`);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : node([join(out, 'program.mjs')]);
    assert.equal(r.stdout, want);
  });
}
