// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The llvm backend lowers the float and int helpers that run inside pixel and sample loops
// (min/max/abs/sqrt of a float, min/max of an int) and the float-to-integer cast to
// instructions. Each one used to be a C runtime call, and each one still has to answer
// exactly as the interpreter does, including where it fails: a bad sqrt, a bad abs and an
// out-of-range cast must trap with the interpreter's message and the interpreter's line and
// column, because the whole reason the runtime call survives on the cold edge is that
// promise. The value half and the trap half below are the same claim from two sides.
//
// Every row is one line: to add the next boundary, add a row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const zig = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'hotmath-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// [tag, expression, what the interpreter prints for it]
const VALUES = [
  ['max_12', 'math::max_float(1.0, 2.0)', '2.0'],
  ['max_21', 'math::max_float(2.0, 1.0)', '2.0'],
  ['min_12', 'math::min_float(1.0, 2.0)', '1.0'],
  ['min_21', 'math::min_float(2.0, 1.0)', '1.0'],
  // NaN wins in both helpers, on either side: the runtime's rule, not the hardware's.
  ['max_nan_a', 'math::max_float(0.0 / 0.0, 1.0)', 'NaN'],
  ['max_nan_b', 'math::max_float(1.0, 0.0 / 0.0)', 'NaN'],
  ['min_nan_a', 'math::min_float(0.0 / 0.0, 1.0)', 'NaN'],
  ['min_nan_b', 'math::min_float(1.0, 0.0 / 0.0)', 'NaN'],
  // -0 is below +0: read the sign of the pick back as 1/x.
  ['max_z', '1.0 / math::max_float(0.0 - 0.0 - 0.0, 0.0)', 'Infinity'],
  ['min_z', '1.0 / math::min_float(0.0 - 0.0 - 0.0, 0.0)', 'Infinity'],
  ['abs_neg', 'math::abs_float(0.0 - 3.5)', '3.5'],
  ['abs_pos', 'math::abs_float(3.5)', '3.5'],
  ['sqrt2', 'math::sqrt_float(2.0) * math::sqrt_float(2.0)', '2.0000000000000004'],
  ['imin', 'math::min_int(0 - 5, 7) as int64', '-5'],
  ['imax', 'math::max_int(0 - 5, 7) as int64', '7'],
  // The cast's band is [lo, hi + 1): inside it converts, outside it takes the runtime call.
  ['i32_top', '(2147483647.0 as int32) as int64', '2147483647'],
  ['i32_top_in', '(2147483647.5 as int32) as int64', '2147483647'],
  ['i32_bottom', '((0.0 - 2147483648.0) as int32) as int64', '-2147483648'],
  ['i32_below_bottom', '((0.0 - 2147483648.5) as int32) as int64', '-2147483648'],
  ['u32_top', '(4294967295.0 as uint32) as int64', '4294967295'],
  ['u32_top_in', '(4294967295.5 as uint32) as int64', '4294967295'],
  ['i64_big', '1.0e18 as int64', '1000000000000000000'],
  ['trunc', '3.99 as int64', '3'],
  ['trunc_neg', '(0.0 - 3.99) as int64', '-3'],
];

// [expression, line, column, message] - the position is the fixture's own: the expression sits
// on line 2 of the program below, and the column is where the interpreter puts the failure.
const TRAPS = [
  ['math::sqrt_float(0.0 - 1.0)', 2, 11, 'runtime error [std] math::sqrt_float: sqrt_float needs a non-negative finite float64 (std::bad_arg)'],
  ['math::abs_float(1.0 / 0.0)', 2, 11, 'runtime error [std] math::abs_float: abs_float needs a finite float64 (std::bad_arg)'],
  ['(2147483648.0 as int32)', 2, 25, 'runtime error [overflow] integer overflow: 2147483648 does not fit in int32'],
  ['(4294967296.0 as uint32)', 2, 25, 'runtime error [overflow] integer overflow: 4294967296 does not fit in uint32'],
  ['((0.0 - 2147483649.0) as int32)', 2, 33, 'runtime error [overflow] integer overflow: -2147483649 does not fit in int32'],
  ['((0.0 / 0.0) as int64)', 2, 24, 'runtime error [cast] cannot convert NaN to int64'],
];

function source(body) {
  return `fn main() {\n${body}\n}\n`;
}

function interpret(file) {
  return spawnSync(process.execPath, [resolve('bin/ruu.js'), 'run', file], { encoding: 'utf8' });
}

function buildLlvm(file, out) {
  const b = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
}

