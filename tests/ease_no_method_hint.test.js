// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A method miss used to end at "has no method", which leaves nothing to type next. Two beginner
// programs hit it: a Vec of structs cannot be sorted by a field, and a join handle is joined by a
// free function rather than a method. The message now says what the type does have, or where the
// operation actually lives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const message = (src) => errs(src)[0]?.message ?? '';

test('a method a Vec does not have says what a Vec does have', () => {
  const m = message(`struct Item { name: string, qty: int64 }
fn main() {
  var items: Vec<Item> = Vec::new();
  items.push(Item { name: "a", qty: 1 });
  items.sort_by(|a: Item, b: Item| b.qty - a.qty);
}`);
  assert.match(m, /has no method 'sort_by'/);
  assert.match(m, /has \d+ methods: /);
  assert.match(m, /\bpush\b/);
  assert.match(m, /\blen\b/);
  assert.doesNotMatch(m, /did you mean/, 'nothing is close enough to be a typo');
});

test('joining a handle names the free function, because a handle has no methods', () => {
  const m = message(`fn work(x: int64) -> int64 { return x * 2; }
fn main() { let h = concurrent::spawn_int64(work, 1); let s = h.join(); }`);
  assert.match(m, /has no method 'join'/);
  assert.match(m, /concurrent::join_int64/);
});

test('a near miss on a real method is still a did-you-mean, not a list', () => {
  const m = message(`struct C { n: int64 }
impl C { fn total(&self) -> int64 { return self.n; } }
fn main() { let c = C { n: 1 }; print(to_string(c.totl())); }`);
  assert.match(m, /did you mean 'total'/);
  assert.doesNotMatch(m, /has 1 method/);
});

test('a string method miss keeps its own answer', () => {
  assert.match(message('fn main() { let s = "a"; print(to_string(s.len())); }'), /use len\(s\) for bytes/);
  assert.match(message('fn main() { let s = "a"; let p = s.split(","); }'), /string::split/);
});

test('an unknown concurrency operation names the ones that exist', () => {
  const m = message(`fn work(x: int64) -> int64 { return x; }
fn main() { let h = concurrent::spawn_int64(work, 1); print(to_string(concurrent::join_string(h))); }`);
  assert.match(m, /unknown concurrency operation 'concurrent::join_string'/);
  assert.match(m, /the join_ operations are join_int64/);
});
