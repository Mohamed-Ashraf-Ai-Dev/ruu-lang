// A struct literal that is taken owns its block, and its aggregate fields own theirs. The proof that
// decides this has to answer the same way whether or not the literal is later borrowed by a call: a
// borrow by a callee the non-retaining table names keeps nothing, so it cannot change what the block
// owns. This pins that with the compiler's own field list rather than with a total, because a total
// can match for the wrong reason - the defect this guards against freed the struct block and not its
// field's, which reads like a complete free at the call site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

// The same literal in both: one struct, one fixed-size array field, read once.
const PLAIN = `struct Body { v: [float64; 8] }
fn main() {
  var i = 0;
  var acc = 0.0;
  while (i < 2) {
    let b = Body { v: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] };
    acc = acc + b.v[7];
    i = i + 1;
  }
  print("{acc}");
}
`;

// The same program with the literal borrowed by core::clone, which the non-retaining table names.
const BORROWED = `struct Body { v: [float64; 8] }
fn main() {
  var i = 0;
  var acc = 0.0;
  while (i < 2) {
    let b = Body { v: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] };
    let c = core::clone(&b);
    acc = acc + c.v[7];
    i = i + 1;
  }
  print("{acc}");
}
`;

// The compiler's own decision for the literal bound to `b`, as JSON. RUU_DBG_FIELD prints one line
// per struct free it considers; the line for a literal is the one that names the type.
function fieldList(src, tag) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-fieldfree-'));
  writeFileSync(join(d, 'p.ruu'), src);
  const b = spawnSync('node', [ruu, 'build', join(d, 'p.ruu'), '-o', join(d, 'p'), '--backend=llvm'], {
    env: { ...process.env, RUU_ZIG: ZIG, RUU_DBG_FIELD: '1' },
  });
  const out = String(b.stderr) + String(b.stdout);
  assert.equal(b.status, 0, out);
  const m = out.split('\n').map((l) => /\[structfree\] \S+ b lit:Body fields=(.*)$/.exec(l.trim())).filter(Boolean).pop();
  assert.ok(m, `no field-list line for the literal in the ${tag} fixture:\n${out}`);
  return m[1];
}

test('a borrowed literal keeps the same field free list as an unborrowed one', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const plain = fieldList(PLAIN, 'plain');
  const borrowed = fieldList(BORROWED, 'borrowed');
  assert.equal(plain, borrowed);
  assert.notEqual(plain, '[]', 'the array field must be in the free list, not only the struct block');
});
