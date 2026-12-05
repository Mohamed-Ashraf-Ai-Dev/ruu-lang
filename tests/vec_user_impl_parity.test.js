import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, clean, interp, built, HAVE_ZIG } from './_fourway.js';

// A user `impl` on the built-in `Vec<T>` is part of the language (GRAMMAR.md, "Methods and
// traits": `impl Type { ... }` works for user structs, enums and the built-in `Vec<T>`), and the
// interpreter runs it. The js, llvm and wasm backends mapped every `Vec<T>` method call to one of
// their own natives and refused anything else, so a program with its own Vec method ran on the
// interpreter and failed to build for js, llvm and wasm: "Vec method 'total' is not in this
// backend yet". A user method is an ordinary compiled function here, so it is called directly.
//
// js is always asserted; llvm and wasm are asserted when a zig toolchain is set (RUU_ZIG), which is
// what the release lane has.
const CASES = {
  'impl Vec<int64>, &self method': `
impl Vec<int64> {
  fn total(&self) -> int64 {
    var t: int64 = 0;
    for x in self { t += x; }
    return t;
  }
}
fn main() {
  let v: Vec<int64> = Vec::from([1, 2, 3]);
  print(to_string(v.total()));
  print(to_string(v.len()));
}
`,
  'impl Vec<int64>, &mut self and a fallback method': `
impl Vec<int64> {
  fn scale(&mut self, k: int64) {
    var i: uint64 = 0;
    while i < self.len() {
      let v = self.get(i) ?? 0;
      self.set(i, v * k);
      i += 1;
    }
  }
  fn first_or(&self, d: int64) -> int64 { return self.get(0) ?? d; }
}
fn main() {
  var v: Vec<int64> = Vec::from([1, 2, 3]);
  v.scale(3);
  print(to_string(v));
  print(to_string(v.first_or(-1)));
  let e: Vec<int64> = Vec::new();
  print(to_string(e.first_or(-9)));
}
`,
  'impl Vec<string>': `
impl Vec<string> {
  fn joined(&self, sep: string) -> string { return string::join(self, sep); }
}
fn main() {
  let v: Vec<string> = Vec::from(["a", "b", "c"]);
  print(v.joined("-"));
  let e: Vec<string> = Vec::new();
  print("[" + e.joined(",") + "]");
}
`,
  'generic impl<T> Vec<T>': `
impl<T> Vec<T> {
  fn count2(&self) -> int64 { return self.len() as int64; }
}
fn main() {
  let a: Vec<int64> = Vec::from([1, 2]);
  let b: Vec<string> = Vec::from(["x"]);
  print(to_string(a.count2()) + " " + to_string(b.count2()));
}
`,
  'a native Vec method still goes to the native': `
fn main() {
  var v: Vec<int64> = Vec::from([5, 1, 4]);
  v.push(2);
  v.insert(0, 9);
  let r = v.remove(1);
  v.set(1, 7);
  print(to_string(r) + " " + to_string(v) + " " + to_string(v.len()));
  print(to_string(v.get(0) ?? -1) + " " + to_string(v.get(99) ?? -1));
  let p = v.pop();
  print(to_string(p ?? 0) + " " + to_string(v.is_empty()));
}
`,
};

const dir = tmp();
test.after(() => clean(dir));

let n = 0;
for (const [label, src] of Object.entries(CASES)) {
  test(`user impl on Vec, ${label}: every backend matches the interpreter byte for byte`, () => {
    const file = join(dir, `vec_impl${n++}.ruu`);
    writeFileSync(file, src);
    const want = interp(file);
    assert.equal(want.status, 0, want.err);
    assert.match(want.out, /\S/, 'the case must print something');
    for (const backend of HAVE_ZIG ? ['js', 'llvm', 'wasm'] : ['js']) {
      const got = built(file, backend, dir);
      assert.ok(!got.buildFailed, `${backend}: ${got.err}`);
      assert.equal(got.status, 0, `${backend}: ${got.err}`);
      assert.equal(got.out, want.out, `${backend} printed something else`);
    }
  });
}
