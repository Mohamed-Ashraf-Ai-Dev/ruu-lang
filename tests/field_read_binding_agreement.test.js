// A STRING FIELD READ OUT OF A CONTAINER, KEPT AFTER THE CONTAINER DIES, AGREES ON ALL FOUR BACKENDS.
//
// The shape: a Vec<Tag> element owns a heap string; the field is read into a binding (or into a
// struct field) that is still read after the container's block ends. The read itself is a borrow of
// the element's block, and the container frees that block at its closing brace, so the reader must
// get its own copy. On main 52604e11 the interpreter and js printed the string and llvm and wasm
// printed an empty one (llvm `kept=[] len=0`, wasm `kept=[i] len=0`) - the backend that builds the
// phone APK was one of the two that were wrong.
//
// THIS TEST IS THE AGREEMENT, NOT THE COUNT. The leak rows count allocations, so a wrong value that
// cost nothing read as flat: field-read-binding was green throughout while its own fixture printed
// an empty first line on llvm and wasm. Every case here asserts the value each backend prints, so a
// backend that regresses to empty goes red here instead of quiet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { interp, built, clean } from './_fourway.js';

const VALUE = '1000xxxxxxxxxxxxxxxx';

// The row's own shape, in its bare form: the field read inside the block is the control (it was
// right on every backend even while the kept value was wrong), and the read after the block is the
// claim.
const BINDING = `
struct Tag { n: int32, s: string }
fn main() -> int64 {
  var kept: string = "";
  var inside: int64 = 0;
  {
    var xs: Vec<Tag> = Vec::new();
    var s: string = to_string(1000);
    s = s + "xxxxxxxxxxxxxxxx";
    xs.push(Tag { n: 1, s: s });
    inside = len(xs[0].s) as int64;
    kept = xs[0].s;
  }
  print("inside={inside}");
  print("kept=[{kept}]");
  print("len={len(kept)}");
  return 0;
}
`;

// The same borrow one level down: the container dies, the struct that kept the field outlives it.
const FIELD = `
struct Tag { n: int32, s: string }
struct Box { s: string }
fn main() -> int64 {
  var b: Box = Box { s: "seed" };
  {
    var xs: Vec<Tag> = Vec::new();
    var s: string = to_string(1000) + "xxxxxxxxxxxxxxxx";
    xs.push(Tag { n: 1, s: s });
    b.s = xs[0].s;
  }
  print("b.s=[{b.s}]");
  print("len={len(b.s)}");
  return 0;
}
`;

const CASES = [
  { name: 'a binding that outlives the container', src: BINDING, lines: [`inside=20`, `kept=[${VALUE}]`, `len=20`] },
  { name: 'a struct field that outlives the container', src: FIELD, lines: [`b.s=[${VALUE}]`, `len=20`] },
];

for (const c of CASES) {
  test(`field read kept past its container: ${c.name}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'ruu-fieldread-'));
    try {
      const file = join(dir, 'main.ruu');
      writeFileSync(file, c.src);
      const want = c.lines.join('\n');
      const oracle = interp(file);
      assert.equal(oracle.status, 0, oracle.err);
      assert.equal(oracle.out.trim(), want, 'the interpreter is the oracle and it disagrees with the expected value');
      // EVERY backend is run before the verdict, so one red run says which of them disagree and
      // what each printed. Failing on the first one would hide the other, and the whole point of
      // this file is that two of four were wrong in the same way at the same time.
      const wrong = [];
      for (const backend of ['js', 'llvm', 'wasm']) {
        const r = built(file, backend, dir);
        if (r.status !== 0) { wrong.push(`${backend} exited ${r.status}: ${r.err.trim()}`); continue; }
        if (r.out.trim() !== want) wrong.push(`${backend} printed ${JSON.stringify(r.out.trim())}, wanted ${JSON.stringify(want)}`);
      }
      assert.deepEqual(wrong, [], `backends disagreeing with the interpreter:\n  ${wrong.join('\n  ')}`);
    } finally {
      clean(dir);
    }
  });
}
