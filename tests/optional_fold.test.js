import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Regression: `let o: ?int64 = 7;` makes constant propagation substitute a literal that still
// carries the optional type. Folding `o ?? 3` returned that literal as is, so an enclosing `+`
// read its operand type as `?int64` and the interpreter died with an internal error
// (Cannot destructure property 'bits' of 'INTS.get(...)'). The js backend refused the same
// program with a misleading "operator + on this type" error.
const dir = mkdtempSync(join(tmpdir(), 'ruu-optfold-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const node = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = node([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = node([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = node([join(out, 'program.mjs')]);
  assert.doesNotMatch(interp.stderr, /internal error/);
  assert.equal(js.stdout, interp.stdout, 'js matches the interpreter');
  assert.equal(js.status, interp.status);
  return interp;
}

test('a some-boxed optional unwrapped by ?? works as an arithmetic operand (some)', () => {
  const r = both('fn main() {\n  let o: ?int64 = 7;\n  print(to_string((o ?? 3) + 1));\n  print(to_string(o ?? 5));\n}');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '8\n7\n');
});
test('the none variant gives the fallback', () => {
  const r = both('fn main() {\n  let o: ?int64 = none;\n  print(to_string((o ?? 3) + 1));\n  print(to_string(o ?? 5));\n}');
  assert.equal(r.stdout, '4\n5\n');
});
test('other element types and uses of the optional afterwards', () => {
  const r = both(`fn twice(x: ?int64) -> int64 { return (x ?? 0) * 2; }
struct W { v: ?int64 }
fn main() {
  let o: ?int64 = 7;
  let p = o;
  print(to_string((p ?? 1) + 1));
  print(to_string(twice(o)));
  print(to_string((W { v: o }.v ?? 0) - 1));
  print(to_string(((o ?? 3) + 1) * ((o ?? 3) + 2)));
  let f: ?float64 = 1.5;
  print(to_string((f ?? 0.5) * 2.0));
  let s: ?string = "a";
  print((s ?? "z") + "b");
}`);
  assert.equal(r.stdout, '8\n14\n6\n72\n3.0\nab\n');
});
test('the unwrapped value keeps its own width: uint8 overflow still traps on both backends', () => {
  const r = both('fn main() {\n  let u: ?uint8 = 250;\n  print(to_string((u ?? 0) + 10));\n}');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /runtime error/);
});
