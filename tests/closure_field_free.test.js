// A struct field whose type is a function frees the closure environment through the same field walk
// that frees a Vec field: the block behind the field is an environment with a flags word, so the
// plain free would leave its header bytes unread and its cells unreleased. The field is only freed
// when the field's name is never used as a path - a call through the field reads the environment
// after the binding is dead, and a field named the same as a live path is not a field free.
//
// The negative control is the first test: at 6563e84 the struct field walk has no kind for a
// function field, so the environment is never freed and no call to ruu_rt_closure_free appears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-closure-field-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const exe = join(dir, 'out', 'program');
  const run = spawnSync(exe, [], { encoding: 'utf8' });
  return { ll: readFileSync(join(dir, 'out', 'program.ll'), 'utf8'), out: run.stdout, run };
}

const HELD = `
struct Holder { f: fn() -> uint64 }
fn main() {
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 100 { v.push(i); i = i + 1; }
  let f = || { v.len() };
  var h = Holder { f: f };
  print("r={(h.f)()}");
}
`;

test('a function field frees its environment through the field walk', () => {
  const { ll, out, run } = build(HELD);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=100');
  assert.match(ll, /call void @ruu_rt_closure_free\(ptr/);
  // the environment is freed before the block that holds the field
  const at = ll.indexOf('call void @ruu_rt_closure_free(ptr');
  const after = ll.slice(at);
  assert.match(after, /call void @ruu_rt_free\(ptr/);
});

test('a closure stored in a struct literal is recorded as escaping', () => {
  // The escape analysis knows the tail and return positions. A struct literal field is the third way
  // out of the frame, and without it the closure is recorded as neither escaping nor frame-owned, so
  // the environment is freed with no cell count and the captured Vec's header and buffer leak. The
  // flags word is bit 0 is-closure, bit 1 owns-cells, count above: one captured Vec gives 7.
  const { ll, out, run } = build(HELD);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=100');
  assert.match(ll, /store i64 7, ptr/);
  assert.match(ll, /@\.clokinds\.\d+ = private unnamed_addr constant \[1 x i64\] \[i64 1\]/);
});

test('a struct returned by value does not free the field it carries', () => {
  const { ll, out, run } = build(`
struct Holder { f: fn() -> uint64 }
fn make() -> Holder {
  var v: Vec<int64> = Vec::new();
  v.push(7);
  let f = || { v.len() };
  return Holder { f: f };
}
fn main() {
  var h = make();
  print("r={(h.f)()}");
}
`);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=1');
  assert.doesNotMatch(ll, /call void @ruu_rt_closure_free\(ptr/);
});
