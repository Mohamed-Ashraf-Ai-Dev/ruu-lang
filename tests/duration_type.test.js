// duration:: - a value with a unit, addition and subtraction, comparison and a text form.
//
// Every case pins the exact text on both backends: duration.ruu is pure Ruu, so a duration cannot print
// one way on js and another on llvm. Millisecond precision is the floor because that is what
// time::now_millis carries; arithmetic is checked by the language, so an overflow is an error rather
// than a wrapped number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
// Inside the tree so `import duration;` resolves, and not named duration.ruu: a program named after
// the module it imports resolves to itself and finds no exports.
const dir = mkdtempSync(join(root, 'tests', '.dur-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const SRC = `import duration;
fn main() {
  print(duration::to_string(&duration::plus(&duration::from_hours(1), &duration::from_minutes(30))));
  print(duration::to_string(&duration::from_millis(0)));
  print(duration::to_string(&duration::from_millis(0 - 65000)));
  print(duration::to_string(&duration::from_millis(250)));
  print(duration::to_string(&duration::from_days(2)));
  print(duration::to_compact(&duration::from_millis(3725250)));
  print(duration::to_compact(&duration::from_millis(0 - 90000)));
  let a = duration::from_hours(1);
  let b = duration::from_minutes(30);
  print(to_string(duration::compare(&a, &b)) + "," + to_string(duration::compare(&a, &a)) + "," + to_string(duration::compare(&b, &a)));
  print(to_string(duration::millis(&duration::between_millis(1000, 4500))));
  print(to_string(duration::millis(&duration::minus(&a, &b))));
  print(duration::to_string(&duration::abs(&duration::from_millis(0 - 90000))));
  print(to_string(duration::in_minutes(&duration::from_seconds(90))));
  print(to_string(duration::is_zero(&duration::zero())) + "," + to_string(duration::is_negative(&duration::from_millis(0 - 1))));
}
`;

const WANT = [
  '1h 30m', '0ms', '-1m 5s', '250ms', '2d', '1h2m5s250ms', '-1m30s',
  '1,0,-1', '3500', '1800000', '1m 30s', '1', 'true,true',
].join('\n');

for (const backend of ['js', 'llvm']) {
  test(`duration prints exactly this on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'prog.ruu');
    writeFileSync(f, SRC);
    const out = join(dir, `prog-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT, r.stdout);
  });
}
