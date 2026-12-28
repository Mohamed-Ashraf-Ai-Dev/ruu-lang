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
import { writeFileSync, readFileSync } from 'node:fs';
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

// WHAT A COMPTIME EXPRESSION MAY REACH IS A RULE ABOUT THE BUILD, NOT ABOUT PURITY: a build must be
// a function of its sources, and a value that came from a file, the clock, the arguments, the network
// or a random source makes the same sources produce different binaries.
//
// THIS TEST USED TO PIN A DIFFERENT REFUSAL. It asserted that os::args failed with "os::args needs
// the capability", which was the capability gate catching it while the evaluator ran - true for
// arguments by luck, and false for files and the clock, which were quietly allowed. The refusal now
// comes from the comptime rule itself, before the evaluator runs, so the message names the reason
// that is actually the reason and the check covers every capability rather than the one that
// happened to fail on its own.
test('an expression that needs a capability at run time is refused, naming it and its position', () => {
  const { code, out } = diagnostics(`
comptime const N: int64 = os::args().len() as int64;
fn main() { print(to_string(N)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /comptime constant 'N' calls 'os::args', which needs the 'os\.args' capability/, out);
  // The position is the CALL, not the constant: a refusal that points at the declaration sends a
  // person to the line above the one they have to change.
  assert.match(out, /:2:27:/, out);
});

test('a comptime constant cannot read a file, and the refusal names the call and its position', () => {
  const { code, out } = diagnostics(`
comptime const S: string = core::unwrap(fs::read_text("note.txt"));
fn main() { print(S); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /calls 'fs::read_text', which needs the 'fs\.read' capability/, out);
  assert.match(out, /:2:41:/, out);
});

test('a comptime constant cannot read the clock', () => {
  const { code, out } = diagnostics(`
comptime const N: int64 = time::now_millis() as int64;
fn main() { print(to_string(N)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /calls 'time::now_millis', which needs the 'time\.clock' capability/, out);
  assert.match(out, /:2:27:/, out);
});

test('a comptime constant cannot reach the network', () => {
  const { code, out } = diagnostics(`
comptime const S: string = net::http_get("http://127.0.0.1:1/") ?? "x";
fn main() { print(S); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /calls 'net::http_get', which needs the 'net\.connect' capability/, out);
});

// The check follows calls into the program's own functions, because a read one frame down is the
// same read. Without this the rule would be a rule about spelling rather than about the build.
test('a read hidden behind a helper function is still refused, at the line that reads', () => {
  const { code, out } = diagnostics(`
fn peek() -> string { return core::unwrap(fs::read_text("note.txt")); }
fn helper() -> string { return peek(); }
comptime const S: string = helper();
fn main() { print(S); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /calls 'fs::read_text', which needs the 'fs\.read' capability/, out);
  // The position is inside peek(), where the read is - not the comptime declaration.
  assert.match(out, /:2:43:/, out);
});

// And the other half of the change: refusing the impure must not cost the pure. A build that is
// reproducible because nothing interesting is allowed at compile time would be a trade nobody asked
// for.
test('the feature the refusal guards still works: a pure function and a table, on every backend', () => {
  everyBackend(`
fn squares(n: int64) -> Vec<int64> {
  var out: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < n { out.push(i * i); i += 1; }
  return out;
}
comptime const T: [int64; 4] = squares(4);
fn main() { print(to_string(T[0]) + " " + to_string(T[3])); }
`);
});

// The property the whole rule exists for, checked the only cheap way there is: build the same source
// twice and compare the bytes. A build that is a function of its sources produces the same binary.
test('two builds of the same source are byte-identical', () => {
  const file = write('fn main() { print("stable"); }\n');
  const outs = [];
  for (const name of ['a', 'b']) {
    const d = tmp();
    dirs.push(d);
    const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${d}`], { encoding: 'utf8', cwd: ROOT });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    outs.push(join(d, 'program'));
  }
  const a = readFileSync(outs[0]);
  const b = readFileSync(outs[1]);
  assert.equal(a.length, b.length, 'the two builds are different lengths');
  assert.ok(a.equals(b), 'the two builds differ');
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

test('a table is generated by a loop at compile time and baked as an array, on every backend', () => {
  agree(`
fn squares(n: int64) -> Vec<int64> {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while (i < n) { v.push(i * i); i = i + 1; }
  return v;
}
comptime const TABLE: [int64; 5] = squares(5);
fn main() { print(to_string(TABLE[0])); print(to_string(TABLE[3])); print(to_string(TABLE[4])); }
`, '0\n9\n16\n');
});

test('a 256-entry CRC-32 table, generated at compile time, matches the published entries, on every backend', () => {
  agree(`
fn crc32_table() -> Vec<int64> {
  var t: Vec<int64> = Vec::new();
  var n: int64 = 0;
  while (n < 256) {
    var c: int64 = n;
    var k: int64 = 0;
    while (k < 8) {
      if ((c & 1) == 1) { c = 0xEDB88320 ^ (c >> 1); } else { c = c >> 1; }
      k = k + 1;
    }
    t.push(c);
    n = n + 1;
  }
  return t;
}
comptime const CRC32: [int64; 256] = crc32_table();
fn main() { print(to_string(CRC32[1])); print(to_string(CRC32[255])); }
`, '1996959894\n755167117\n');
});

test('a table of the wrong length is refused, naming both numbers', () => {
  const { code, out } = diagnostics(`
fn squares(n: int64) -> Vec<int64> {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while (i < n) { v.push(i * i); i = i + 1; }
  return v;
}
comptime const TABLE: [int64; 8] = squares(5);
fn main() { print(to_string(TABLE[0])); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /computed 5 elements, but its type says 8/, out);
  assert.match(out, /never truncated and never padded/, out);
});

test('a table with an element that is not a literal is refused by its index', () => {
  const { code, out } = diagnostics(`
fn rows(n: int64) -> Vec<Vec<int64>> {
  var v: Vec<Vec<int64>> = Vec::new();
  var i: int64 = 0;
  while (i < n) { v.push(Vec::new()); i = i + 1; }
  return v;
}
comptime const TABLE: [Vec<int64>; 2] = rows(2);
fn main() { print(to_string(TABLE[0].len())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0245\]/, out);
  assert.match(out, /element 0 of the comptime constant 'TABLE'/, out);
});

test('llvm and wasm emit an array const as a constant block, not an initializer', () => {
  // This test used to pin the opposite: llvm and wasm refused a const whose value was an array, with
  // "only literal const values are in the <b> backend yet". That refusal predated comptime and is
  // gone - a table is a private constant block of the same eight-byte slots the runtime allocates,
  // so there is nothing to build at run time. The two backends are asserted by name here as well as
  // through `agree`, because this is the test that would notice the refusal coming back.
  const file = write(`
fn squares(n: int64) -> Vec<int64> {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while (i < n) { v.push(i * i); i = i + 1; }
  return v;
}
comptime const TABLE: [int64; 5] = squares(5);
fn main() { print(to_string(TABLE[0])); print(to_string(TABLE[4])); }
`);
  for (const be of ['llvm', 'wasm']) {
    const d = tmp();
    dirs.push(d);
    const b = built(file, be, d);
    assert.ok(!b.buildFailed, `${be} refused the array const: ${b.err}`);
    assert.equal(b.status, 0, `${be} exited ${b.status}: ${b.err}`);
    assert.equal(b.out, '0\n16\n', `${be} printed something else`);
  }
});

test('a bool table reads the right slot on every backend, not the byte after it', () => {
  // The trap this exists for: every slot in a table is EIGHT bytes, because that is what the runtime
  // allocates and what every load expects. A `[N x i1]` constant would be N bytes, so the first
  // element would read correctly and every one after it would read the wrong slot. Alternating
  // values make that visible: the wrong stride reads true, true, true, true or worse.
  agree(`
fn flags(n: int64) -> Vec<bool> {
  var v: Vec<bool> = Vec::new();
  var i: int64 = 0;
  while (i < n) { v.push((i % 2) == 0); i = i + 1; }
  return v;
}
comptime const F: [bool; 4] = flags(4);
fn main() {
  print(to_string(F[0])); print(to_string(F[1])); print(to_string(F[2])); print(to_string(F[3]));
}
`, 'true\nfalse\ntrue\nfalse\n');
});

test('a table of strings reads and is not freed, on the interpreter, js and llvm', () => {
  // A string element's slot holds the pointer's bits, so the table is a constant block of ptrtoint
  // values rather than a `[N x ptr]` array whose stride would be 4 on a 32-bit target. Reading one
  // into a binding must not free it: the pointer points into the program's constant data, and
  // freeing that is a crash with no obvious cause. Measured on llvm with the allocation counter at
  // n=2,000 and 4,000: 1 block / 4,096 B at both sizes, flat, so the read neither leaks nor frees.
  const src = `
fn names() -> Vec<string> {
  var v: Vec<string> = Vec::new();
  v.push("alpha");
  v.push("beta");
  return v;
}
comptime const NAMES: [string; 2] = names();
fn main() {
  print(NAMES[0]);
  print(NAMES[1]);
  var i: int64 = 0;
  while (i < 3) { let s = NAMES[1]; print(s); i = i + 1; }
}
`;
  const expected = 'alpha\nbeta\nbeta\nbeta\nbeta\n';
  const file = write(src);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  assert.equal(i.out, expected, 'interpreter printed something else');
  for (const be of ['js', 'llvm']) {
    const d = tmp();
    dirs.push(d);
    const b = built(file, be, d);
    assert.ok(!b.buildFailed, `${be} refused the program: ${b.err}`);
    assert.equal(b.status, 0, `${be} exited ${b.status}: ${b.err}`);
    assert.equal(b.out, expected, `${be} printed something else`);
  }
});

test('wasm refuses a table of strings by name, because a pointer cannot go in a static initializer', () => {
  // Not a comptime refusal and not a table refusal: the interpreter, js and llvm bake a table of
  // strings, and wasm's clang rejects `ptrtoint` in a static initializer outright. The refusal is by
  // name and says what does work, rather than arriving as "unsupported expression in static
  // initializer" from the C compiler under it.
  const file = write(`
fn names() -> Vec<string> {
  var v: Vec<string> = Vec::new();
  v.push("alpha");
  return v;
}
comptime const NAMES: [string; 1] = names();
fn main() { print(NAMES[0]); }
`);
  const d = tmp();
  dirs.push(d);
  const b = built(file, 'wasm', d);
  assert.ok(b.buildFailed, 'wasm built a table of strings, so this refusal is stale');
  const text = `${b.err}${b.out ?? ''}`;
  assert.match(text, /wasm cannot compile Const/, text);
  assert.match(text, /a const table of strings is not in the wasm backend yet/, text);
  assert.match(text, /use a table of numbers, bools or floats/, text);
});
