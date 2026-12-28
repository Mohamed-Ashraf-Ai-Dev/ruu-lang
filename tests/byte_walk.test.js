// WALKING BYTES: `for b in string::bytes(s)` over a string's own storage, and `for b in w` over a
// `[uint8]` window. They are one lowering - a (pointer, length) walk with a one-byte load - so they
// live in one file, and an edit that fixes one and breaks the other should fail one test rather than
// pass two.
//
// WHY THIS FILE EXISTS. 663 landed six green cases on four backends and none of them walked a
// window, so the gap sat one call away from a certified feature. On the landed tree `for b in w`
// crashed the compiler on the interpreter and js ("Cannot mix BigInt and other types") and answered
// 0 instead of 795 on llvm and wasm - a program the checker accepted, giving a wrong answer on the
// two backends a shipped app uses. The assertion below is that same program.
//
// The numbers are the bytes of "héllo": 104 + 195 + 169 + 108 + 108 + 111 = 795, and 6 bytes for
// five characters, so the loop is over bytes and not over characters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.byte-walk-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

// The window half: a function that walks the window it was handed.
const WINDOW = `fn tag(s: [uint8]) -> int64 {
  var sum: int64 = 0;
  for b in s { sum = sum + (b as int64); }
  return sum;
}
fn main() {
  print(to_string(tag("héllo")));
}
`;

// The string half: the same walk over the string's own storage, no binary::from_utf8 in sight.
const STRING = `fn main() {
  let s: string = "héllo";
  var sum: int64 = 0;
  var n: int64 = 0;
  for b in string::bytes(s) { sum = sum + (b as int64); n = n + 1; }
  print(to_string(sum));
  print(to_string(n));
}
`;

const run = (p, extra = []) => spawnSync(process.execPath, [ruu, 'run', p, ...extra], { encoding: 'utf8', timeout: 120000, cwd: dir });
const build = (p, backend, out) => spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
const exec = (backend, out) => {
  const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
  return spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
};

test('a window is walked byte by byte on the interpreter', () => {
  const r = run(write('w.ruu', WINDOW));
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '795');
});

test('a string is walked byte by byte on the interpreter', () => {
  const r = run(write('s.ruu', STRING));
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '795\n6');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a window is walked byte by byte on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`w-${backend}.ruu`, WINDOW);
    const out = join(dir, `out-w-${backend}`);
    const b = build(p, backend, out);
    assert.equal(b.status, 0, b.stderr);
    const r = exec(backend, out);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '795');
  });

  test(`a string is walked byte by byte on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`s-${backend}.ruu`, STRING);
    const out = join(dir, `out-s-${backend}`);
    const b = build(p, backend, out);
    assert.equal(b.status, 0, b.stderr);
    const r = exec(backend, out);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '795\n6');
  });
}

// The boundary: as a loop's iterator it walks bytes where they are, and as a value it is refused,
// because a value that outlived the loop would be a borrow of the string that this design does not
// have. A refusal nobody tests is the clause that goes unreachable.
test('string::bytes is a loop iterator, not a value', () => {
  const p = write('v.ruu', `fn main() {
  let s: string = "abc";
  let it = string::bytes(s);
  print("x");
}
`);
  const r = run(p);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0225/);
  assert.match(r.stderr, /string::bytes is the iterator of a for loop, not a value/);
});
