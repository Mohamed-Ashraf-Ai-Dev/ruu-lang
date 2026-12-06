// A method may hand back a borrow of a field it was given by reference, and the three receiver
// spellings are different things, not one rule with three names:
//
//   fn get(&self) -> &int32      accepted: the referent belongs to the caller and outlives the call
//   fn get(self) -> &int32       refused (E0703): a by-value receiver is copied into the call and
//                                dies with it, the same escape as returning a borrow of a by-value
//                                parameter
//   fn get(self) -> int32        accepted: reading a field out of the copy is fine
//
// The `&self` case is what every accessor is written as, and it works through a call too
// (`fn use(h: &H) -> &int32 { let r = h.get(); return r; }`). The program at the end runs on the
// interpreter, js and llvm, so a backend that loses the reference is caught here rather than by a
// user. GRAMMAR.md states the three spellings; this file pins what they do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-receiver-ref-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const H = 'struct H { n: int32 } ';

test('a &self method may return a borrow of its own field', () => {
  assert.deepEqual(codes(H + 'impl H { fn get(&self) -> &int32 { return &self.n; } } fn main() { let h = H { n: 2 }; print(to_string(*h.get())); }'), []);
  // and through a call: the reference is passed on, not stored
  assert.deepEqual(codes(H + 'impl H { fn get(&self) -> &int32 { return &self.n; } } fn use(h: &H) -> &int32 { let r = h.get(); return r; } fn main() { let h = H { n: 2 }; print(to_string(*use(&h))); }'), []);
});

test('a by-value receiver cannot hand back a borrow of itself', () => {
  // the receiver is copied into the call, so the reference would outlive what it borrows: the same
  // rule as a by-value parameter, and the message says so
  const found = checkSource(H + 'impl H { fn get(self) -> &int32 { return &self.n; } } fn main() { let h = H { n: 2 }; print(to_string(*h.get())); }').diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(found.map((d) => d.code), ['E0703']);
  assert.match(found[0].message, /belongs to this call/);
  assert.deepEqual(codes(H + 'fn f(h: H) -> &int32 { return &h.n; } fn main() { let h = H { n: 2 }; print(to_string(*f(h))); }'), ['E0703']);
});

test('a by-value receiver may read its own field', () => {
  assert.deepEqual(codes(H + 'impl H { fn get(self) -> int32 { return self.n; } } fn main() { let h = H { n: 2 }; print(to_string(h.get())); }'), []);
});

test('a &T parameter may return a borrow of its field', () => {
  assert.deepEqual(codes(H + 'fn f(h: &H) -> &int32 { return &h.n; } fn main() { let h = H { n: 2 }; print(to_string(*f(&h))); }'), []);
});

const SRC = `struct H { n: int32 }
impl H {
  fn get(&self) -> &int32 { return &self.n; }
}
fn use(h: &H) -> &int32 { let r = h.get(); return r; }
fn main() {
  let h = H { n: 2 };
  print(to_string(*h.get()));
  print(to_string(*use(&h)));
}
`;
const WANT = '2\n2\n';

function runOn(backend) {
  const file = join(dir, 'recv.ruu');
  writeFileSync(file, SRC);
  if (backend === 'interp') {
    const r = ruu('run', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, WANT, 'interpreter');
    return;
  }
  const out = join(dir, `recv-${backend}`);
  const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = backend === 'js'
    ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 })
    : spawnSync(join(out, 'program'), { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT, backend);
}

test('a &self accessor runs on the interpreter', () => runOn('interp'));
test('a &self accessor runs on js', () => runOn('js'));
test('a &self accessor runs on llvm', { skip: !ZIG && 'needs RUU_ZIG' }, () => runOn('llvm'));
