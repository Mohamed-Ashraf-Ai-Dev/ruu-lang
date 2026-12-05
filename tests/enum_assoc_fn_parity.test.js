import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, clean, interp, built } from './_fourway.js';

// An associated function declared in `impl <Enum>` returns a value of that enum, and the caller
// matches on it. The value must carry the variant it was built with: `Color::of(2)` is `G`, so
// `match` on it answers with `G`'s arm.
//
// This is the case a `Type::name(args)` call can be confused with a variant constructor. The js
// backend used to treat every call whose head named an enum as a variant construction, so
// `Color::of(2)` built a variant called "of" (no such variant, so no arm matched) and the program
// died with "[internal] match fell through" instead of printing 2. The interpreter, which is the
// oracle here, always answered correctly.
//
// Only js is asserted below: this checkout has no zig, so llvm and wasm cannot be built here. The
// conformance suite covers them on CI.
const CASES = {
  'assoc fn result matched directly': `
enum Color { R, G, B }
impl Color {
  fn of(n: int64) -> Color { if n == 1 { return Color::R; } if n == 2 { return Color::G; } return Color::B; }
}
fn main() {
  let c = Color::of(2);
  let s = match c { Color::R => "R", Color::G => "G", Color::B => "B" };
  print(s);
  print(match Color::of(3) { Color::R => "R", Color::G => "G", Color::B => "B" });
}
`,
  'assoc fn result through a &self method': `
enum Color { R, G, B }
impl Color {
  fn of(n: int64) -> Color { if n == 1 { return Color::R; } if n == 2 { return Color::G; } return Color::B; }
  fn code(&self) -> int64 { match self { Color::R => 1, Color::G => 2, Color::B => 3 } }
}
fn main() {
  let c = Color::of(2);
  print(to_string(c.code()));
  print(to_string(Color::of(1).code()));
}
`,
  'assoc fn result passed by reference': `
enum Color { R, G, B }
impl Color {
  fn of(n: int64) -> Color { if n == 1 { return Color::R; } return Color::G; }
  fn code(&self) -> int64 { match self { Color::R => 1, Color::G => 2, Color::B => 3 } }
}
fn take(c: &Color) -> int64 { return c.code(); }
fn main() {
  let c = Color::of(2);
  print(to_string(take(&c)));
}
`,
  'assoc fn returning a payload variant': `
enum V { A(int64), B(int64, int64) }
impl V {
  fn mk(n: int64) -> V { if n > 0 { return V::A(n); } return V::B(n, -n); }
}
fn show(v: &V) -> string {
  match v {
    V::A(x) => "A" + to_string(x),
    V::B(x, y) => "B" + to_string(x) + "," + to_string(y),
  }
}
fn main() {
  let a = V::mk(3);
  let b = V::mk(-4);
  print(show(&a));
  print(show(&b));
}
`,
  'Self::assoc_fn and Self::Variant inside impl': `
enum E { X, Y }
impl E {
  fn parse(s: string) -> E { if s == "x" { return E::X; } return E::Y; }
  fn flip(&self) -> E { match self { E::X => E::Y, E::Y => E::X } }
  fn twice(&self) -> E { return Self::parse("x").flip(); }
}
fn main() {
  let a = E::parse("x");
  print(to_string(a.flip() == E::Y));
  print(to_string(a.twice() == E::X));
}
`,
  'assoc fn on a generic enum': `
enum Opt2<T> { Some(T), Nothing }
impl<T> Opt2<T> {
  fn make(v: T) -> Opt2<T> { return Self::Some(v); }
  fn empty() -> Opt2<T> { return Self::Nothing; }
  fn is_some(&self) -> bool { match self { Self::Some(x) => true, Self::Nothing => false } }
}
fn main() {
  let a: Opt2<int64> = Opt2::make(3);
  match a { Opt2::Some(x) => print("some " + to_string(x)), Opt2::Nothing => print("nothing") }
  let b: Opt2<int64> = Opt2::empty();
  match b { Opt2::Some(x) => print("some " + to_string(x)), Opt2::Nothing => print("nothing") }
  print(to_string(a.is_some()) + " " + to_string(b.is_some()));
}
`,
  'a variant constructor still constructs': `
enum Shape { Dot, Circle(float64) }
impl Shape {
  fn unit() -> Shape { return Shape::Circle(1.0); }
  fn area(&self) -> float64 { match self { Shape::Dot => 0.0, Shape::Circle(r) => 3.141592653589793 * r * r } }
}
fn main() {
  print(to_string(Shape::Circle(2.0).area()));
  print(to_string(Shape::Dot.area()));
  print(to_string(Shape::unit().area()));
}
`,
};

const dir = tmp();
test.after(() => clean(dir));

let n = 0;
for (const [label, src] of Object.entries(CASES)) {
  test(`enum assoc fn, ${label}: the js build matches the interpreter byte for byte`, () => {
    const file = join(dir, `enum_assoc${n++}.ruu`);
    writeFileSync(file, src);
    const want = interp(file);
    assert.equal(want.status, 0, want.err);
    assert.match(want.out, /\S/, 'the case must print something');
    const got = built(file, 'js', dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}
