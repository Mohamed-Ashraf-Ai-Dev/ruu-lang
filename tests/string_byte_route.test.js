// A string is read as bytes, and until now nothing said so. Two costs came out of that, and this
// test pins both.
//
// The first is a refusal that pointed at the wrong function. `s.byte_at(0)` has no method, so the
// near-miss suggester looked for the nearest library name and offered `string::byte_len(s, ...)` -
// a function that returns a LENGTH and takes one argument, so a reader who followed the advice got
// an arity error next. The hint now names the route that works.
//
// The second is that the route was undocumented, and an undocumented capability is one the next
// lane concludes is missing: the row that asked for this sat for eighteen days because the string
// section of REFERENCE.md said how to count bytes and never how to read one.
//
// The numbers are the original use case: the four bytes of an OpenType tag, read out of a string.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.byte-route-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const BYTE = `fn byte(r: Result<uint8>) -> int64 {
  match r { Ok(v) => { return v as int64; } Err(e) => { return -1; } }
}
fn main() {
  let tag = "cmap";
  let b = binary::from_utf8(tag);
  let n = binary::len(b);
  print(to_string(string::byte_len(tag)));
  print(to_string(n));
  var i: uint64 = 0;
  var sum: int64 = 0;
  while (i < n) {
    let v = byte(binary::get(b, i));
    print(to_string(v));
    sum = sum + v;
    i = i + 1;
  }
  print(to_string(sum));
}
`;

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('reading a byte off a string is refused with the route that works, not a length function', () => {
  const p = write('probe.ruu', 'fn main() {\n  let s = "abc";\n  print(to_string(s.byte_at(0)));\n}\n');
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E0225\]: type 'string' has no method 'byte_at'/);
  assert.match(r.stderr, /binary::from_utf8/);
  assert.match(r.stderr, /binary::get/);
  assert.doesNotMatch(r.stderr, /string::byte_len\(s, \.\.\.\)/);
  // The three gates on the route, each asserted separately: a future edit that shortens the advice
  // should fail here rather than send the next reader into the same arity error this row came from.
  assert.match(r.stderr, /Result<uint8>/);
  assert.match(r.stderr, /match on Ok and Err/);
  assert.match(r.stderr, /neither \?\? nor unwrap_or/);
  assert.match(r.stderr, /from_utf8 copies the string/);
});

test('the four bytes of a tag, read out of a string, on the interpreter', () => {
  const p = write('tag.ruu', BYTE);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.stdout.trim(), '4\n4\n99\n109\n97\n112\n417');
});

for (const backend of ['js', 'llvm']) {
  test(`the four bytes of a tag on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`tag-${backend}.ruu`, BYTE);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '4\n4\n99\n109\n97\n112\n417');
  });
}
