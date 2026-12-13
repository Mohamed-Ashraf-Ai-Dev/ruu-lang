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

test('the interpreter prints the warning, the build prints it, and the artifact cannot', () => {
  // The positive control for the five suites that run the interpreter with --no-warn: if the
  // warning stopped being emitted anywhere, this fails. It also pins the asymmetry that made
  // those suites compare two different things - a compile-time warning reaches the interpreter's
  // and the build's stderr, and never the artifact's, because the artifact has no front end.
  const p = file('unused4.ruu', UNUSED);
  const it = ruu('run', p);
  assert.equal(it.status, 0, it.stderr);
  assert.match(it.stderr, /warning\[E0228\]: 'x' is declared here and never used; remove it, or name it '_x' if that is intended/);
  const out = join(dir, 'unused4-out');
  const b = ruu('build', p, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stderr, /warning\[E0228\]/, 'the build prints it, which is where a compiler warning belongs');
  const artifact = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(artifact.status, 0, artifact.stderr);
  assert.equal(artifact.stderr, '', 'an artifact cannot print a compile-time warning');
  assert.equal(artifact.stdout, 'hi\n');
});

test('a module the program imports reports its own dead bindings', () => {
  mkdirSync(join(dir, 'lib'), { recursive: true });
  file('lib/dead.ruu', 'pub fn f() -> int64 {\n  let unused = 1;\n  return 2;\n}\n');
  const main = file('imports.ruu', 'import lib.dead;\n\nfn main() {\n  print(to_string(dead::f()));\n}\n');
  const r = ruu('check', main);
  assert.match(r.stderr, /lib\/dead\.ruu:2:\d+: warning\[E0228\]/,
    'the warning names the file it is in, which is the case that decides whether this defaults');
});

test('a run prints at most ten warnings per file, and the count it leaves is exact', () => {
  const body = ['fn main() {'];
  for (let i = 0; i < 15; i++) body.push(`  let v${i} = ${i};`);
  body.push('  print("done");', '}', '');
  const p = file('many.ruu', body.join('\n'));
  const r = ruu('run', p);
  assert.equal(r.status, 0, r.stderr);
  const shown = (r.stderr.match(/warning\[E0228\]/g) ?? []).length;
  assert.equal(shown, 10, 'ten, not fifteen and not none');
  assert.match(r.stderr, /5 more warnings in this file, not shown/, 'and the number it leaves is the number it left');
  assert.match(r.stderr, /ruu check .*many\.ruu. lists every one/, 'and how to see them, not only how to silence them');
  assert.equal(r.stdout, 'done\n', 'the output is still there, below the warnings');
});

test('check prints every warning, because that is the command for reading them', () => {
  const body = ['fn main() {'];
  for (let i = 0; i < 15; i++) body.push(`  let v${i} = ${i};`);
  body.push('  print("done");', '}', '');
  const r = ruu('check', file('many2.ruu', body.join('\n')));
  assert.equal((r.stderr.match(/warning\[E0228\]/g) ?? []).length, 15);
  assert.doesNotMatch(r.stderr, /not shown/);
});

test('the dropped-Result warning prints even with --no-warn', () => {
  const r = ruu('check', '--no-warn', file('dropped.ruu', DROPPED));
  assert.match(r.stderr, /warning\[E0235\]/);
});
