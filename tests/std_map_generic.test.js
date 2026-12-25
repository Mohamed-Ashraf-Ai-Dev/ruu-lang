// Map<K, V>: generic over both halves, hash-based, with the growth rule pinned rather than assumed.
// A map that never rehashes is CORRECT and quadratic, so correctness alone would pass forever while the
// container degraded - the capacity numbers below are the half that catches that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-map-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROG = `import map;

fn main() {
  var s: map::Map<string, int64> = map::new(|a: string, b: string| a == b, map::hash_string);
  var caps = "";
  var i: int64 = 0;
  while i < 14 {
    map::put(&mut s, "k" + to_string(i), i);
    caps = caps + to_string(map::capacity(&s)) + ",";
    i += 1;
  }
  print("caps " + caps);
  print("len " + to_string(map::len(&s)) + " consistent " + to_string(map::consistent(&s)));
  print("k9 " + to_string(map::get(&s, "k9") ?? 0 - 1) + " miss " + to_string(map::has(&s, "zz")));
  match map::remove(&mut s, "k9") { some(v) => { print("removed " + to_string(v)); }, none => { print("removed none"); } }
  print("after has " + to_string(map::has(&s, "k9")) + " len " + to_string(map::len(&s)) + " consistent " + to_string(map::consistent(&s)));

  var n: map::Map<int64, string> = map::new(|a: int64, b: int64| a == b, map::hash_int);
  var j: int64 = 0;
  while j < 200 { map::put(&mut n, j, to_string(j * 3)); j += 1; }
  var ok: int64 = 0;
  var missing: int64 = 0;
  var k: int64 = 0;
  while k < 200 {
    match map::get(&n, k) {
      some(v) => { if v == to_string(k * 3) { ok += 1; } }
      none => { missing += 1; }
    }
    k += 1;
  }
  print("int ok " + to_string(ok) + " missing " + to_string(missing) + " cap " + to_string(map::capacity(&n)) + " consistent " + to_string(map::consistent(&n)));
  // The counter idiom, which is the whole reason update exists: one borrow, no temporary.
  var c: map::Map<string, int64> = map::new(|a: string, b: string| a == b, map::hash_string);
  var t: int64 = 0;
  while t < 30 {
    map::update(&mut c, "hit", 0, |n: int64| n + 1);
    map::update(&mut c, "k" + to_string(t % 5), 100, |n: int64| n + 2);
    t += 1;
  }
  print("update hit " + to_string(map::get(&c, "hit") ?? 0 - 1) + " k0 " + to_string(map::get(&c, "k0") ?? 0 - 1) + " len " + to_string(map::len(&c)) + " consistent " + to_string(map::consistent(&c)));
  var b: map::Map<bool, int64> = map::new(|a: bool, c: bool| a == c, map::hash_bool);
  map::put(&mut b, true, 1);
  map::put(&mut b, false, 0);
  print("bool " + to_string(map::len(&b)) + " " + to_string(map::get(&b, true) ?? 0 - 1));
}
`;

// The growth rule from the module header: double-and-rehash before an insert would pass 3/4 full, so
// 8 slots up to 6 entries, 16 up to 12, 32 up to 24.
const CAPS = [8, 8, 8, 8, 8, 8, 16, 16, 16, 16, 16, 16, 32, 32];
const EXPECT_HEAD = [
  `caps ${CAPS.join(',')},`,
  'len 14 consistent true',
  'k9 9 miss false',
  'removed 9',
  'after has false len 13 consistent true',
  'int ok 200 missing 0 cap 512 consistent true',
  'update hit 30 k0 112 len 6 consistent true',
  'bool 2 1',
];

function runOn(backend) {
  const f = join(dir, `m_${backend}.ruu`);
  writeFileSync(f, PROG);
  if (backend === 'interpreter') {
    const r = spawnSync(process.execPath, [ruu, 'run', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim().split('\n');
  }
  const out = join(dir, backend);
  const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const cmd = backend === 'llvm'
    ? [join(out, 'program'), []]
    : [process.execPath, [join(out, 'program.mjs')]];
  const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout.trim().split('\n');
}

test('the interpreter: growth follows the rule and every key survives', () => {
  assert.deepEqual(runOn('interpreter'), EXPECT_HEAD);
});

test('the js backend agrees line for line', () => {
  assert.deepEqual(runOn('js'), EXPECT_HEAD);
});

test('the wasm backend agrees line for line', { timeout: 180000 }, () => {
  assert.deepEqual(runOn('wasm'), EXPECT_HEAD);
});

const zig = process.env.RUU_ZIG;
test('the llvm backend agrees line for line', { skip: !zig && 'set RUU_ZIG to the zig binary', timeout: 180000 }, () => {
  assert.deepEqual(runOn('llvm'), EXPECT_HEAD);
});
