import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-col-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ruu(cmd, src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', cmd, p], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

const prelude = `
fn make() -> Vec<int64> {
  var v: Vec<int64> = Vec::new();
  v.push(3); v.push(1); v.push(2); v.push(1);
  return v;
}
`;

test('read-only collection functions borrow, so the vector is still usable afterwards', () => {
  const r = ruu('run', `${prelude}
fn main() {
  let v = make();
  print(to_string(collections::len(&v)));
  print(to_string(collections::is_empty(&v)));
  print(to_string(collections::contains_int(&v, 2)));
  print(to_string(collections::count_int(&v, 1)));
  print(to_string(collections::index_of_int(&v, 2)));
  print(to_string(collections::min_int(&v)));
  print(to_string(collections::max_int(&v)));
  match collections::sum_int(&v) { Result::Ok(s) => { print(to_string(s)); } Result::Err(e) => { print(e.code); } }
  match collections::get(&v, 0) { Result::Ok(x) => { print(to_string(x)); } Result::Err(e) => { print(e.code); } }
  match collections::slice(&v, 1, 3) { Result::Ok(x) => { print(to_string(x)); } Result::Err(e) => { print(e.code); } }
  print(to_string(collections::len(&v)));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '4\nfalse\ntrue\n2\n2\n1\n3\n7\n3\n[1, 2]\n4\n');
});

test('an explicit & is optional: a place is borrowed for a &T parameter', () => {
  const r = ruu('run', `${prelude}
fn main() {
  let v = make();
  print(to_string(collections::len(v)));
  print(to_string(collections::len(v)));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '4\n4\n');
});

test('string::join and the string searches borrow too', () => {
  const r = ruu('run', `fn main() {
  let w: Vec<string> = string::split("b,a,c", ",");
  print(string::join(&w, "-"));
  print(string::join(&w, "+"));
  print(to_string(collections::contains_string(&w, "a")));
  print(to_string(collections::index_of_string(&w, "c")));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'b-a-c\nb+a+c\ntrue\n2\n');
});

test('functions that build a new vector take theirs by value and return a new one', () => {
  const r = ruu('run', `${prelude}
fn main() {
  let sorted = collections::sort_int(make());
  print(to_string(sorted));
  let u = collections::unique_int(make());
  print(to_string(u));
  let r = collections::reverse(sorted);
  print(to_string(r));
  let c = collections::concat(r, u);
  print(to_string(collections::len(&c)));
  let names: Vec<string> = string::split("b,a", ",");
  print(to_string(collections::sort_string(names)));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '[1, 1, 2, 3]\n[1, 2, 3]\n[3, 2, 1, 1]\n7\n[a, b]\n');
});

test('a by-value call consumes the vector, and the checker says so', () => {
  const r = ruu('check', `${prelude}
fn main() {
  let v = make();
  let s = collections::sort_int(v);
  print(to_string(collections::len(&v)));
}`);
  assert.equal(r.status, 1);
  assert.match(r.err, /moved|E07/);
});

test('a wrong element type is a clean diagnostic with no internal placeholder', () => {
  const r = ruu('check', `fn main() {
  let w: Vec<string> = string::split("a,b", ",");
  print(to_string(collections::contains_int(&w, 1)));
  print(to_string(collections::len(&5)));
}`);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.err, /<error>|TypeError|\.js:\d+/);
  assert.match(r.err, /error\[E02/);
});
