import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// Drops for Vec<scalar> locals on every way out of their scope: fall-through, return, break,
// continue, and the S0 copy a `let w = vv[0]` binds. Each escape shape (returned, passed,
// captured, stored in a struct, pushed into another Vec) must still emit no free for its Vec,
// and every backend must print what the interpreter prints.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const SRC = "struct Holder { v: Vec<int32> }\nfn make() -> Vec<int32> { var v: Vec<int32> = Vec::new(); v.push(7); return v; }\nfn take(v: Vec<int32>) -> uint64 { return v.len(); }\nfn early(n: int32) -> int32 {\n  var v: Vec<int32> = Vec::new();\n  v.push(n);\n  if n > 5 { return -1; }\n  return v[0];\n}\nfn fnbody(n: int32) -> int32 {\n  var v: Vec<int32> = Vec::new();\n  v.push(n); v.push(n + 1);\n  var t = v[0] + v[1];\n  t\n}\nfn loops(n: int32) -> int32 {\n  var total = 0;\n  var i = 0;\n  while i < n {\n    var v: Vec<int32> = Vec::new();\n    v.push(i);\n    i += 1;\n    if i == 3 { continue; }\n    if i > 8 { break; }\n    total += v[0];\n  }\n  total\n}\nfn copyelem(vv: &Vec<Vec<int32>>) -> uint64 {\n  var s: uint64 = 0;\n  var k = 0;\n  while k < 10 { let w = vv[0]; s += w.len(); k += 1; }\n  s\n}\nfn main() {\n  let r = make();\n  print(\"returned \" + to_string(r.len()) + \" \" + to_string(r[0]));\n  var p: Vec<int32> = Vec::new(); p.push(1); p.push(2);\n  print(\"passed \" + to_string(take(p)));\n  var c: Vec<int32> = Vec::new(); c.push(3);\n  let f = move || { return c.len(); };\n  print(\"captured \" + to_string(f()));\n  var h: Vec<int32> = Vec::new(); h.push(6);\n  let holder = Holder { v: h };\n  print(\"struct \" + to_string(holder.v[0]));\n  var outer: Vec<Vec<int32>> = Vec::new();\n  var inner: Vec<int32> = Vec::new(); inner.push(4);\n  outer.push(inner);\n  print(\"pushed \" + to_string(outer[0][0]));\n  print(\"early \" + to_string(early(3)) + \" \" + to_string(early(9)));\n  print(\"fnbody \" + to_string(fnbody(5)));\n  print(\"loops \" + to_string(loops(20)));\n  print(\"copyelem \" + to_string(copyelem(&outer)));\n}\n";
const file = join(tmp('ruu-drop-'), 'main.ruu');
writeFileSync(file, SRC);
const want = ruu('run', file);
const frees = (t) => (t.match(/call void @ruu_rt_vec_free/g) ?? []).length;
// vec_free calls per Ruu function, from the IR: the total hides which function a drop belongs to.
const freesByFn = (t) => {
  const out = {};
  let fn = null;
  for (const line of t.split('\n')) {
    const m = /^define [^@]*@ruuf_(\w+)\(/.exec(line);
    if (m) fn = m[1]; else if (line === '}') fn = null;
    if (fn && /call void @ruu_rt_vec_free/.test(line)) out[fn] = (out[fn] ?? 0) + 1;
  }
  return out;
};

test('interpreter reference', () => {
  assert.equal(want.status, 0, want.stderr);
  assert.equal(want.stdout, 'returned 1 7\npassed 2\ncaptured 1\nstruct 6\npushed 4\nearly 3 -1\nfnbody 11\nloops 26\ncopyelem 10\n');
});

for (const be of ['llvm', 'wasm']) {
  const a = getBackend(be).available();
  test(`${be}: same output, and exactly the 13 expected drops`, a.ok ? {} : { skip: a.reason }, () => {
    const out = join(tmp('ruu-drop-o-'), 'out');
    const r = ruu('build', file, `--backend=${be}`, `--out=${out}`);
    assert.equal(r.status, 0, r.stderr);
    // early(): 2 returns, fnbody(): 1, loops(): continue + break + fall-through, copyelem(): 1, take(v): its by-value parameter (S1b),
    // main(): 5 - two from `let f = move || c.len()`, one from `let r = make()`, one from the
    // `Vec<Vec<int32>>` local below, and the fifth from dfe30bd: a Vec field whose value is a path
    // to a local this body bound once to Vec::new() is freed with the struct it was built into
    // (ownedStructFieldFrees, freshFieldValue). That free is the one dfe30bd measures - the same
    // shape went from 2.00 blocks / 536.00 B per iteration to 0.00 - and it is a free of the
    // field's own block and buffer, once, not a second free of the local's: the other five
    // functions' counts are unchanged, which is what a single new site looks like.
    // A move closure
    // captures a deep copy, so there are two Vecs: the original `c`, which stays main's and is
    // dropped at the end of main (it leaked before v51), and the closure's copy, freed with the
    // closure's environment. Each is freed once, and they are different pointers (a double free
    // would abort under MALLOC_CHECK_). The second is `r`: make() builds a Vec and returns it, so
    // the buffer is the caller's (freshVecReturn in backend/llvm.js) and main drops it; make()
    // frees nothing, so the pair is one free of one pointer, not a double free.
    // The fourth is `outer`, a `Vec<Vec<int32>>` local, and it arrived with e1fbb22: the scope-exit
    // gate used to require a scalar element type before it would free a fresh Vec's own block, so a
    // fresh non-scalar local's 24-byte header was never freed and leaked once per main. e1fbb22
    // dropped that requirement - the header is one allocation with no elements in it, so the
    // element type cannot decide whether it may be freed - and `outer` is now freed at the end of
    // main. This expectation moved from 3 to 4 for that reason, deliberately, and the total from 11
    // to 12; it is not a drifted count. The escape shapes above are unchanged, which is why the
    // move is exactly one site, in main, and nothing else.
    const ll = readFileSync(join(out, 'program.ll'), 'utf8');
    assert.deepEqual(freesByFn(ll), { early: 2, fnbody: 1, loops: 3, copyelem: 1, take: 1, main: 5 });
    assert.equal(frees(ll), 13);
    const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.stdout, want.stdout);
  });
}

