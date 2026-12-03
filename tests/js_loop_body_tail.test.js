import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A loop body that ends in a match or an if is a statement, not the function tail: on js it must
// not return from the enclosing function after the first pass (found by dogfooding report.ruu).
const dir = mkdtempSync(join(tmpdir(), 'ruu-loopbody-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
  assert.equal(at(js.stderr), at(interp.stderr), 'trap position');
  return interp;
}


const HEAD = 'fn f(n: int32) -> Result<int32> { if n > 1 { return core::err("c", "m"); } return core::ok(n); }\n';
test('for loop ending in a match visits every element', () => {
  const r = both(HEAD + 'fn main() { for i in 0..4 { match f(i) { Ok(v) => print("ok " + to_string(v)), Err(e) => print("err " + e.code), } } print("done"); }');
  assert.equal(r.stdout, 'ok 0\nok 1\nerr c\nerr c\ndone\n');
});
test('for-in, while and loop bodies ending in if or match, and nesting in an if', () => {
  const r = both(HEAD + `fn main() {
  var k = 0;
  while k < 3 { k = k + 1; if k == 2 { print("two"); } else { print("k" + to_string(k)); } }
  var j = 0;
  loop { j = j + 1; if j > 2 { break; } match f(j) { Ok(v) => print("L" + to_string(v)), Err(e) => print("E") } }
  for x in Vec::from([1, 2, 3]) { if x > 1 { print("x" + to_string(x)); } }
  if k > 0 { var q = 0; while q < 2 { q = q + 1; match f(q) { Ok(v) => print("n" + to_string(v)), Err(e) => print("m") } } }
  print("done");
}`);
  assert.equal(r.stdout, 'k1\ntwo\nk3\nL1\nL1\nx2\nx3\nn1\nm\ndone\n'.replace('L1\nL1','L1\nE'));
});
