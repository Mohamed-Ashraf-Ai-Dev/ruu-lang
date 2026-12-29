// A TRAIT OBJECT IS OPAQUE, AND EVERY CONTAINMENT SCAN USED TO SAY "NO" ABOUT IT.
//
// containsSecret, containsFn, containsBorrowedVec, containsJoin and hasReference each walked a type
// and fell to `return false` for a kind they did not know - and `dyn` was one of those kinds. So a
// value whose payload type is chosen at the point it is built answered "holds no secret", "holds no
// function value", "holds no reference" to every rule that asks, which made those rules vacuous on
// the one type that can hide anything.
//
// The verdict is now yes for a trait object, with one exception that is mechanical rather than a
// preference: containsJoin answers NO, because a dyn value is a pointer to a box and copying one
// copies the pointer, not the handle inside it. Answering yes there refused every `for x in
// vec_of_dyn` with "iteration cannot copy concurrency handles", a sentence about a handle that is
// not there - so that control is pinned below beside the refusals.
//
// The message matters as much as the verdict: a dyn value that holds no secret must not be told it
// holds one. The two consumers that would have said that ask isOpaque first and say what is true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-dyn-contains-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function check(src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8', cwd: root });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const TAG = `trait Tag { fn id(&self) -> int64; }
struct P { n: int64 }
impl Tag for P { fn id(&self) -> int64 { return self.n; } }
`;

test('a trait object cannot be compared with ==, and the message says why rather than naming a secret it may not hold', () => {
  const r = check(`${TAG}fn main() {
  let p: Tag = P { n: 1 };
  let q: Tag = P { n: 1 };
  print(to_string(p == q));
}
`, 'dyn-eq');
  assert.notEqual(r.status, 0, 'comparing two trait objects must be refused');
  assert.match(r.out, /E0301/);
  // The old sentence would have been "values containing a 'secret' cannot be compared", which is a
  // statement about a value that holds none. The true reason is that the payload is unknown.
  assert.match(r.out, /a trait object cannot be compared with '=='/);
  assert.match(r.out, /the type behind it is chosen where the value is built/);
  assert.doesNotMatch(r.out, /values containing a 'secret' cannot be compared/, r.out);
});

test('a trait object cannot be converted to a string, for the same reason and with the same honesty', () => {
  const r = check(`${TAG}fn main() {
  let p: Tag = P { n: 1 };
  print(to_string(p));
}
`, 'dyn-tostring');
  assert.notEqual(r.status, 0, 'to_string on a trait object must be refused');
  assert.match(r.out, /E0303/);
  assert.match(r.out, /a trait object cannot be converted to a string/);
  assert.match(r.out, /Call a trait method and format its result instead/);
});

test('a struct that holds a secret is still refused with the sentence that names the secret', () => {
  // The control for the message change: the ordinary secret rule must not have been replaced by the
  // opaque one, and this program holds a secret it can see.
  const r = check(`struct S { pin: secret, n: int64 }
fn mk(a: secret) -> S { return S { pin: a, n: 1 }; }
fn main() {
  let p = mk(secret::from_int(1));
  let q = mk(secret::from_int(1));
  print(to_string(p == q));
}
`, 'secret-eq');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0301/);
  assert.match(r.out, /values containing a 'secret' cannot be compared/);
});

test('control: a Vec of trait objects still iterates and dispatches', () => {
  // This is the program the blanket answer broke: a dyn value is a pointer, so copying it copies
  // the pointer and cannot duplicate a worker handle inside the payload.
  const r = check(`${TAG}fn main() {
  var v: Vec<Tag> = Vec::new();
  v.push(P { n: 1 });
  v.push(P { n: 2 });
  var total: int64 = 0;
  for x in v { total = total + x.id(); }
  print(to_string(total));
}
`, 'dyn-vec-iterate');
  assert.equal(r.status, 0, `iteration over a Vec<dyn Trait> must stay legal: ${r.out}`);
});
