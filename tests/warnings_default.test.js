// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The warnings the checker has always known (unused binding, no-effect expression, unresolved
// import) used to wait for --warn, which a beginner never passes. They print by default now, and
// --no-warn turns them off. The dropped-Result warning is not one of them: it prints either way,
// because that program fails without saying so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const CLI = join(process.cwd(), 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-warn-default-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const ruu = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir });
const file = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };

const UNUSED = 'fn main() {\n  let x = 5;\n  print("hi");\n}\n';
const NO_EFFECT = 'fn main() {\n  let a = 1;\n  let b = 2;\n  a == b;\n  print("hi");\n}\n';
const DROPPED = 'fn main() {\n  let r = fs::write_text("o.txt", "x");\n  print("hi");\n}\n';

test('an unused binding is reported without any flag', () => {
  const r = ruu('check', file('unused.ruu', UNUSED));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning\[E0228\].*'x' is declared here and never used/);
});

test('a comparison whose result is thrown away is reported without any flag', () => {
  const r = ruu('check', file('noeffect.ruu', NO_EFFECT));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning\[E0229\]/);
});

test('--no-warn turns them off, and --warn still means what it did', () => {
  const p = file('unused2.ruu', UNUSED);
  assert.equal(ruu('check', '--no-warn', p).stderr, '');
  assert.match(ruu('check', '--warn', p).stderr, /E0228/, 'the old flag is still accepted');
});

test('run prints the warning above the output it is about', () => {
  const r = ruu('run', file('unused3.ruu', UNUSED));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /E0228/);
  assert.equal(r.stdout, 'hi\n');
});

test('a module the program imports reports its own dead bindings', () => {
  mkdirSync(join(dir, 'lib'), { recursive: true });
  file('lib/dead.ruu', 'pub fn f() -> int64 {\n  let unused = 1;\n  return 2;\n}\n');
  const main = file('imports.ruu', 'import lib.dead;\n\nfn main() {\n  print(to_string(dead::f()));\n}\n');
  const r = ruu('check', main);
  assert.match(r.stderr, /lib\/dead\.ruu:2:\d+: warning\[E0228\]/,
    'the warning names the file it is in, which is the case that decides whether this defaults');
});

test('the dropped-Result warning prints even with --no-warn', () => {
  const r = ruu('check', '--no-warn', file('dropped.ruu', DROPPED));
  assert.match(r.stderr, /warning\[E0235\]/);
});
