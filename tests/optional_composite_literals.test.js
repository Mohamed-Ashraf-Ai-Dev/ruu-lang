// A composite literal written into an optional, on every backend.
//
// `let x: int64 = 1` and `let o: ?int64 = 1` always worked: the literal reads its type from the
// context it is written in. A tuple or array literal did not. The checker built its element
// expectations from the optional itself instead of from the type inside the optional, so the
// elements fell back to their int32 defaults and the program was refused with
// E0200 "expected ?(int64, int64), found (int32, int32)" pointing at the literal. `?[int64; 2]`
// failed the same way, which is why there is one case per hole the fix closes, not only the tuple
// case that was reported.
//
// The two controls are the shapes that already worked, so a regression in the contextual typing
// that does work shows up here instead of only in the optional cases.
//
// Every case pins the interpreter's output as a literal, and every backend must match that
// literal, not just the interpreter. Native lanes are not skipped when the toolchain is missing:
// a box without zig goes red, on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, clean, interp, built } from './_fourway.js';

const CASES = {
  'optional tuple': {
    what: 'optional tuple, let-bound',
    src: `fn main() {
  let t: ?(int64, int64) = (1, 2);
  match t { some(p) => { print(to_string(p.0)); }, none => { print("none"); } }
}
`,
    out: '1',
  },
  'optional array': {
    what: 'optional array, let-bound',
    src: `fn main() {
  let a: ?[int64; 2] = [1, 2];
  match a { some(v) => { print(to_string(v[1])); }, none => { print("none"); } }
}
`,
    out: '2',
  },
  'optional tuple into a vec': {
    what: 'optional tuple pushed into a Vec',
    src: `fn main() {
  var v: Vec<?(int64, int64)> = Vec::new();
  v.push((3, 4));
  match v[0] { some(p) => { print(to_string(p.1)); }, none => { print("none"); } }
}
`,
    out: '4',
  },
  'control, optional scalar': {
    what: 'control, optional scalar',
    src: `fn main() {
  let o: ?int64 = 1;
  match o { some(n) => { print(to_string(n)); }, none => { print("none"); } }
}
`,
    out: '1',
  },
  'control, optional string': {
    what: 'control, optional string',
    src: `fn main() {
  let s: ?string = "hi";
  match s { some(x) => { print(x); }, none => { print("none"); } }
}
`,
    out: 'hi',
  },
};

const dir = tmp();
test.after(() => clean(dir));

const run = (label, src, out) => {
  const file = join(dir, `${label.replace(/[^a-z0-9]+/gi, '_')}.ruu`);
  writeFileSync(file, src);
  const want = interp(file);
  assert.equal(want.status, 0, `${label}: the interpreter failed: ${want.err}`);
  assert.equal(want.out.trim(), out, `${label}: the pinned expectation is wrong for the interpreter (test bug, not a compiler bug)`);
  for (const backend of ['js', 'llvm', 'wasm']) {
    const got = built(file, backend, dir);
    assert.ok(!got.buildFailed, `${label}: ${backend} refused to build: ${got.err}`);
    assert.equal(got.status, 0, `${label}: ${backend} exited ${got.status}: ${got.err}`);
    assert.equal(got.out.trim(), out, `${label}: ${backend} printed something else`);
  }
};

let n = 0;
for (const [name, c] of Object.entries(CASES)) {
  test(`contextual literal typing, ${c.what}: every backend prints the pinned output`, () => {
    run(`case${n++}`, c.src, c.out);
  });
}
