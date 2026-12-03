import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-teq-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (src) => {
  const f = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(f, src);
  return spawnSync(process.execPath, [RUU, 'run', f], { encoding: 'utf8' });
};

test('testing::eq rejects functions with a compile error', () => {
  const r = run('fn f(x: int32) -> int32 { return x; }\nfn main() {\n  match testing::eq(f, f, "f") { Ok(_) => { print("ok"); } Err(err) => { print(err.message); } }\n}\n');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /E0200.*testing::eq cannot compare functions/);
});

test('testing::eq shows both values of a struct, a Vec and a tuple', () => {
  const r = run('struct P { x: int32, y: string }\nfn main() {\n  match testing::eq(P { x: 1, y: "a" }, P { x: 2, y: "a" }, "p") { Ok(_) => { print("ok"); } Err(err) => { print(err.message); } }\n  match testing::eq(Vec::from([1, 2]), Vec::from([1]), "v") { Ok(_) => { print("ok"); } Err(err) => { print(err.message); } }\n  match testing::eq((1, "a"), (1, "b"), "t") { Ok(_) => { print("ok"); } Err(err) => { print(err.message); } }\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'p: expected P { x: 2, y: a }, found P { x: 1, y: a }\nv: expected [1], found [1, 2]\nt: expected (1, b), found (1, a)\n');
});
