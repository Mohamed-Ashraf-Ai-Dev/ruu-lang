// A refusal raised inside the generated-helper layer is keyed by type and has no source node of its
// own: clone, equality and to_string are generated per type, not per expression. The expression that
// needed the helper converts it, so the reader still gets a line and a column instead of a file name
// and a sentence. This pins the clone family: a struct with an optional-of-aggregate field cannot be
// deep-cloned yet, and the refusal must name the call that asked for the clone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

// Line 6 is the clone; the refusal must point there and not at the struct declaration.
const WITH_OPT = `struct Inner { x: int64 }
struct Outer { o: ?Inner }
fn main() {
  let i = Inner { x: 1 };
  let a = Outer { o: i };
  let b = core::clone(a);
  print("{b.o == none}");
}
`;

// The control: the same program with the optional field replaced by a scalar, so the clone is
// supported. It must build and run, which is what makes the refusal about the field and not the
// fixture.
const WITHOUT_OPT = `struct Inner { x: int64 }
struct Outer { o: int64 }
fn main() {
  let a = Outer { o: 1 };
  let b = core::clone(a);
  print("{b.o}");
}
`;

function build(src, name = 'clone_opt.ruu') {
  const d = mkdtempSync(join(tmpdir(), 'ruu-refusal-'));
  writeFileSync(join(d, name), src);
  const b = spawnSync('node', [ruu, 'build', join(d, name), '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  return { d, b };
}

// The equality family: a struct holding ?dyn Shape cannot be compared, because a slot holding a
// trait object has no equality. Line 8 is the comparison.
const EQ_WITH_DYN = `trait Shape { fn area() -> float64; }
struct Sq { w: float64 }
impl Shape for Sq { fn area() -> float64 { return 1.0; } }
struct Holder { s: ?dyn Shape }
fn main() {
  let a = Holder { s: none };
  let b = Holder { s: none };
  let c = a == b;
  print("{c}");
}
`;

// The control: the same struct with an optional int64, which does compare.
const EQ_WITHOUT_DYN = `struct Holder { s: ?int64 }
fn main() {
  let a = Holder { s: none };
  let b = Holder { s: none };
  let c = a == b;
  print("{c}");
}
`;

// The to_string family: a struct holding a trait object has no rendering, because nothing says
// how to print a value whose type is only known at run time. Line 7 is the print.
const TOS_WITH_DYN = `struct Holder { s: dyn Shape }
trait Shape { fn area() -> float64; }
struct Sq { w: float64 }
impl Shape for Sq { fn area() -> float64 { return 1.0; } }
fn main() {
  let h = Holder { s: Sq { w: 2.0 } };
  print("{h}");
}
`;

// The control: the same struct with an optional int64, which does print.
const TOS_WITHOUT_DYN = `struct Holder { s: ?int64 }
fn main() {
  let h = Holder { s: none };
  print("{h}");
}
`;

// The dead branch in the to_string layer, made visible: the checker refuses to_string of anything
// holding a secret before the backend can, so the backend's own secret refusal cannot fire. If this
// rule ever loosens, this test goes red at the same moment that branch comes alive.
const TOS_SECRET = `struct Holder { s: secret }
fn main() {
  let k = crypto::secret_from_bytes(crypto::utf8("0123456789abcdef"));
  let h = Holder { s: crypto::secret_copy(k) };
  print("{h}");
}
`;

test('the helper-layer clone refusal names the line and column of the expression that needed it', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { b } = build(WITH_OPT);
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /clone of an optional holding an aggregate is not in the llvm backend yet/);
  assert.match(out, /clone_opt\.ruu:6:\d+: error\[E-BACKEND\]/);
  assert.match(out, / at 6:\d+:/);
});

test('the same program without the optional field builds and runs', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { d, b } = build(WITHOUT_OPT);
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'));
  assert.equal(String(r.stdout).trim(), '1');
});

// THE NAME MOVED WITH THE REFUSAL. This row was "the helper-layer equality refusal names the line
// and column", and the helper layer no longer refuses: the checker refuses first, with E0301, so the
// backend's message is gone and a name that still points at the helper layer would be a test
// describing a layer that does not do the thing. The property is the same - the refusal names where
// the comparison is - and it is asserted on the position the checker prints.
test('the checker refuses equality on a trait object, naming the line and column', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { b } = build(EQ_WITH_DYN, 'eq_dyn.ruu');
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /a trait object cannot be compared with '=='/);
  assert.match(out, /eq_dyn\.ruu:8:\d+: error\[E0301\]/);
});

test('the same comparison without the trait object builds and prints true', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { d, b } = build(EQ_WITHOUT_DYN, 'eq_dyn.ruu');
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'));
  assert.equal(String(r.stdout).trim(), 'true');
});

// Same move as the equality row above: the checker refuses the conversion with E0303 before the
// backend is reached, so the row asserts the checker's code and the position it prints.
test('the checker refuses to format a struct holding a trait object, naming the line and column', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { b } = build(TOS_WITH_DYN, 'tos_dyn.ruu');
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /a trait object cannot be converted to a string/);
  assert.match(out, /tos_dyn\.ruu:7:\d+: error\[E0303\]/);
});

test('the same struct without the trait object builds and prints', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { d, b } = build(TOS_WITHOUT_DYN, 'tos_dyn.ruu');
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'));
  assert.equal(String(r.stdout).trim(), 'Holder { s: none }');
});

test('the checker refuses to_string of a value holding a secret, with a span', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { b } = build(TOS_SECRET, 'tos_secret.ruu');
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /values containing a 'secret' cannot be converted to a string/);
  assert.match(out, /tos_secret\.ruu:5:\d+: error\[E0303\]/);
  assert.match(out, /\^/);
  assert.doesNotMatch(out, /to_string for a secret is not in the llvm backend/);
});
