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

// RETARGETED 2 Jan 2027: a source warning is emitted where the source is read, not at run. This test
// used to assert that `ruu run` printed E0228 above the output; it now asserts the rule that replaced
// it - the run prints the output and no source warning, and `check` still reports the same warning on
// the same file. What it protects is unchanged: that the unused-binding warning is emitted somewhere a
// person reads it, and that a run's stderr is the program's own.
test('a run prints the output and no source warning, and check is where that warning is read', () => {
  const p = file('unused3.ruu', UNUSED);
  const r = ruu('run', p);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /E0228/, 'a run must not print a warning about the source text');
  assert.match(ruu('check', p).stderr, /E0228/, 'check must still report it');
  assert.equal(r.stdout, 'hi\n');
});

// RETARGETED 2 Jan 2027. This test used to pin the asymmetry itself - "the interpreter prints the
// warning, the build prints it, and the artifact cannot" - which was the defect: the same program
// produced two different stderr streams depending on which backend ran it, because a compiled artifact
// has no front end to print a source warning. It now pins the fix: the warning reaches the BUILD, and
// neither a run nor an artifact prints it. What it protects is the same and is still a positive
// control for the suites that run the interpreter with --no-warn: if the warning stopped being emitted
// anywhere at all, the build assertion fails.
test('the build prints the warning, and neither a run nor the artifact does', () => {
  const p = file('unused4.ruu', UNUSED);
  const it = ruu('run', p);
  assert.equal(it.status, 0, it.stderr);
  assert.doesNotMatch(it.stderr, /E0228/, 'a run must not print a warning about the source text');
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

// RETARGETED 2 Jan 2027: the cap is a property of the command that prints a file's source warnings,
// and that is the build now, not the run. Same numbers, same "N more" line, same promise that the
// count it leaves is exact - only the command changed, because a run no longer prints these at all.
test('a build prints at most ten warnings per file, and the count it leaves is exact', () => {
  const body = ['fn main() {'];
  for (let i = 0; i < 15; i++) body.push(`  let v${i} = ${i};`);
  body.push('  print("done");', '}', '');
  const p = file('many.ruu', body.join('\n'));
  const r = ruu('build', p, `--out=${join(dir, 'many-out')}`);
  assert.equal(r.status, 0, r.stderr);
  const shown = (r.stderr.match(/warning\[E0228\]/g) ?? []).length;
  assert.equal(shown, 10, 'ten, not fifteen and not none');
  assert.match(r.stderr, /5 more warnings in this file, not shown/, 'and the number it leaves is the number it left');
  assert.match(r.stderr, /ruu check .*many\.ruu. lists every one/, 'and how to see them, not only how to silence them');
  assert.doesNotMatch(r.stdout, /warning/, 'the warnings go to stderr, and the build prints its artifact line on stdout');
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

// ---- the pointer a run-only user gets ---------------------------------------------------------
// The rule above is right and it has a cost: a person who only ever types `ruu run` compiles a source
// file, gets no source warnings and is never told the checker had anything to say - the "N more, not
// shown" line lives inside printWarnings, downstream of the filter, so it cannot fire for them. So a
// run says it once, at a terminal, and names the command that lists them.
//
// The gate is stderr.isTTY and it is load-bearing in both directions: the property the filter bought
// is that a run's stderr equals a compiled artifact's byte for byte, and a comparison is never a
// terminal. These two tests are the two directions, and the second one is why the gate is not
// `process.stderr.isTTY` read inside the CLI body: the whole body runs in a Worker (bin/ruu.js:62) and
// a worker's stderr has no isTTY, so read there it is undefined at a real terminal - the pointer would
// never have printed for anyone.
test('a piped run says nothing about the source warnings it did not print', () => {
  const p = file('unused5.ruu', 'fn main() {\n  let a = 5;\n  let b = 6;\n  print("hi");\n}\n');
  const r = ruu('run', p);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '', 'a comparison must not see the line a terminal gets');
  assert.equal(r.stdout, 'hi\n');
});

// spawnSync cannot make a terminal: stderr has to be a real pty before the pointer is allowed to
// appear. util-linux's `script` allocates one. Off Linux there is no such tool in this suite's
// dependencies, and the skip says so rather than pretending the direction was checked.
const onATerminal = (args) => {
  const cmd = [process.execPath, CLI, ...args].map((a) => `'${a}'`).join(' ');
  const r = spawnSync('script', ['-qec', cmd, '/dev/null'], { encoding: 'utf8', cwd: dir });
  if (r.error || r.status === null) return null;
  return r;
};

test('a run at a terminal says how many source warnings it did not print, and names check', (t) => {
  const two = file('unused6.ruu', 'fn main() {\n  let a = 5;\n  let b = 6;\n  print("hi");\n}\n');
  const r = onATerminal(['run', two]);
  if (r === null) return t.skip('needs util-linux `script` to make a terminal; not available here');
  const out = r.stdout.replace(/\r/g, '');
  assert.match(out, /^ruu: 2 warnings about the source not shown; `ruu check .*unused6\.ruu` lists every one$/m,
    `a terminal gets one line with the count and the command: ${out}`);
  assert.match(out, /^hi$/m, 'and the program still runs');
  assert.doesNotMatch(out, /warning\[E0228\]/, 'the warning itself is still not printed at run');

  const one = file('unused7.ruu', 'fn main() {\n  let a = 5;\n  print("hi");\n}\n');
  const s = onATerminal(['run', one]);
  assert.match(s.stdout.replace(/\r/g, ''), /^ruu: 1 warning about the source not shown; /m, 'one warning is one warning');

  const clean = file('clean.ruu', 'fn main() {\n  print("hi");\n}\n');
  const c = onATerminal(['run', clean]);
  assert.doesNotMatch(c.stdout.replace(/\r/g, ''), /about the source not shown/, 'a clean program gets no line at all');
});
