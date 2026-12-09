// A moved value was readable through a hole in a format string. `print(np.len())` was refused with
// E0700, and `print("{np.len()}")` - the same read, one layer in - compiled, because the ownership
// pass never walked the expressions inside a string interpolation. A moved local that stays readable
// is a silent second owner: harmless while nothing frees, a use-after-free the moment a field
// assignment frees the value it replaced. The holes are walked now, so both spellings refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(source) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-fmt-move-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, source);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { dir, status: r.status, stderr: r.stderr ?? '', stdout: r.stdout ?? '' };
}

const HEAD = `struct P { a: [float64; 8], b: [float64; 8] }
struct W { pairs: Vec<P>, n: int64 }
`;

// Line 8 is the read through the hole; the refusal must point there, and at the hole's column.
const HOLE = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var np: Vec<P> = Vec::new();
  np.push(P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  w.pairs = np;
  print("{np.len()}");
}
`;

// The same read outside a hole was already refused; the two paths must agree.
const PLAIN = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var np: Vec<P> = Vec::new();
  np.push(P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  w.pairs = np;
  print("{np.len()}");
}
`.replace('print("{np.len()}");', 'let n = np.len();\n  print("{n}");');

// The control: the same hole, read before the move. It must build and print, which is what makes
// the refusals about the move and not about interpolations in general.
const BEFORE = HEAD + `fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  var np: Vec<P> = Vec::new();
  np.push(P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  print("before={np.len()}");
  w.pairs = np;
  print("after={w.pairs.len()}");
}
`;

test('a moved value read through a format-string hole is refused', () => {
  const r = build(HOLE);
  assert.notEqual(r.status, 0, 'the build must fail');
  assert.match(r.stderr, /error\[E0700\]: 'np' was moved and cannot be used here/);
  assert.match(r.stderr, /main\.ruu:8:/);
});

test('the plain form of the same read is refused too', () => {
  const r = build(PLAIN);
  assert.notEqual(r.status, 0, 'the build must fail');
  assert.match(r.stderr, /error\[E0700\]: 'np' was moved and cannot be used here/);
});

test('reading the hole before the move still builds and runs', () => {
  const r = build(BEFORE);
  assert.equal(r.status, 0, r.stderr);
  const run = spawnSync(join(r.dir, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'before=1\nafter=1');
});
