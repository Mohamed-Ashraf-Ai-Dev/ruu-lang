import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// REFERENCE.md:82-83 states the shift rule in both directions, and nothing in the suite asserted
// either of them before this file: "`<<` discards the bits shifted out, like C: `int8` 127 `<<` 1 is
// -2. Only a shift count at or past the width of the type traps (`shift by 8 is out of range for
// int8`)." The trap message appeared in no test, and the shift assertions that did exist were
// arithmetic values, so a backend that trapped on every shift, or on none, passed the suite.
//
// The expected values come from that line and from nowhere else. The position of the trap is the
// shift expression, which the reference does not specify, so it is pinned as measured on all four
// backends rather than presented as a documented rule.
const dir = mkdtempSync(join(tmpdir(), 'ruu-shift-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
let n = 0;
const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;

// Every backend against the interpreter: stdout bytes, exit status and the trap position.
function all4(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = spawnSync(process.execPath, [RUU, 'run', p], { encoding: 'utf8' });
  const rows = [];
  for (const b of ['js', 'llvm', 'wasm']) {
    const out = join(dir, `o${n++}-${b}`);
    const build = spawnSync(process.execPath, [RUU, 'build', p, `--backend=${b}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(build.status, 0, `${b} compiles it: ${build.stdout}${build.stderr}`);
    const r = b === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    rows.push({ name: b, r });
  }
  for (const { name, r } of rows) {
    assert.equal(r.stdout, interp.stdout, `${name} prints what the interpreter prints`);
    assert.equal(r.status, interp.status, `${name} exits like the interpreter`);
    assert.equal(at(r.stderr), at(interp.stderr), `${name} traps at the same position`);
  }
  return interp;
}

test('a shift that discards bits wraps, and a count below the width does not trap', () => {
  const r = all4(`fn main() {
  let a: int8 = 127;
  print(to_string(a << 1));
  let b: int8 = 1;
  print(to_string(b << 7));
  let u: uint8 = 255;
  print(to_string(u << 1));
  let v: int8 = 127;
  let k: uint32 = 7;
  print(to_string(v << k));
}
`);
  assert.equal(r.status, 0, `no trap: every count here is below the width, and it read:\n${r.stderr}`);
  assert.deepEqual(r.stdout.trimEnd().split('\n'), ['-2', '-128', '254', '-128'],
    'REFERENCE.md:82 - << discards the bits shifted out, like C, so int8 127 << 1 is -2');
});

test('a run-time shift count at the width traps with the message the reference states', () => {
  const r = all4(`fn main() {
  let a: int8 = 1;
  let s: uint32 = 8;
  print(to_string(a << s));
}
`);
  assert.notEqual(r.status, 0, 'a count at the width traps');
  assert.match(at(r.stderr) ?? '', /:4:21: runtime error \[overflow\] shift by 8 is out of range for int8$/,
    `REFERENCE.md:83 - the trap names the count and the type, and it reads:\n${r.stderr}`);
});

test('a literal count at the width traps at run time, not at compile time', () => {
  const r = all4(`fn main() {
  let a: int8 = 1;
  print(to_string(a << 8));
}
`);
  assert.notEqual(r.status, 0, 'a literal count at the width traps too');
  assert.match(at(r.stderr) ?? '', /:3:21: runtime error \[overflow\] shift by 8 is out of range for int8$/,
    `a literal count is still a run-time trap, and it reads:\n${r.stderr}`);
});

test('a negative count traps the same way, which the reference does not state', () => {
  // REFERENCE.md:83 gives only the upper bound ("at or past the width"). The lower bound is
  // UNSPECIFIED as of 11 Dec 2026: all four backends trap with the same message and position, so
  // this fixture pins what the tree does rather than presenting it as a documented rule. Without
  // this case a compiled backend that accepted a negative count while the interpreter rejected it
  // would look correct to the three tests above: removing the negative bound from both shift checks
  // in compiler/backend/runtime.js leaves those three green and reds only this one.
  const r = all4(`fn main() {
  let a: int8 = 1;
  let s: int64 = -1;
  print(to_string(a << s));
}
`);
  assert.notEqual(r.status, 0, 'a negative count traps');
  assert.match(at(r.stderr) ?? '', /:4:21: runtime error \[overflow\] shift by -1 is out of range for int8$/,
    `a negative count is rejected by all four backends today, and it reads:\n${r.stderr}`);
});