// A second program built to break the drops: early returns and continues from nested loops,
// a Vec copied out of a borrowed Vec and a struct field, a Vec returned on one path and dropped
// on another, match arms that return. Output only.
const ATTACK = "struct S { a: Vec<int32> }\nfn f1(vv: &Vec<Vec<int32>>) -> int32 { let w = vv[0]; if w.len() > 0 { return w[0]; } 0 }\nfn f2(n: int32) -> Vec<int32> { var v: Vec<int32> = Vec::new(); v.push(n); if n > 1 { return v; } var u: Vec<int32> = Vec::new(); u.push(1); u }\nfn f3(s: &S) -> int32 { let w = s.a; var t = 0; var i = 0; while i < 3 { t += w[0]; i += 1; if t > 100 { break; } } t }\nfn f4(n: int32) -> int32 {\n  var out = 0; var i = 0;\n  while i < n {\n    var v: Vec<int32> = Vec::new(); v.push(i);\n    var j = 0;\n    while j < 3 { var u: Vec<int32> = Vec::new(); u.push(j); j += 1; if j == 2 { continue; } out += u[0] + v[0]; if out > 1000 { return out; } }\n    i += 1;\n  }\n  out\n}\nfn f5(vv: &Vec<Vec<int32>>) -> int32 { var w = vv[0]; w.push(5); w[w.len() - 1] }\nfn f6(x: int32) -> int32 {\n  var v: Vec<int32> = Vec::new(); v.push(x);\n  match x { 1 => { return v[0]; } 2 => { return v.len() as int32; } _ => {} }\n  v[0] + 100\n}\nfn main() {\n  var vv: Vec<Vec<int32>> = Vec::new(); var a: Vec<int32> = Vec::new(); a.push(4); vv.push(a);\n  let s = S { a: vv[0] };\n  print(to_string(f1(&vv)) + \" \" + to_string(f3(&s)) + \" \" + to_string(f5(&vv)) + \" \" + to_string(vv[0].len()));\n  print(to_string(f2(1).len()) + \" \" + to_string(f2(5).len()) + \" \" + to_string(f4(5)) + \" \" + to_string(f4(500)));\n  print(to_string(f6(1)) + \" \" + to_string(f6(2)) + \" \" + to_string(f6(3)));\n}\n";
const attackFile = join(tmp('ruu-drop-a-'), 'main.ruu');
writeFileSync(attackFile, ATTACK);
const attackWant = ruu('run', attackFile);
test('attack program: interpreter reference', () => {
  assert.equal(attackWant.status, 0, attackWant.stderr);
  assert.equal(attackWant.stdout, '4 12 5 1\n1 1 30 1023\n1 1 103\n');
});
for (const be of ['llvm', 'wasm']) {
  const a = getBackend(be).available();
  test(`attack program: ${be} matches the interpreter`, a.ok ? {} : { skip: a.reason }, () => {
    const out = join(tmp('ruu-drop-ao-'), 'out');
    const r = ruu('build', attackFile, `--backend=${be}`, `--out=${out}`);
    assert.equal(r.status, 0, r.stderr);
    const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.stdout, attackWant.stdout);
  });
}
