// The js backend makes each source location once, and overflow traps keep the interpreter's
// message and line:col.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fastint-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = [
  'fn fib(n: int32) -> int32 { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); }',
  'fn grow(n: int32) -> int32 { var x: int32 = 1; var i = 0; while i < n { x = x * 3; i = i + 1; } return x; }',
  'fn main() {',
  '  print("{fib(20)}");',
  '  print("{grow(19)}");',
  '  print("{grow(25)}");',
  '}',
  '',
].join('\n');

test('operations share hoisted location objects and traps match the interpreter', () => {
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const interp = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  const out = join(dir, 'js');
  const build = spawnSync(process.execPath, [cli, 'build', file, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const text = readFileSync(join(out, 'program.mjs'), 'utf8');
  const bodies = text.slice(text.indexOf('function $f_'));
  assert.ok(!/\{ line: \d+, col: \d+/.test(bodies), 'no location object is built inside a function');
  assert.ok(/^const \$w1 = \{ line:/m.test(text));
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, interp.stdout);
  assert.equal(js.stdout, '6765\n1162261467\n');
  assert.equal(js.status, interp.status);
  assert.notEqual(js.status, 0);
  const line = (s) => s.split('\n').find((l) => /overflow/.test(l));
  assert.ok(line(js.stderr), js.stderr);
  assert.equal(line(js.stderr).replace(/^.*?(main\.ruu)/, '$1'), line(interp.stderr).replace(/^.*?(main\.ruu)/, '$1'));
});
