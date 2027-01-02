// `a + b` WHERE a AND b ARE YOUR OWN TYPE. Before this, `impl Add for V` was refused with
// "unknown trait 'Add'" (E0101) and the operator itself with "operator '+' cannot be applied to V
// and V" (E0201), so a program with a complex number, a matrix, a money type or a fixed-point type
// wrote `add(a, b)` by hand and could not write the operator at all.
//
// The numbers are chosen so a reader checks them in his head: (3+4i) + (1-2i) = 4+2i.
//
// WHAT IS NEW IS ONE SENTENCE, NOT A MECHANISM: the trait is a declaration in the prelude, the impl
// is an ordinary impl, and the operator is rewritten into the method call it means - `a + b` becomes
// `a.add(b)` in the checker - so all four backends run it without knowing that operators can be
// overloaded. Remove the OP_TRAITS entry in the checker and this file goes red with E0201, which is
// the state the language was in before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.operator-traits-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

const PROGRAM = `struct V { re: int64, im: int64 }

impl Add for V {
  fn add(self, o: V) -> V {
    return V { re: self.re + o.re, im: self.im + o.im };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: -2 };
  let c = a + b;
  print(to_string(c.re));
  print(to_string(c.im));
}
`;

const WANT = '4\n2';

test('a + b on a user type on the interpreter', () => {
  const p = write('op.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a + b on a user type on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`op-${backend}.ruu`, PROGRAM);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT);
  });
}

// The differential that matters most for this change: the built-in operators did not move. An int
// addition, a string concatenation and a Vec comparison all still mean what they meant, because the
// user-operator path is entered only for a struct that impls the trait.
test('built-in arithmetic, concatenation and comparison are unchanged', () => {
  const p = write('builtin.ruu', `fn main() {
  let a: int64 = 40;
  let b: int64 = 2;
  print(to_string(a + b));
  print("x" + "y");
  var v: Vec<int64> = Vec::new();
  v.push(1);
  print(to_string(v == v));
}
`);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '42\nxy\ntrue');
});

// THE OPERANDS ARE EVALUATED ONCE, measured rather than reasoned. The operator is rewritten into a
// method call inside binResult, which re-enters the checker for the call - so a move-only operand
// could in principle record its move twice, which would be a spurious E0701 on a legal program, or
// change what the compiled code frees.
//
// Two shapes, same program, one line apart: `let c = a + b;` and `let c = a.add(b);`. Both must
// compile with no diagnostic at all, print the same answer, exit 0 under the leak shim (a non-zero
// exit is the double-free signal), and allocate the same number of blocks. A doubled evaluation that
// reached the compiled code would move one of those numbers, and a doubled move record would show up
// as the first thing: a diagnostic on the operator form that the method form does not have.
const MOVE_ONLY = (op) => `struct Bag { items: Vec<int64> }

impl Add for Bag {
  fn add(self, o: Bag) -> Bag {
    var m = self.items;
    for x in o.items { m.push(x); }
    return Bag { items: m };
  }
}

fn main() {
  var i: int64 = 0;
  var total: int64 = 0;
  while (i < 2000) {
    var a: Bag = Bag { items: Vec::new() };
    a.items.push(1);
    var b: Bag = Bag { items: Vec::new() };
    b.items.push(2);
    let c = ${op};
    total = total + c.items.len() as int64;
    i = i + 1;
  }
  print(to_string(total));
}
`;