// The same build on a named backend, returning the IR it emitted. Both backends write program.ll
// next to the artifact they assemble from it.
function buildIr(file, out, backend) {
  const b = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${backend}: ${b.stderr}`);
  return readFileSync(join(out, 'program.ll'), 'utf8');
}

// A call, not the declaration: every std native is declared whether it is used or not.
function calls(ll, sym) {
  return (ll.match(new RegExp(`call [^\\n]*@${sym.replace(/\./g, '\\.')}\\(`, 'g')) ?? []).length;
}

// The instruction half, checked against one backend's IR. The backend is named in every message,
// so a failure says which emitter stopped lowering rather than only that this file went red.
function assertLowered(ll, backend) {
  // min and max have no failure case, so no call to them survives anywhere.
  for (const sym of ['ruu_std_max_float', 'ruu_std_min_float', 'ruu_std_max_int', 'ruu_std_min_int']) {
    assert.equal(calls(ll, sym), 0, `${backend}: ${sym} is still emitted as a call`);
  }
  // abs, sqrt and the cast keep exactly one call each - the cold edge - and carry the instruction.
  assert.equal(calls(ll, 'ruu_std_sqrt_float'), 1, `${backend}: sqrt keeps one cold-edge call`);
  assert.equal(calls(ll, 'llvm.sqrt.f64'), 1, `${backend}: sqrt is an instruction on the hot path`);
  assert.equal(calls(ll, 'ruu_std_abs_float'), 1, `${backend}: abs keeps one cold-edge call`);
  assert.ok(calls(ll, 'llvm.fabs.f64') >= 2, `${backend}: abs is an instruction on the hot path`);
  assert.equal(calls(ll, 'ruu_rt_f64_to_int'), 1, `${backend}: the cast keeps one cold-edge call`);
  assert.ok(/fptosi double/.test(ll), `${backend}: the cast is an instruction on the hot path`);
}

// One program that calls every lowered helper inside a loop, so both backends are asked the same
// question and the loop keeps the calls in the IR instead of letting them be folded away.
const IR_BODY = [
  '  var s: float64 = 0.0;',
  '  var i: int64 = 0;',
  '  while i < 3 {',
  '    s = math::max_float(s, math::min_float(1.0, 2.0));',
  '    s = s + math::abs_float(math::sqrt_float(2.0));',
  '    i = math::max_int(i, math::min_int(3, 4)) + (s as int64);',
  '  }',
  '  print("{s} {i}");',
].join('\n');

// The `file:line:col:` a runtime error names, as numbers.
function position(stderr) {
  const m = /:(\d+):(\d+): runtime error/.exec(stderr);
  return m ? { line: Number(m[1]), col: Number(m[2]) } : null;
}

test('the lowered float and int helpers print what the interpreter prints', { skip: !zig ? 'zig is not available' : false }, () => {
  const file = join(dir, 'values.ruu');
  writeFileSync(file, source(VALUES.map(([tag, expr]) => `  print("${tag} {${expr}}");`).join('\n')));
  const a = interpret(file);
  assert.equal(a.status, 0, a.stderr);
  const b = buildLlvm(file, join(dir, 'values-llvm'));
  assert.equal(b.status, 0, b.stderr);
  // Byte for byte first: that is the claim, and it holds even if the expected column below drifts.
  assert.equal(b.stdout, a.stdout);
  // Then the table, so a change in both is still caught.
  assert.deepEqual(a.stdout.trimEnd().split('\n'), VALUES.map(([tag, , out]) => `${tag} ${out}`));
});

// The two tests above are parity: they hold whether the helper is an instruction or a call,
// because the runtime call it replaced answered the same way. This one is the other half - that
// the helpers really are instructions - so removing the lowering, which would cost the speed and
// keep the pixels, fails here instead of passing quietly.
test('the llvm backend emits the helpers as instructions, not calls', { skip: !zig ? 'zig is not available' : false }, () => {
  const file = join(dir, 'ir.ruu');
  writeFileSync(file, source(IR_BODY));
  const out = join(dir, 'ir-llvm');
  assertLowered(buildIr(file, out, 'llvm'), 'llvm');
  // And the program still prints what the interpreter prints.
  const a = interpret(file);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.stdout, a.stdout);
});

// The wasm backend has no emitter of its own: it assembles the same generator's IR for wasm32-wasi
// (see the header of compiler/backend/wasm.js), so the lowering has to be there as well. This is
// asserted on its own rather than by looping over both backends, because "one generator produces
// both" is a property of the code and not a test: the day wasm gets its own emitter, this line is
// what notices, and it fails by the backend's name.
test('the wasm backend emits the same lowered helpers', { skip: !zig ? 'zig is not available' : false }, () => {
  const file = join(dir, 'ir-wasm.ruu');
  writeFileSync(file, source(IR_BODY));
  const out = join(dir, 'ir-wasm');
  assertLowered(buildIr(file, out, 'wasm'), 'wasm');
  // And the module assembled from that IR still prints what the interpreter prints.
  const a = interpret(file);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `wasm: ${r.stderr}`);
  assert.equal(r.stdout, a.stdout);
});

test('a lowered helper that fails still names the interpreter\'s line and column', { skip: !zig ? 'zig is not available' : false }, () => {
  TRAPS.forEach(([expr, line, col, message], i) => {
    const file = join(dir, `trap${i}.ruu`);
    writeFileSync(file, source(`  let v = ${expr};\n  print("{v}");`));
    const a = interpret(file);
    assert.notEqual(a.status, 0, `${expr} did not trap on the interpreter`);
    assert.equal(position(a.stderr)?.line, line, `interpreter line for ${expr}`);
    assert.equal(position(a.stderr)?.col, col, `interpreter column for ${expr}`);
    const b = buildLlvm(file, join(dir, `trap${i}-llvm`));
    assert.notEqual(b.status, 0, `${expr} did not trap in the llvm build`);
    // The location is compared as numbers, so a message that matches while the position drifts fails.
    assert.deepEqual(position(b.stderr), { line, col }, `llvm position for ${expr}`);
    assert.equal(b.stderr.trimEnd(), a.stderr.trimEnd(), `llvm message for ${expr}`);
    assert.ok(b.stderr.includes(message), `llvm message text for ${expr}`);
  });
});
