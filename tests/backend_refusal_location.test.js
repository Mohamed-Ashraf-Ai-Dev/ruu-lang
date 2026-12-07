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

function build(src) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-refusal-'));
  writeFileSync(join(d, 'clone_opt.ruu'), src);
  const b = spawnSync('node', [ruu, 'build', join(d, 'clone_opt.ruu'), '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  return { d, b };
}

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
