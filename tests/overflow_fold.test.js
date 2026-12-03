import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fold-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function program(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  return p;
}

function run(p) {
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  return { out: r.stdout.trim(), err: r.stderr.trim(), status: r.status };
}

// The optimizer folds constant expressions. A folded value that does not fit the node's type
// used to be baked into the program, so the trap the program is owed never happened.
test('negating int32 min traps instead of folding to 2147483648', () => {
  const r = run(program(`fn main() {
  let m: int32 = -2147483647 - 1;
  print(to_string(-m));
}`));
  assert.equal(r.status, 1);
  assert.match(r.err, /\[overflow\] integer overflow: 2147483648 does not fit in int32/);
});

test('the same program traps on the js backend', () => {
  const src = program(`fn main() {
  let m: int32 = -2147483647 - 1;
  print(to_string(-m));
}`);
  const out = join(dir, 'jsbuild');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\[overflow\] integer overflow: 2147483648 does not fit in int32/);
});

test('a literal that is exactly the minimum is still legal', () => {
  const r = run(program(`fn main() {
  let m: int32 = -2147483648;
  print(to_string(m));
  let n: int64 = -9223372036854775808;
  print(to_string(n));
}`));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '-2147483648\n-9223372036854775808');
});
