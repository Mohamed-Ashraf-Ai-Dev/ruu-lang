import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A closure can capture an int128 local or parameter on every backend: by reference, with move,
// and when it is returned from a function. Also: an enum constructor from an imported module
// builds on js (it used to be refused there), and reflect works on imported types.
const dir = mkdtempSync(join(tmpdir(), 'ruu-c128-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (args, cwd) => spawnSync(process.execPath, [new URL('../bin/ruu.js', import.meta.url).pathname, ...args], { encoding: 'utf8', cwd, env: process.env });
const haveZig = !!process.env.RUU_ZIG;

function four(file, want) {
  const r = ruu(['run', file], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, want, 'interp');
  for (const b of haveZig ? ['js', 'llvm', 'wasm'] : ['js']) {
    const o = join(dir, `o-${b}-${file.split('/').pop()}`);
    const br = ruu(['build', `--backend=${b}`, `--out=${o}`, file], dir);
    assert.equal(br.status, 0, br.stderr + br.stdout);
    const p = b === 'llvm' ? spawnSync(join(o, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(p.stdout, want, b);
  }
}

test('closures capture int128 locals and parameters by reference, with move, and when returned', () => {
  const f = join(dir, 'c.ruu');
  writeFileSync(f, `
fn apply(f: fn(int128) -> int128, v: int128) -> int128 { return f(v); }
fn mk(d: int128) -> fn(int128) -> int128 { return |x: int128| x * d + d; }
fn main() {
  var acc: int128 = 100000000000000000000;
  let k: int128 = 170141183460469231731687303715884105727;
  let add = |x: int128| { acc = acc + x; return acc; };
  let big: int128 = 1000000000000000000000;
  let m = move |x: int128| x + big;
  io::print(to_string(add(5)) + " " + to_string(add(7)) + " " + to_string(acc) + " ");
  io::print(to_string(apply(|x: int128| x - k + k, 9)) + " " + to_string(m(1)) + " " + to_string(mk(big)(2)));
}
`);
  four(f, '100000000000000000005 100000000000000000012 100000000000000000012 9 1000000000000000000001 3000000000000000000000');
});

test('an imported enum constructor and reflect on imported types, all backends', () => {
  const sub = join(dir, 'm'); mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, 'lib.ruu'), 'pub struct Acct { pub id: int64, pub owner: string, pub open: bool }\npub struct Wrap<T> { pub b: T, pub a: T }\npub enum Kind { Cash, Card(int64) }\n');
  const f = join(sub, 'main.ruu');
  writeFileSync(f, `
import lib;
fn show(v: Vec<string>) {
  var i: uint64 = 0;
  while i < collections::len(&v) { io::print(v[i] + " "); i = i + 1; }
  io::print("|");
}
fn main() {
  show(reflect::field_names(lib::Acct { open: true, owner: "o", id: 1 }));
  show(reflect::field_names(lib::Wrap { a: 1, b: 2 }));
  let k = lib::Kind::Card(3);
  io::print(reflect::variant_name(k) + " " + core::type_name(k) + " ");
  io::print(match k { lib::Kind::Card(n) => to_string(n), _ => "o" });
}
`);
  four(f, 'id owner open |b a |Card enum:lib::Kind 3');
});
