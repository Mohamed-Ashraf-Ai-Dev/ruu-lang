// A reference copied into a new binding still borrows what it borrowed.
//
// `let b = &w; let r = b;` leaves the borrow of w live until r's last use, exactly as `let r = &w;`
// does, and a block in the way (`let r = { b };`) is the same copy with two braces around it. Before
// this, the copy dropped the origin: a `&mut w` went through while r still read the place, and the
// diagnostic E0702 promises a guarantee the checker was not keeping.
//
// The two mirrors are as important as the two refusals. The first shows the borrow ends at the copy's
// last use rather than at the end of the block, so the mutable borrow after that use is legal. The
// second shows the rule is about references and not about copies: copying a plain value is untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const ZIG = llvmInternals.findZig();

const HEAD = `struct W { n: int64 }
fn touch(w: &mut W) { w.n = w.n + 1; }
`;

// The copy, then a mutable borrow while the copy is still read afterwards.
const COPY = HEAD + `fn main() {
  var w = W { n: 0 };
  let b = &w;
  let r = b;
  touch(&mut w);
  print("{r.n}");
}
`;

// The same copy with a block expression in the way.
const COPY_BLOCK = HEAD + `fn main() {
  var w = W { n: 0 };
  let b = &w;
  let r = { b };
  touch(&mut w);
  print("{r.n}");
}
`;

// The mirror: the copy's last use comes before the mutable borrow, so the borrow is over.
const MIRROR_DEAD = HEAD + `fn main() {
  var w = W { n: 0 };
  let b = &w;
  let r = b;
  print("{r.n}");
  touch(&mut w);
  print("{w.n}");
}
`;

// The mirror: copying a plain value is not a borrow and is not refused.
const MIRROR_VALUE = `fn main() {
  var n: int64 = 3;
  let a = n;
  let b = a;
  print(to_string(a + b));
}
`;

function dir() {
  return mkdtempSync(join(tmpdir(), 'ruu-ref-copy-'));
}

function check(source) {
  const d = dir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, source);
  const r = spawnSync(process.execPath, [ruu, 'check', file], { encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr ?? '' };
}

function buildAndRun(source) {
  const d = dir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, source);
  const b = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(d, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(d, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('a reference copied into a new binding keeps the borrow alive', () => {
  const r = check(COPY);
  assert.equal(r.status, 1, 'the copy must keep the borrow, so the mutable borrow is refused');
  assert.match(r.stderr, /main\.ruu:7:9: error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);
});

test('the same copy with a block in the way is refused the same way', () => {
  const r = check(COPY_BLOCK);
  assert.equal(r.status, 1, 'two braces must not buy a bypass');
  assert.match(r.stderr, /main\.ruu:7:9: error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);
});

test('the borrow ends at the copy last use, so a later mutable borrow builds and runs', { skip: !ZIG && 'Zig unavailable' }, () => {
  assert.equal(buildAndRun(MIRROR_DEAD), '0\n1\n');
});

test('copying a plain value is not a borrow and still builds', { skip: !ZIG && 'Zig unavailable' }, () => {
  assert.equal(buildAndRun(MIRROR_VALUE), '6\n');
});