test('a move-only operand is evaluated once: the operator and the method allocate the same', (t) => {
  if (!process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  const cc = spawnSync('cc', ['--version'], { stdio: 'ignore' });
  if (cc.status !== 0) return t.skip('no C compiler: the allocation counter is built from tools/leak/mtrack_live.c');
  const so = join(dir, 'mtrack_live.so');
  const sc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(sc.status, 0, sc.stdout + sc.stderr);
  const run = (label, op) => {
    const p = write(`move-${label}.ruu`, MOVE_ONLY(op));
    const out = join(dir, `out-${label}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    // No diagnostic at all: not a warning, not an E0701, nothing.
    assert.doesNotMatch(b.stderr, /error\[|warning\[/, `${label} compiled with a diagnostic:\n${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 240000, env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, `${label} exited ${r.status}: a block was freed while still owned\n${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+).*allocs=(\d+)/.exec(r.stderr);
    assert.ok(m, `${label}: no counter line:\n${r.stderr}`);
    return { total: m[1], bytes: m[2], allocs: m[3], out: r.stdout.trim() };
  };
  const plus = run('plus', 'a + b');
  const method = run('method', 'a.add(b)');
  assert.equal(plus.out, method.out);
  assert.equal(plus.out, '4000');
  assert.equal(plus.allocs, method.allocs, `the operator allocates ${plus.allocs} blocks and the method ${method.allocs}`);
  assert.equal(plus.total, method.total, `live blocks differ: operator ${plus.total}, method ${method.total}`);
  assert.equal(plus.bytes, method.bytes);
});

// `-` IS THE NEAR COPY OF `+`, and the answer a reader checks in his head is (3+4i) - (1-2i) = 2+6i.
const SUB_PROGRAM = `struct V { re: int64, im: int64 }

impl Sub for V {
  fn sub(self, o: V) -> V {
    return V { re: self.re - o.re, im: self.im - o.im };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: -2 };
  let s = a - b;
  print(to_string(s.re));
  print(to_string(s.im));
}
`;

test('a - b on a user type on the interpreter', () => {
  const p = write('sub.ruu', SUB_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '2\n6');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a - b on a user type on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`sub-${backend}.ruu`, SUB_PROGRAM);
    const out = join(dir, `out-sub-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '2\n6');
  });
}

// `+` still works beside it, so adding a second operator did not replace the first.
test('the two operators are independent: + and - on the same type', () => {
  const p = write('both.ruu', `struct V { re: int64, im: int64 }
impl Add for V {
  fn add(self, o: V) -> V { return V { re: self.re + o.re, im: self.im + o.im }; }
}
impl Sub for V {
  fn sub(self, o: V) -> V { return V { re: self.re - o.re, im: self.im - o.im }; }
}
fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: -2 };
  let s = a + b;
  let d = a - b;
  print(to_string(s.re));
  print(to_string(s.im));
  print(to_string(d.re));
  print(to_string(d.im));
}
`);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '4\n2\n2\n6');
});

// `/` RETURNS Self, and what its own zero means is the type's contract - with one rule that is not
// optional: a type that cannot answer a zero divisor must TRAP with a position, never return a
// sentinel that flows onward. The complex type divides by the norm, so (3+4i) / (1-2i) = -1+2i is
// exact and a reader checks it in his head; dividing by 0+0i reaches the integer division by zero
// and traps at the source position of the division inside the impl.
const DIV_PROGRAM = `struct V { re: int64, im: int64 }

impl Div for V {
  fn div(self, o: V) -> V {
    let d = o.re * o.re + o.im * o.im;
    return V { re: (self.re * o.re + self.im * o.im) / d, im: (self.im * o.re - self.re * o.im) / d };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: -2 };
  let q = a / b;
  print(to_string(q.re));
  print(to_string(q.im));
}
`;

const DIV_BY_ZERO = `struct V { re: int64, im: int64 }

impl Div for V {
  fn div(self, o: V) -> V {
    let d = o.re * o.re + o.im * o.im;
    return V { re: (self.re * o.re + self.im * o.im) / d, im: (self.im * o.re - self.re * o.im) / d };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let z: V = V { re: 0, im: 0 };
  let q = a / z;
  print(to_string(q.re));
}
`;

test('a / b on a user type on the interpreter', () => {
  const p = write('div.ruu', DIV_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '-1\n2');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a / b on a user type on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`div-${backend}.ruu`, DIV_PROGRAM);
    const out = join(dir, `out-div-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '-1\n2');
  });
}

// The contract, asserted rather than described: a zero divisor is a TRAP with a position, and the
// position is inside the impl - line 6 column 54 is the `/ d` that divides by zero - not a sentinel.
//
// ALL FOUR BACKENDS, and the same three facts on each: the exit code, empty stdout, and the exact
// position. A trap that lost its position would still exit non-zero, and the position is the whole
// point of the ruling, so `notEqual(status, 0)` alone would pass a worse compiler. The position is
// written out rather than matched as `\d+` for the same reason: 6:54 is the `d` the type author
// divided by, and a fixture that accepts any column cannot tell a reader where the trap happened.
const DIV_TRAP = /divzero\.ruu:6:54: runtime error \[divzero\] division by zero/;

test('dividing by the type\'s own zero traps with a position, and never returns a sentinel', () => {
  const p = write('divzero.ruu', DIV_BY_ZERO);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, DIV_TRAP);
  assert.equal(r.stdout.trim(), '');
});

// The same program through the three compiled backends. A backend that cannot run here FAILS the
// case by name instead of skipping it: a skipped backend inside a four-backend assertion is a
// three-backend assertion wearing a four's name, and this is the one claim in this file where the
// number of backends is the claim.
for (const backend of ['js', 'llvm', 'wasm']) {
  test(`dividing by the type's own zero traps on ${backend}`, () => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) {
      assert.fail('llvm did not run: RUU_ZIG is not set, so this case would pass without testing the backend it names. Set RUU_ZIG (CI does, .github/workflows/ci.yml) or run the other three backends');
    }
    const p = write('divzero.ruu', DIV_BY_ZERO);
    const out = join(dir, `out-divzero-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, DIV_TRAP);
    assert.equal(r.stdout.trim(), '');
  });
}

// `%` IS THE THIRD OF THE SAME SHAPE, with the same contract as `/`: the type answers for its own
// zero, and a type that cannot must trap with a position. (3+4i) % (1+2i) is 1 + (-2)i - the norm is
// 5, 3*1+4*2 is 11 and 11 mod 5 is 1, and 4*1-3*2 is -2, which mod 5 is -2 - so a reader checks both
// numbers by hand rather than trusting the output.
const REM_PROGRAM = `struct V { re: int64, im: int64 }

impl Rem for V {
  fn rem(self, o: V) -> V {
    let d = o.re * o.re + o.im * o.im;
    return V { re: (self.re * o.re + self.im * o.im) % d, im: (self.im * o.re - self.re * o.im) % d };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: 2 };
  let r = a % b;
  print(to_string(r.re));
  print(to_string(r.im));
}
`;

test('a % b on a user type on the interpreter', () => {
  const p = write('rem.ruu', REM_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1\n-2');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a % b on a user type on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`rem-${backend}.ruu`, REM_PROGRAM);
    const out = join(dir, `out-rem-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '1\n-2');
  });
}

