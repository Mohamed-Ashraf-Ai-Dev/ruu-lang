// A read-only borrow of a Vec crosses into C as its element pointer and its element count.
//
// The refusals come first, because the shape is only safe as long as it stays exactly this narrow:
// read-only (a &mut Vec is not this shape), and a borrow (a Vec by value is not this shape either -
// nothing here decides who owns a Vec's buffer across the boundary). The E0901 sentence enumerating
// what an extern "C" parameter may be is the one place a user looks to find out that the shape exists,
// so it is pinned here, verbatim, in the same change that taught the checker the shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/extern-buffer-param');
const dir = mkdtempSync(join(tmpdir(), 'ruu-buf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const MESSAGE = (name) => `extern "C" parameter '${name}' must be a fixed-width integer, float32, float64, bool, string (passed as a pointer and a byte length), a read-only borrow of a Vec of scalars such as &Vec<int64> (passed as the element pointer and the element count, not copied), a callback fn with scalar-or-string parameters and a scalar or unit result, or a struct with only scalar fields (passed by value)`;

function build(file, out, extra = []) {
  return spawnSync('node', [join(root, 'bin/ruu.js'), 'build', join(fixtures, file), '--backend=llvm', `--out=${join(dir, out)}`, ...extra], { encoding: 'utf8', env: process.env });
}

function refusal(file, code, message) {
  const r = build(file, file.replace(/\.ruu$/, ''));
  const text = r.stdout + r.stderr;
  assert.notEqual(r.status, 0, `${file} was accepted; it must be refused\n${text}`);
  assert.match(text, new RegExp(`error\\[${code}\\]`), `${file}: expected ${code}\n${text}`);
  if (message) assert.ok(text.includes(message), `${file}: the refusal must carry the pinned message\n--- wanted ---\n${message}\n--- got ---\n${text}`);
  return text;
}

// --- the shape stays read-only -------------------------------------------------------------
test('an extern "C" parameter that is a mutable borrow of a Vec is refused, with the shape named', () => {
  refusal('mut_refused.ruu', 'E0901', MESSAGE('xs'));
});

test('an extern "C" parameter that is a Vec by value is still refused: this shape is a borrow, not a handover', () => {
  refusal('byval_refused.ruu', 'E0901', MESSAGE('xs'));
});

// --- the borrow is what makes handing out the buffer safe ------------------------------------
test('the checker refuses growing a Vec while a borrow of it is live', () => {
  refusal('grow_borrowed.ruu', 'E0705');
});

test('the checker refuses moving a Vec while a borrow of it is live', () => {
  refusal('move_borrowed.ruu', 'E0704');
});

// --- and the shape works ---------------------------------------------------------------------
test('a &Vec<int64> parameter reaches C as the Vec\'s own buffer and its live length', () => {
  let zig = false;
  try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); zig = true; } catch { zig = false; }
  assert.ok(zig, 'zig is missing: this fixture cannot be built and must not be skipped');
  const lib = join(dir, 'libbufsum.a');
  const cc = spawnSync(process.env.RUU_ZIG || 'zig', ['cc', '-O2', '-c', join(fixtures, 'bufsum.c'), '-o', join(dir, 'bufsum.o')], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);
  const ar = spawnSync('ar', ['rcs', lib, join(dir, 'bufsum.o')], { encoding: 'utf8' });
  assert.equal(ar.status, 0, ar.stdout + ar.stderr);

  const b = build('buffer_ok.ruu', 'ok', [`--link=${lib}`]);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = spawnSync(join(dir, 'ok/program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  // 1+2+3, then the same Vec after two pushes: the count is read per call, and the Vec is still the
  // caller's - it is not consumed, emptied or moved by the call.
  assert.deepEqual(run.stdout.trim().split('\n'), ['first=6', 'second=15', 'len=5'], run.stdout);

  // No copy: the argument is a pointer loaded out of the Vec's own block (data at offset 16), handed
  // straight to the call. This is a read of the emitted IR, not a measurement.
  const ir = readFileSync(join(dir, 'ok/program.ll'), 'utf8');
  const callAt = ir.indexOf('call i64 @ruu_test_bufsum(ptr ');
  assert.ok(callAt > 0, 'the call to the C function is not in the IR');
  const before = ir.slice(0, callAt).split('\n').slice(-12).join('\n');
  assert.match(before, /getelementptr i8, ptr %\w+, i64 16/, `the buffer is not loaded from the Vec block:\n${before}`);
  assert.doesNotMatch(before, /memcpy|ruu_rt_alloc/, `something was copied or allocated at the call site:\n${before}`);
});
