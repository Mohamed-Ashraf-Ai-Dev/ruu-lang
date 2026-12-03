import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The string natives live in std/string.js for the interpreter and in the js backend's
// runtime for compiled programs. This runs one program through both and demands the same
// bytes, including the error codes a bad argument comes back with.
const dir = mkdtempSync(join(tmpdir(), 'ruu-math-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'math_natives.ruu');

function runBoth() {
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', program], { encoding: 'utf8' });
  const out = join(dir, 'build');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', program, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  return { interp, js };
}

test('every math native gives the same answer on both backends', () => {
  const { interp, js } = runBoth();
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines[0], '5 5', 'abs_int');
  assert.equal(lines[2], '2.50', 'abs_decimal keeps its scale');
  assert.equal(lines[6], '5 1', 'clamp_int');
  assert.equal(lines[8], '1024 std::overflow', 'pow_int refuses an overflow instead of wrapping');
  assert.equal(lines[11], '6 12', 'gcd and lcm');
  assert.equal(lines[12], '-4 -3 -3 -4', 'div_floor, div_ceil, div_trunc, div_euclid of -7 by 2');
  assert.equal(lines[13], '-1 1', 'rem_trunc and rem_euclid of -7 by 2');
  assert.equal(lines[14], '(-3, -1)', 'div_rem returns the truncated pair');
  assert.equal(lines[15], 'std::div_zero', 'division by zero is an Err, not a trap');
  assert.equal(lines[16], '1.23 1.24', 'round_dec half_up and half_even');
  assert.equal(lines[17], 'std::bad_rounding_mode', 'an unknown rounding mode is refused');
  assert.equal(lines[20], 'Result::Ok(12.340) 12.340 3', 'decimal_parse, format and scale keep trailing zeros');
  assert.equal(lines[22], '1.01', 'decimal_rescale rounds half up');
  assert.equal(lines[25], '0.3333', 'decimal_div names its scale and mode');
  assert.equal(lines[28], 'std::overflow', 'abs of int64 min does not fit');
});

test('the standard library and the backend runtime agree native by native', () => {
  // A missing native in either place shows up as a different line count.
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines.length, 29);
});
