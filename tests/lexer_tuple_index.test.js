import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { lex } from '../compiler/lexer/lexer.js';

// `n.0.1` used to lex as `n . 0.1` (a float literal), so nested tuple access needed
// parentheses. After a `.` or `?.` a number is a tuple index and takes no fraction or exponent;
// everywhere else the float rules are untouched.
const dir = mkdtempSync(join(tmpdir(), 'ruu-lextuple-'));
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
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout, 'artifact matches the interpreter');
  assert.equal(js.stdout, expected);
}

const kinds = (src) => lex(src).map((t) => `${t.kind}:${String(t.value)}`).filter((s) => !/^(eof|Eof)/i.test(s));

test('after a dot, 0.1 is two tuple indices; elsewhere it is a float', () => {
  const idx = lex('n.0.1').map((t) => String(t.value));
  assert.deepEqual(idx.slice(0, 5), ['n', '.', '0', '.', '1']);
  const fl = lex('x = 0.1').map((t) => String(t.value));
  assert.deepEqual(fl.slice(0, 3), ['x', '=', '0.1']);
  assert.ok(kinds('1.5 2.5e1 1..3 0.1').length >= 6);
});

test('nested tuple reads and writes without parentheses, on both backends', () => {
  check(`fn main() {
  var n = ((1, 2), (3, 4));
  n.0.1 = 9;
  n.1.0 += 10;
  print(to_string(n.0.0 + n.0.1 + n.1.0 + n.1.1));
  let t = ((1, (2, 3)), 4);
  print(to_string(t.0.1.1 + t.1));
}`, '27\n7\n');
});

test('float literals, exponents, ranges and decimals around tuple indices are unchanged', () => {
  check(`fn main() {
  let a = 1.5;
  let b = 0.1 + 2.5e1;
  var t = (7, 8);
  var s = 0;
  for i in 1..3 { s = s + i; }
  print(to_string(a + b));
  print(to_string(t.0 + t.1 + s));
  print(to_string(1e2));
  print(to_string(t.1 as float64 + 0.5));
}`, '26.6\n18\n100.0\n8.5\n');
});

test('?. with a tuple index', () => {
  check(`fn main() {
  let o: ?(int32, int32) = (5, 6);
  print(to_string((o?.1) ?? 0));
}`, '6\n');
});