test('a remainder by the type\'s own zero traps with a position', () => {
  const p = write('remzero.ruu', REM_PROGRAM.replace('V { re: 1, im: 2 }', 'V { re: 0, im: 0 }'));
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /remzero\.ruu:6:\d+: runtime error \[divzero\] remainder by zero/);
  assert.equal(r.stdout.trim(), '');
});

// `a == b` WHERE a AND b ARE YOUR OWN TYPE, and the type's equality is its own rule. The struct
// carries a `cached` field so the two comparisons a reader can check by hand disagree with what
// structural equality would say: `a` and `b` are equal to the impl (same re and im) and different
// field-by-field (99 against 0). That is the whole reason an overridable `==` exists, and it is why
// the first line of output would be `false` without the impl rather than an error.
const EQ_PROGRAM = `struct V { re: int64, im: int64, cached: int64 }

impl Eq for V {
  fn eq(self, o: V) -> bool {
    return self.re == o.re && self.im == o.im;
  }
}

fn main() {
  let a: V = V { re: 1, im: 2, cached: 99 };
  let b: V = V { re: 1, im: 2, cached: 0 };
  let c: V = V { re: 1, im: 3, cached: 99 };
  print(to_string(a == b));
  print(to_string(a != b));
  print(to_string(a == c));
  print(to_string(a != c));
}
`;

