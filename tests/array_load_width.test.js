// THE FIVE WIDTHS A LOAD CAN BE WRONG AT, one case each, asserting the VALUE read rather than that
// the program runs. This is the second half of the same row as the file next door: that one pins the
// stride with the shapes the gate found the defect with, and this one pins the LOAD WIDTH, because
// the rule now says five different widths are read out of an eight-byte slot and nothing asserted
// any of them. Two of the five were found by overflowing; the other three had not been looked at.
//
// Each case is chosen so a wrong width is VISIBLE rather than merely different:
//   int32   a NEGATIVE value, because sign extension is the half a zero-extending load gets wrong
//           and a positive number cannot tell you. -5 read zero-extended is 4294967291.
//   int16   one negative and one that needs the width: -300 and 300 are both outside a byte.
//   bool    true and false in the same array, so a load reading the low byte of every slot shows up
//           as 1/0/1 rather than as uniformly true.
//   float   a value not exactly representable in fewer bits: 3.141592653589793 read as a float32
//           prints 3.1415927.
//   string  a value whose address is not small, so a truncating load cannot survive printing it.
// And the case the row predicted as "the next size to appear": an element that is a STRUCT OF THREE
// INT32, eight-byte slots holding an aggregate, which exercises field offsets inside a slot rather
// than the stride.
//
// The interpreter is the reference, and the numbers below are the same on all four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.array-load-width-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

const CASES = [
  {
    width: 'int32',
    program: `fn main() {
  let a: [int32; 3] = [-5, 2, 3];
  print(to_string(a[0]));
  print(to_string(a[2]));
}
`,
    want: '-5\n3',
  },
  {
    width: 'int16',
    program: `fn main() {
  let c: [int16; 3] = [-300, 300, 7];
  print(to_string(c[0]));
  print(to_string(c[1]));
}
`,
    want: '-300\n300',
  },
  {
    width: 'bool',
    program: `fn main() {
  let b: [bool; 3] = [true, false, true];
  print(to_string(b[0]));
  print(to_string(b[1]));
  print(to_string(b[2]));
}
`,
    want: 'true\nfalse\ntrue',
  },
  {
    width: 'float',
    program: `fn main() {
  let f: [float64; 3] = [1.5, 3.141592653589793, -2.5];
  print(to_string(f[1]));
}
`,
    want: '3.141592653589793',
  },
  {
    width: 'string',
    program: `fn main() {
  let s: [string; 3] = ["a", "bb", "ccc"];
  print(s[2]);
}
`,
    want: 'ccc',
  },
  {
    width: 'a struct of three int32',
    program: `struct P { x: int32, y: int32, z: int32 }
fn main() {
  let p: [P; 2] = [P { x: 1, y: -2, z: 3 }, P { x: 4, y: 5, z: -6 }];
  print(to_string(p[0].y));
  print(to_string(p[1].z));
}
`,
    want: '-2\n-6',
  },
  // The same question in the adjacent path: FIELD OFFSETS inside a struct, not slots in an array.
  // A struct of mixed widths is laid out naturally, so each field is read at its own offset and its
  // own width; -5 beside an int8 on either side is what a wrong width would destroy first. It works
  // today, which makes it an observation; this is what turns the observation into a pin.
  {
    width: 'an int8 beside an int32 and an int8, in a struct',
    program: `struct Q { a: int8, b: int32, c: int8 }
fn main() {
  let q: Q = Q { a: 1, b: -5, c: 2 };
  print(to_string(q.b));
  print(to_string(q.a));
  print(to_string(q.c));
}
`,
    want: '-5\n1\n2',
  },
];

for (const c of CASES) {
  test(`an element of ${c.width} reads at its own width on the interpreter`, () => {
    const p = write(`w-${c.width.replace(/\W+/g, '-')}.ruu`, c.program);
    const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.stderr, '', r.stderr);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), c.want);
  });

  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`an element of ${c.width} reads at its own width on ${backend}`, (t) => {
      if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
      const tagName = c.width.replace(/\W+/g, '-');
      const p = write(`w-${tagName}-${backend}.ruu`, c.program);
      const out = join(dir, `out-${tagName}-${backend}`);
      const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
      assert.equal(b.status, 0, b.stderr);
      const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
      const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
      assert.equal(r.stderr, '', r.stderr);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), c.want);
    });
  }
}
