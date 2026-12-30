// A bytes value can be walked: `for b in data { }` yields the bytes as uint8.
//
// The shortest path a person takes to real data is fs::read_bytes, which returns a bytes value -
// and until this there was no way to walk what it returns. The only route was an index and a
// binary::get per byte, which returns a Result that has to be matched on every single byte, so the
// first file-reading program in the language was a while loop, an index and a match per byte.
//
// The numbers are the original use case, checkable by hand: the four bytes of the OpenType tag
// "cmap" are 99, 109, 97 and 112, there are four of them, and they sum to 417.
//
// WHAT THIS DOES NOT DO, and the commit says so too: it does not remove the copy that
// binary::from_utf8 makes of a string. Walking a string still goes through that copy, and a
// zero-copy view of a string's storage is the borrowed-view question (slices), not this.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.iter-bytes-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const WALK = `fn main() {
  let b = binary::from_utf8("cmap");
  var n: int64 = 0;
  var sum: int64 = 0;
  for x in b {
    print(to_string(x as int64));
    sum = sum + (x as int64);
    n = n + 1;
  }
  print(to_string(n));
  print(to_string(sum));
}
`;

// Three bytes, walked to a count of three - the smallest check that the loop runs once per byte
// and not once per element of something else.
const THREE = `fn main() {
  let b = binary::from_utf8("abc");
  var n: int64 = 0;
  for x in b { n = n + 1; }
  print(to_string(n));
}
`;

const WANT = '99\n109\n97\n112\n4\n417';

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('a bytes value is walked once per byte on the interpreter', () => {
  const p = write('walk.ruu', WALK);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

test('three bytes walk to a count of three', () => {
  const p = write('three.ruu', THREE);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.stdout.trim(), '3');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a bytes value is walked the same way on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`walk-${backend}.ruu`, WALK);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT);
  });
}

test('a string is still not iterable: this loop is for bytes, not text', () => {
  const p = write('str.ruu', 'fn main() {\n  let s = "abc";\n  for c in s { print(c); }\n}\n');
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E0214\]: cannot iterate over string/);
});
