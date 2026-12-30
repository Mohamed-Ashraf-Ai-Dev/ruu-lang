// A generated unit must be composable with a copy of itself.
//
// On 26 Dec the dispatched 400-program differential came back red on two seeds, both refused by the
// front end with E0102 "method 'show' is already defined for 'int32'". Seed 149346 drew traitprim
// twice, and each draw declared `fn show` on int32: the trait name carried the instance number and
// the method name did not, so the second draw redefined a method on a shared receiver type.
//
// The language rule is real and the same on all four backends (measured 26 Dec: two traits, each
// with `fn show` for int32, is refused by the interpreter, js, llvm and wasm) - a method name is
// unique per receiver type. So the unit had to carry its instance number into the method name.
//
// THE CASE BELOW FAILS IF THE FIX IS REVERTED: with a fixed method name, two instances of the unit
// produce E0102 and the build exits non-zero. It draws the same unit twice on purpose, because a
// single draw is the one case that never collided.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genProgram } from '../tools/indep/gen.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function buildsTwice(unit) {
  assert.ok(zigOk, 'zig is missing: this test is the only guard that a unit can be drawn twice, and it must not be skipped silently');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-compose-')); dirs.push(dir);
  // units: 2 with only one unit named draws THAT unit twice, with uid 0 and uid 1 - the exact shape
  // seed 149346 produced by chance.
  const prog = genProgram(1, { only: unit, units: 2 });
  assert.equal(prog.units.length, 2, `the generator drew ${prog.units.length} instance(s) of ${unit}, so this test is not measuring two of them`);
  const src = join(dir, 'p.ruu');
  writeFileSync(src, prog.source);
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=js', '-o', join(dir, 'out')],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG || 'zig' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, src: prog.source };
}

for (const unit of ['traitprim', 'dynvecelem']) {
  test(`two instances of ${unit} in one program are accepted by the front end`, () => {
    const r = buildsTwice(unit);
    assert.doesNotMatch(r.out, /E0102|already defined/, `two instances of ${unit} collide on a declaration name, so the generator can draw a program the front end refuses:\n${r.out.slice(0, 800)}`);
    assert.equal(r.status, 0, `${unit} drawn twice did not build for js (exit ${r.status}), so a seed that draws it twice tests nothing:\n${r.out.slice(0, 800)}`);
  });
}