// Four backends, one answer, and a backend that cannot run FAILS by name rather than skipping: the
// claim here is that the same program gives the same answer everywhere.
const buildAndRun = (backend, name, prog) => {
  if (backend === 'llvm' && !process.env.RUU_ZIG) {
    assert.fail(`llvm did not run: RUU_ZIG is not set, so this case would pass without testing the backend it names. Set RUU_ZIG (CI does, .github/workflows/ci.yml) or run the other three backends`);
  }
  const p = write(`${name}.ruu`, prog);
  const out = join(dir, `out-${name}-${backend}`);
  const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
  return spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
};

test('a == b on a user type on the interpreter, where the impl disagrees with the fields', () => {
  const p = write('eq.ruu', EQ_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'true\nfalse\nfalse\ntrue');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a == b on a user type on ${backend}`, () => {
    const r = buildAndRun(backend, 'eq', EQ_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'true\nfalse\nfalse\ntrue');
  });
}

// THE FALL-THROUGH, asserted so a later change cannot quietly make the impl the only `==`: a struct
// with no impl is compared structurally, field by field, which is what it has always done.
test('a struct with no impl is still compared field by field', () => {
  const prog = `struct W { re: int64, im: int64 }

fn main() {
  let a: W = W { re: 1, im: 2 };
  let b: W = W { re: 1, im: 2 };
  let c: W = W { re: 1, im: 3 };
  print(to_string(a == b));
  print(to_string(a == c));
  print(to_string(a != c));
}
`;
  const p = write('eqplain.ruu', prog);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'true\nfalse\ntrue');
});

// `!=` IS THE NEGATION OF THE SAME CALL, never a second method: a type cannot be given two ways to
// disagree with itself. `ne` is not a method of `Eq`, and the refusal names it at its position.
test('a type cannot declare its own != beside eq', () => {
  const prog = `struct V { re: int64 }

impl Eq for V {
  fn ne(self, o: V) -> bool {
    return true;
  }
}

fn main() {
  let a: V = V { re: 1 };
  print(to_string(a == a));
}
`;
  const p = write('eqne.ruu', prog);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /eqne\.ruu:4:3: error\[E0222\]: 'ne' is not a method of trait 'Eq'/);
  assert.match(r.stderr, /eqne\.ruu:3:1: error\[E0220\]: impl of 'Eq' is missing method 'eq'/);
});

// `Eq` ON A PRIMITIVE IS REFUSED, and the refusal says why rather than calling the trait unknown: an
// equality a program can redefine on `int64` would let two equal numbers compare unequal.
test('impl Eq is refused on a primitive, with its own code and a position', () => {
  const prog = `impl Eq for int64 {
  fn eq(self, o: int64) -> bool {
    return false;
  }
}

fn main() {
  print(to_string(1 == 1));
}
`;
  const p = write('eqprim.ruu', prog);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /eqprim\.ruu:1:6: error\[E0247\]: 'Eq' cannot be implemented for the primitive type 'int64'/);
  assert.doesNotMatch(r.stderr, /unknown trait/);
});

// TOTALITY, which is the contract the method carries: `==` answers for every pair of values, so it
// can be used where a match arm uses it. The struct holds a string, so it is not Copy: the operator
// consumes exactly what the call consumes, and `a` and `b` are both still usable afterwards.
const EQ_MATCH = `struct S { name: string, tag: int64 }

impl Eq for S {
  fn eq(self, o: S) -> bool {
    return self.name == o.name;
  }
}

fn main() {
  let a: S = S { name: "x", tag: 1 };
  let b: S = S { name: "x", tag: 2 };
  match a.tag {
    1 => print(to_string(a == b)),
    _ => print("no"),
  }
  print(a.name);
  print(b.name);
}
`;

test('a == b inside a match arm, on a type that is not Copy, leaves both values usable', () => {
  const p = write('eqmatch.ruu', EQ_MATCH);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'true\nx\nx');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a == b inside a match arm on ${backend}`, () => {
    const r = buildAndRun(backend, 'eqmatch', EQ_MATCH);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'true\nx\nx');
  });
}

