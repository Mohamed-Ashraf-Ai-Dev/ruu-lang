import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-des-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ruu(cmd, src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', cmd, p], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

const src = `fn pair() -> (int64, string) { return (7, "x"); }
fn main() {
  let (n, s) = pair();
  print(to_string(n) + s);
  let (a, _) = pair();
  print(to_string(a));
  var (m, t) = pair();
  m = m + 1;
  print(to_string(m) + t);
}`;

test('let takes a tuple apart', () => {
  const r = ruu('run', src);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '7x\n7\n8x\n');
});

test('the js backend destructures the same way', () => {
  const r = ruu('run', src);
  const p = join(dir, 'main.ruu');
  writeFileSync(p, src);
  const out = join(dir, 'build');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const run = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(run.stdout, r.out);
});

test('a pattern that does not fit the value is a diagnostic', () => {
  const r = ruu('check', 'fn main() { let (a, b, c) = (1, 2); print(to_string(a)); }');
  assert.equal(r.status, 1);
  assert.match(r.err, /E0219/);
  const r2 = ruu('check', 'fn main() { let (a, b) = 5; print(to_string(a)); }');
  assert.equal(r2.status, 1);
  assert.match(r2.err, /E0219/);
});

test('a destructured binding is usable and mutable when declared var', () => {
  const r = ruu('run', `fn main() {
  var (a, b) = (1, 2);
  a = a + 10;
  print(to_string(a + b));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '13\n');
});
