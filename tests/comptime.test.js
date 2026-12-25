// comptime: a constant whose value is computed while the program is compiled, then baked in as a
// literal, so it costs nothing at run time and can be used anywhere a literal can.
//
// The rule the feature is built on: it REFUSES what it cannot evaluate, by name and position, and
// never quietly defers the work to run time. A comptime table that silently becomes a runtime table
// is worse than no comptime at all, because the author believes it is free and it is not.
//
// How it is implemented: the expression is checked for its annotations, run by the interpreter that
// already exists, and the result replaces the expression as a literal. Every later pass - including
// all four backends - sees an ordinary constant, which is why the same program answers the same on
// all of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { interp, built, tmp, clean, RUU, ROOT } from './_fourway.js';

const dirs = [];
const write = (src, name = 'main.ruu') => {
  const d = tmp();
  dirs.push(d);
  const f = join(d, name);
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

const everyBackend = (src) => {
  const file = write(src);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  const answers = { interpreter: i.out };
  const d = tmp();
  dirs.push(d);
  for (const be of ['js', 'llvm', 'wasm']) {
    const b = built(file, be, d);
    assert.ok(!b.buildFailed, `${be} refused the program: ${b.err}`);
    assert.equal(b.status, 0, `${be} exited ${b.status}: ${b.err}`);
    answers[be] = b.out;
  }
  return answers;
};

const agree = (src, expected) => {
  for (const [be, out] of Object.entries(everyBackend(src))) assert.equal(out, expected, `${be} printed something else`);
};

const diagnostics = (src) => {
  const r = spawnSync(process.execPath, [RUU, 'check', write(src)], { encoding: 'utf8', cwd: ROOT });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('a comptime constant is computed once, and the program prints the value, on every backend', () => {
  agree(`
fn twice(n: int64) -> int64 { return n * 2; }
comptime const SIZE: int64 = twice(21);
fn main() { print(to_string(SIZE)); }
`, '42\n');
});

test('the computation may be a loop, which is the reason to have the feature at all', () => {
  agree(`
fn sum_squares(n: int64) -> int64 {
  var s: int64 = 0;
  var i: int64 = 1;
  while (i <= n) { s = s + i * i; i = i + 1; }
  return s;
}
comptime const CHECK: int64 = sum_squares(100);
fn main() { print(to_string(CHECK)); }
`, '338350\n');
});

test('a comptime value is an ordinary constant once it is baked in', () => {
  // Not `const DOUBLE: int64 = SIZE * 2` here: the llvm backend only accepts a const whose value is
  // a literal, so a const initialised from another const is refused there for reasons that have
  // nothing to do with comptime. The claim this test makes is the one the feature owns - the value
  // is usable in ordinary code - so it is written where all four backends accept it.
  agree(`
fn twice(n: int64) -> int64 { return n * 2; }
comptime const SIZE: int64 = twice(21);
fn main() { print(to_string(SIZE)); print(to_string(SIZE * 2)); }
`, '42\n84\n');
});

test('an expression that needs a capability at run time is refused, naming it and its position', () => {
  const { code, out } = diagnostics(`
comptime const N: int64 = os::args().len() as int64;
fn main() { print(to_string(N)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /comptime constant 'N' could not be evaluated while the program was compiled/, out);
  assert.match(out, /os::args needs the capability/, out);
});

test('a value that is not a literal is refused by name, not deferred to run time', () => {
  const { code, out } = diagnostics(`
comptime const V: Vec<int64> = Vec::new();
fn main() { print(to_string(V.len())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /computed a value that is not a literal/, out);
  assert.match(out, /has to be a number, a string, a bool or none/, out);
});

test('a string can be built at compile time', () => {
  agree(`
comptime const BANNER: string = "ruu" + " " + "1.1";
fn main() { print(BANNER); }
`, 'ruu 1.1\n');
});

test('when the expression does not type-check, the error it reports is the real one', () => {
  // The evaluator walks annotations the checker wrote; if the program does not type-check there are
  // no annotations, and its own complaint ("cannot read properties of undefined") describes the mess
  // rather than the mistake. The message has to carry the checker's error, which names what the
  // author wrote and where.
  const { code, out } = diagnostics(`
comptime const H: int64 = string::byte_at("abc", 0) as int64;
fn main() { print(to_string(H)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /unknown name 'string::byte_at'/, out);
  assert.doesNotMatch(out, /Cannot read properties|Cannot mix BigInt/, out);
});

test('a compile-time hash matches the published FNV-1a 32-bit vectors', () => {
  // The point of an example like this is that a person can check it. FNV-1a 32-bit of "" is
  // 0x811c9dc5 and of "foobar" is 0xbf9cf968, both published; the program never runs the loop,
  // because the values are computed while it is compiled.
  agree(`
fn fnv1a32(text: string) -> int64 {
  let b = binary::from_utf8(text);
  let n = binary::len(b) as int64;
  var h: int64 = 2166136261;
  var i: int64 = 0;
  while (i < n) {
    let byte = match binary::get(b, i as uint64) {
      Result::Ok(v) => v as int64,
      Result::Err(_) => 0 as int64,
    };
    h = ((h ^ byte) * 16777619) & 4294967295;
    i = i + 1;
  }
  return h;
}
comptime const EMPTY: int64 = fnv1a32("");
comptime const FOO: int64 = fnv1a32("foobar");
fn main() { print(to_string(EMPTY)); print(to_string(FOO)); }
`, '2166136261\n3214735720\n');
});