// `a * b` WHERE a AND b ARE YOUR OWN TYPE, and the numbers are the row's own worked example:
// (3+4i) * (1-2i) = 11 - 2i, because 3*1 - 4*(-2) is 11 and 3*(-2) + 4*1 is -2. A reader checks both
// in his head, and `a * ONE` is the identity a reader checks without any table at all.
const MUL_PROGRAM = `struct V { re: int64, im: int64 }

impl Mul for V {
  fn mul(self, o: V) -> V {
    return V { re: self.re * o.re - self.im * o.im, im: self.re * o.im + self.im * o.re };
  }
}

fn main() {
  let a: V = V { re: 3, im: 4 };
  let b: V = V { re: 1, im: -2 };
  let p = a * b;
  print(to_string(p.re));
  print(to_string(p.im));
  let one: V = V { re: 1, im: 0 };
  let q = a * one;
  print(to_string(q.re));
  print(to_string(q.im));
}
`;

test('a * b on a user type on the interpreter', () => {
  const p = write('mul.ruu', MUL_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '11\n-2\n3\n4');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a * b on a user type on ${backend}`, () => {
    const r = buildAndRun(backend, 'mul', MUL_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '11\n-2\n3\n4');
  });
}

// THE BOUNDARY, named rather than discovered later: the operator means the method, and `mul` takes
// the type, so `a * 2` is refused on either side rather than silently converting the number into a
// value of the type. A type that wants to scale by a number writes `mul_int` and calls it.
test('a user type times a number is refused on either side, and says so', () => {
  const right = `struct V { re: int64 }

impl Mul for V {
  fn mul(self, o: V) -> V {
    return V { re: self.re * o.re };
  }
}

fn main() {
  let a: V = V { re: 3 };
  let n: int64 = 2;
  let b = a * n;
  print(to_string(b.re));
}
`;
  const p = write('mulscalar.ruu', right);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /mulscalar\.ruu:12:13: error\[E0201\]: operator '\*' cannot be applied to V and int64/);

  const left = right.replace('let b = a * n;', 'let b = n * a;');
  const p2 = write('mulscalarleft.ruu', left);
  const r2 = spawnSync(process.execPath, [ruu, 'run', p2], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /mulscalarleft\.ruu:12:13: error\[E0201\]: operator '\*' cannot be applied to int64 and V/);
});

// `for x in v` WHERE v IS THE PROGRAM'S OWN TYPE. A type that offers `fn iter(&self) -> iter::Iter<T>`
// can be walked: the loop is the one that method returns, so the checker rewrites `for x in b` into
// `for x in b.iter()` and the existing iter::Iter loop does the rest. Nothing new is built - no
// trait, no second loop, no backend work.
//
// The order is the type's own: a Bag walks its items in the order it holds them, and the five
// numbers here are the ones a reader sees in the literal. The loop BORROWS: `b` is used after it,
// which is the rule the four built-in kinds already follow - a Vec, a string, bytes and a range all
// survive their loop, so a user type that consumed would make `for` mean two different things.
const FOR_PROGRAM = `import iter;

struct Bag { items: Vec<int64> }

impl Bag {
  fn iter(&self) -> iter::Iter<int64> {
    return iter::from_vec(&self.items);
  }
}

fn main() {
  let b: Bag = Bag { items: Vec::from([1, 3, 4, 5, 8]) };
  var s: int64 = 0;
  for x in b { print(to_string(x)); s = s + x; }
  print(to_string(s));
  print(to_string(b.items.len()));
}
`;

test('for over a user type on the interpreter, and the collection survives the loop', () => {
  const p = write('foruser.ruu', FOR_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`for over a user type on ${backend}`, () => {
    const r = buildAndRun(backend, 'foruser', FOR_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5');
  });
}

// THE REFUSAL THE DESUGAR REMOVES, so the fixture measures the feature: a type with no `iter` is
// still refused with the same E0214 the language gave before, at the same place.
test('a type with no iter method is still refused, with the same refusal', () => {
  const prog = `struct Tree { root: int64 }

fn main() {
  let t: Tree = Tree { root: 1 };
  for x in t { print(to_string(x)); }
}
`;
  const p = write('fornone.ruu', prog);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /fornone\.ruu:5:12: error\[E0214\]: cannot iterate over Tree/);
});

// A TREE WALKED IN ORDER, on all four backends. The tree holds its nodes in one Vec and its children
// as INDICES, so the walk reads through `&self` and copies an index rather than a node: the state is
// a stack of the nodes it has descended through and the node it is standing on, and each item is
// computed when it is asked for. `for x in t` over it prints 1, 3, 4, 5, 8 - the in-order walk of
// that tree - and the tree is still usable afterwards.
//
// `absent` is the sentinel: an index equal to the node count stands for "no child", and it is the
// node count rather than -1 because an index is unsigned, so there is no -1 to mean nothing.
const INDEX_TREE_PROGRAM = `import iter;

struct Node { value: int64, left: uint64, right: uint64 }

struct Tree { nodes: Vec<Node>, root: uint64 }

impl Tree {
  fn iter(&self) -> iter::Iter<int64> {
    var stack: Vec<uint64> = Vec::new();
    let absent: uint64 = self.nodes.len() as uint64;
    var cur: uint64 = self.root;
    let f = || -> ?int64 {
      var descending: bool = true;
      while descending {
        if cur < absent {
          stack.push(cur);
          cur = self.nodes[cur].left;
        } else {
          descending = false;
        }
      }
      if stack.len() == 0 { return none; }
      let i = core::unwrap(stack.pop());
      cur = self.nodes[i].right;
      return self.nodes[i].value;
    };
    return iter::Iter { next: f };
  }
}

fn main() {
  var nodes: Vec<Node> = Vec::new();
  nodes.push(Node { value: 5, left: 1, right: 4 });
  nodes.push(Node { value: 3, left: 2, right: 3 });
  nodes.push(Node { value: 1, left: 5, right: 5 });
  nodes.push(Node { value: 4, left: 5, right: 5 });
  nodes.push(Node { value: 8, left: 5, right: 5 });
  let t: Tree = Tree { nodes: nodes, root: 0 };
  var s: int64 = 0;
  for x in t { print(to_string(x)); s = s + x; }
  print(to_string(s));
  print(to_string(t.nodes.len()));
}
`;

test('a tree held as indices is walked in order on the interpreter', () => {
  const p = write('indextree.ruu', INDEX_TREE_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a tree held as indices is walked in order on ${backend}`, () => {
    const r = buildAndRun(backend, 'indextree', INDEX_TREE_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5');
  });
}

// THE TREE. A binary search tree holding 5, 3, 8, 1 and 4, walked with `for x in t`, prints
// 1, 3, 4, 5, 8 - sorted, because that is what an in-order walk of that tree is, and every number is
// checkable by drawing the tree. The walk is a real state machine: the iter closure carries a stack
// of the nodes it has descended through and the node it is standing on, which is why it is a walk
// and not a copy of the contents into a list.
//
// The loop BORROWS: `t.value` still reads 5 after the loop, and a `for x in v` over a Vec leaves
// `v.len()` at 3, which is the measurement the borrow ruling rests on. Both are asserted here
// rather than described in a message.
const TREE_PROGRAM = `import iter;

struct Tree { value: int64, left: ?Tree, right: ?Tree }

impl Tree {
  fn iter(&self) -> iter::Iter<int64> {
    var stack: Vec<Tree> = Vec::new();
    var cur: ?Tree = *self;
    let f = || -> ?int64 {
      var descending: bool = true;
      while descending {
        match cur {
          none => { descending = false; }
          t => { let n = core::unwrap(t); stack.push(n); cur = n.left; }
        }
      }
      if stack.len() == 0 { return none; }
      let node = core::unwrap(stack.pop());
      cur = node.right;
      return node.value;
    };
    return iter::Iter { next: f };
  }
}

fn tree() -> Tree {
  let one: Tree = Tree { value: 1, left: none, right: none };
  let four: Tree = Tree { value: 4, left: none, right: none };
  let three: Tree = Tree { value: 3, left: one, right: four };
  let eight: Tree = Tree { value: 8, left: none, right: none };
  return Tree { value: 5, left: three, right: eight };
}

fn main() {
  let t: Tree = tree();
  var s: int64 = 0;
  for x in t { print(to_string(x)); s = s + x; }
  print(to_string(s));
  print(to_string(t.value));
  let v: Vec<int64> = Vec::from([1, 2, 3]);
  for y in v { s = s + y; }
  print(to_string(v.len()));
}
`;

test('for over a binary tree walks it in order, and the tree survives the loop', () => {
  const p = write('fortree.ruu', TREE_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5\n3');
});

// ALL FOUR BACKENDS, the same eight lines. This program used to be refused on llvm and wasm at
// `var cur: ?Tree = *self;` - a copy of a struct containing an optional-of-aggregate taken through
// a `&` dereference - which is the line every user writes to walk a tree without consuming it, and
// that refusal is fixed in the backends rather than worked around here - llvm 9b365435a, an
// optional that holds an aggregate can be cloned - and this case is the proof: red on llvm and wasm
// at the sha before that fix, green at the sha after it. The copy stays: it is the
// natural way to write the walk, and a fixture that avoided it would stop measuring the shape a
// program actually uses.
for (const backend of ['js', 'llvm', 'wasm']) {
  test(`for over a binary tree on ${backend}`, () => {
    const r = buildAndRun(backend, 'fortree', TREE_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '1\n3\n4\n5\n8\n21\n5\n3');
  });
}

// THE TRAIT METHOD IN THE LIBRARY, which is what the operator traits were for: a type that says
// what its own order is gets sorted by it, without the caller passing a comparator.
// `impl Ord for Money { fn cmp(&self, o: Money) -> int64 }` and `colls::sort_with(&v)` sort by it.
//
// The tags make stability checkable by eye: 250:1 and 250:3 have equal cents, and 1 comes before 3
// in the input, so a stable sort keeps them in that order; 100:2 and 100:4 the same. An unstable
// sort of four items would usually still get this right, which is why the case is written with two
// equal pairs rather than one.
const ORD_PROGRAM = `import colls;

struct Money { cents: int64, tag: int64 }

impl Ord for Money {
  fn cmp(&self, o: Money) -> int64 {
    return self.cents - o.cents;
  }
}

fn main() {
  var v: Vec<Money> = Vec::new();
  v.push(Money { cents: 250, tag: 1 });
  v.push(Money { cents: 100, tag: 2 });
  v.push(Money { cents: 250, tag: 3 });
  v.push(Money { cents: 100, tag: 4 });
  let s = colls::sort_with(&v);
  var i: uint64 = 0;
  while i < s.len() { print(to_string(s[i].cents) + ":" + to_string(s[i].tag)); i = i + 1; }
}
`;

test('a type with its own order is sorted by it, stably, on the interpreter', () => {
  const p = write('ordsort.ruu', ORD_PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '100:2\n100:4\n250:1\n250:3');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a type with its own order is sorted by it on ${backend}`, () => {
    const r = buildAndRun(backend, 'ordsort', ORD_PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '100:2\n100:4\n250:1\n250:3');
  });
}
