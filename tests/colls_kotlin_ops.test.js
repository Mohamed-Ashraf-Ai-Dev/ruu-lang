// The collection operations the Kotlin bar named and Ruu did not have: groupBy, associateBy,
// distinctBy, sortedWith (a three-way comparator), joinToString with a transform, zipWithNext.
//
// The acceptance is the shape a program actually writes: records grouped by a field, sorted inside
// each group by a comparator the caller supplies, one joined line per group. Every case pins the exact
// text on both backends, because colls.ruu is pure Ruu - one implementation, so a group cannot come out
// in a different order on a different backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
// Inside the repo so `import colls;` resolves against compiler/stdruu, and the program is NOT named
// colls.ruu: a program named after the module it imports resolves to itself and finds no exports.
const dir = mkdtempSync(join(root, 'tests', '.colls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const ACCEPT = `import colls;
struct Rec { name: string, dept: string, score: int64 }

fn main() {
  var v: Vec<Rec> = Vec::new();
  v.push(Rec { name: "ann", dept: "eng", score: 3 });
  v.push(Rec { name: "bob", dept: "ops", score: 9 });
  v.push(Rec { name: "cid", dept: "eng", score: 7 });
  v.push(Rec { name: "dee", dept: "ops", score: 1 });
  let groups = colls::group_by_string(&v, |r: Rec| r.dept);
  var i: uint64 = 0;
  while i < groups.len() {
    let (k, g) = groups[i];
    let sorted = colls::sorted_with(&g, |a: Rec, b: Rec| a.score - b.score);
    print(k + ": " + colls::join_to_string(&sorted, ", ", |r: Rec| r.name + "=" + to_string(r.score)));
    i = i + 1;
  }
}
`;

const OPS = `import colls;
fn first(x: string) -> string { return match string::slice(x, 0, 1) { Ok(s) => { s } Err(e) => { "" } }; }

fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(5); v.push(3); v.push(5); v.push(1); v.push(9);
  print("sorted_with desc: " + colls::join_to_string(&colls::sorted_with(&v, |a: int64, b: int64| b - a), " ", |x: int64| to_string(x)));
  print("zip_with_next: " + colls::join_to_string(&colls::zip_with_next(&v), " ", |p: (int64, int64)| "(" + to_string(p.0) + "," + to_string(p.1) + ")"));
  var e: Vec<int64> = Vec::new();
  print("join empty: [" + colls::join_to_string(&e, ",", |x: int64| to_string(x)) + "]");

  var s: Vec<string> = Vec::new();
  s.push("aa"); s.push("bb"); s.push("aa"); s.push("cc");
  print("distinct_by first letter: " + colls::join_to_string(&colls::distinct_by_string(&s, first), ",", |x: string| x));
  let pairs = colls::associate_by_string(&s, first);
  var i: uint64 = 0;
  var acc = "";
  while i < pairs.len() {
    let (k, x) = pairs[i];
    acc = acc + k + "->" + x + " ";
    i = i + 1;
  }
  print("associate_by last wins: " + acc);
}
`;

for (const backend of ['js', 'llvm']) {
  test(`the grouped report prints exactly this, on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'accept.ruu');
    writeFileSync(f, ACCEPT);
    const out = join(dir, `accept-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'eng: ann=3, cid=7\nops: dee=1, bob=9', r.stdout);
  });

  test(`each operation prints exactly this, on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'ops.ruu');
    writeFileSync(f, OPS);
    const out = join(dir, `ops-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim().split('\n').join('|'),
      'sorted_with desc: 9 5 5 3 1|zip_with_next: (5,3) (3,5) (5,1) (1,9)|join empty: []|distinct_by first letter: aa,bb,cc|associate_by last wins: a->aa b->bb c->cc', r.stdout);
  });
}
