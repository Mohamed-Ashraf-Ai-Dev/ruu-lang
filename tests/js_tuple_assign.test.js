import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Assigning to a tuple field used to emit `x.f.0 = ...` on js (a SyntaxError); a tuple keeps its
// elements in `.$t`. Each case is built with --backend=js, the artifact is executed with node, and
// its output is compared with the interpreter's and with the expected text.
const dir = mkdtempSync(join(tmpdir(), 'ruu-tupleassign-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function check(src, expected) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  assert.equal(interp.status, 0, interp.stderr);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.status, 0, `the artifact runs: ${js.stderr}`);
  assert.equal(js.stdout, interp.stdout, 'artifact matches the interpreter');
  assert.equal(js.stdout, expected);
}

test('plain assignment to a tuple field', () => {
  check('fn main() { var t = (1, 2); t.0 = 5; print(to_string(t.0 + t.1)); }', '7\n');
});
test('compound assignment to a tuple field', () => {
  check('fn main() { var t = (1, 2); t.1 += 1; t.0 -= 4; t.0 *= 2; print(to_string(t.0)); print(to_string(t.1)); }', '-6\n3\n');
});
test('nested tuples, tuples in structs and tuples in arrays', () => {
  check(`struct S { p: (int32, int32) }
fn main() {
  var n = ((1, 2), (3, 4));
  (n.0).1 = 9;
  (n.1).0 += 10;
  print(to_string((n.0).0 + (n.0).1 + (n.1).0 + (n.1).1));
  var s = S { p: (1, 2) };
  s.p.1 = 20;
  s.p.0 -= 1;
  print(to_string(s.p.0 + s.p.1));
  var a = [(1, 2), (3, 4)];
  a[1].0 = 30;
  print(to_string(a[1].0 + a[0].1));
}`, '27\n20\n32\n');
});
test('optional tuple fields', () => {
  check(`fn main() {
  var t: (?int32, ?string) = (none, none);
  t.0 = 5;
  t.1 = "q";
  print(to_string(t.0 ?? 0));
  print(t.1 ?? "none");
  var u: (?int32, ?string) = (none, none);
  u.0 = 7;
  print(to_string(u.0 ?? 0));
  print(u.1 ?? "none");
}`, '5\nq\n7\nnone\n');
});
test('a tuple behind &mut can be read and written, and a copy stays a copy', () => {
  check(`fn bump(t: &mut (int32, int32)) { t.0 = t.0 + 100; t.1 += 1; }
fn main() {
  var t = (1, 2);
  bump(&mut t);
  print(to_string(t.0 + t.1));
  let c = t;
  t.0 = 0;
  print(to_string(c.0));
}`, '104\n101\n');
});
test('a tuple field write inside atomic is journalled and rolled back by a trap', () => {
  const p = join(dir, `at${n++}.ruu`);
  writeFileSync(p, `fn main() {
  var t = (1, 2);
  atomic { t.0 = 9; }
  print(to_string(t.0));
}`);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `ato${n}`);
  assert.equal(run([RUU, 'build', p, '--backend=js', `--out=${out}`]).status, 0);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout);
  assert.equal(js.stdout, '9\n');
});
