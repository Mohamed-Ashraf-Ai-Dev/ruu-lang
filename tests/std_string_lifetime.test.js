// THESE THREE STORES SURVIVE THE DEATH OF THEIR SOURCE STRING.
//
// What this proves: StrSet.add, StrMap.set and json::str each copy the key or value they are given, so a
// string that dies at the end of the statement that produced it - a to_string, a concatenation, a
// helper's local - is still there when the collection is read back afterwards.
//
// WHAT IT DOES NOT PROVE, and this is the sentence that matters: it CANNOT catch the aliasing bug it was
// written for, because on this tree the string heap is bump-allocated and nothing frees the caller's
// block, so a store that kept the caller's pointer would still read the right bytes. The test is a
// regression guard on today's behaviour and it becomes a real test of ownership the day the free rule for
// owned string arguments lands - at which point a store that aliases starts reading a freed block and
// this file goes red without being touched. Until then a green here means "no copy was removed", not
// "the copy is load-bearing".
//
// The shape is the one that survives: the strings are built INSIDE a helper and the helper's scope ends
// before anything is read back, which is the ordinary call shape a test written with literals would miss.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-strlife-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROG = `fn make_set(n: int64) -> StrSet {
  var s = collections::set_new();
  var i: int64 = 0;
  while i < n {
    s = collections::set_add(s, to_string(i * 7));
    i += 1;
  }
  return s;
}

fn make_map(n: int64) -> StrMap {
  var m = collections::smap_new();
  var i: int64 = 0;
  while i < n {
    m = collections::smap_set(m, to_string(i), to_string(i * 3));
    i += 1;
  }
  return m;
}

fn main() {
  let s = make_set(4);
  print("set " + to_string(collections::set_len(&s)));
  print("has21 " + to_string(collections::set_has(&s, "21")));
  let m = make_map(3);
  match collections::smap_get(&m, "2") { some(v) => { print("map2=" + v); }, none => { print("map2=none"); } }
  let j = json::str("temporary-" + to_string(9));
  match json::stringify(j) {
    Ok(t) => { print("json " + t); }
    Err(e) => { print("json err " + e.code); }
  }
}
`;

const EXPECT = ['set 4', 'has21 true', 'map2=6', 'json "temporary-9"'];

test('the interpreter keeps a stored temporary after its scope ends', () => {
  const f = join(dir, 'life.ruu');
  writeFileSync(f, PROG);
  const r = spawnSync(process.execPath, [ruu, 'run', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});

test('the js backend agrees, so the copy is in the native and not in one path', () => {
  const f = join(dir, 'life.ruu');
  writeFileSync(f, PROG);
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', f, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});
