import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { format } from '../compiler/format/formatter.js';

// `"total {a + b}"`: the string is a template, the holes are ordinary expressions.
const dir = mkdtempSync(join(tmpdir(), 'ruu-interp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(src, args = ['run']) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  return spawnSync(process.execPath, ['bin/ruu.js', ...args, p], { encoding: 'utf8' });
}

function both(src) {
  const interp = run(src);
  const out = join(dir, `b${Math.random().toString(36).slice(2)}`);
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', write(src), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  return { interp, js };
}

function write(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  return p;
}

test('a hole takes an expression and prints it the way to_string does', () => {
  const { js } = both(`fn add(a: int64, b: int64) -> int64 { return a + b; }
fn main() {
  let a: int64 = 20;
  let b: int64 = 8;
  print("total {a + b}");
  print("nested {add(add(a, b), 1)}");
  print("bool {a > b}");
}`);
  assert.equal(js.stdout, 'total 28\nnested 29\nbool true\n');
});

test('a hole reads struct fields and method results', () => {
  const { js } = both(`struct P { x: int32, name: string }
fn main() {
  let p = P { x: 3, name: "sam" };
  print("p={p.x} n={p.name} made {P { x: 4, name: \"q\" }}");
  var v: Vec<int32> = Vec::new();
  v.push(7);
  print("len {v.len()}");
}`);
  assert.equal(js.stdout, 'p=3 n=sam made P { x: 4, name: q }\nlen 1\n');
});

test('a literal brace is {{ }} or backslash-escaped', () => {
  const { js } = both(`fn main() {
  print("literal {{braces}} and \\{escaped\\}");
  print("braces are not holes when they are doubled: {{}}");
}`);
  assert.equal(js.stdout, 'literal {braces} and {escaped}\nbraces are not holes when they are doubled: {}\n');
});

test('a template is a string, so it can be bound and passed', () => {
  const { js } = both(`fn shout(s: string) -> string { return s; }
fn main() {
  let n: int64 = 5;
  let s = "n={n}";
  print(s);
  print(shout("again {n}"));
  print(to_string(len("ab{n}")));
}`);
  assert.equal(js.stdout, 'n=5\nagain 5\n3\n');
});

test('a broken hole is a parse error at the hole, not at the end of the file', () => {
  const r = run(`fn main() {
  let a: int64 = 1;
  print("x {a +}");
}`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /:3:16: error\[E0400\]: in this interpolation/);
});

test('a secret cannot be interpolated', () => {
  const r = run(`fn main() {
  let s: secret = crypto::secret_from_bytes(crypto::utf8("hi"));
  print("leak {s}");
}`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /E0303/);
});

test('fmt leaves an interpolated string alone and is idempotent', () => {
  const src = `fn main() {\n      print("a {1 + 1} b");\n}\n`;
  const once = format(src);
  assert.match(once, /print\("a \{1 \+ 1\} b"\);/);
  assert.equal(format(once), once);
});

test('the lexer keeps the text around a hole byte for byte', () => {
  const p = write(`fn main() { print("tab\\there {{x}} {1}"); }`);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  assert.equal(r.stdout, 'tab\there {x} 1\n');
});
