// A borrow handed to a callee that stores it into memory the caller owns.
//
// `fn store(out: &mut Vec<&int64>, v: &int64) { out.push(v); }` is legal on its own: the callee
// cannot see the caller's blocks. The caller cannot see the store. Together they write a pointer
// to a value that dies at the end of the caller's block into a container that outlives it, and
// the language has no lifetime annotation that says so. The call site is the only place that
// knows both, so the call is refused there - but only when the borrowed value really does die
// first. Both directions are checked here, because a rule that refuses the legal shape too is
// not a soundness fix, it is a ban on `&mut` parameters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const ds = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const bad = (src) => {
  const found = ds(src);
  assert.ok(found.some((d) => d.code === 'E0707'), src + ': ' + JSON.stringify(found));
  return found.find((d) => d.code === 'E0707');
};
const good = (src) => assert.deepEqual(ds(src), [], src);

const STORE = 'fn store(out:&mut Vec<&int64>,v:&int64){out.push(v);}';

test('a borrow stored through a &mut parameter is refused when the container outlives it', () => {
  const d = bad(STORE + 'fn main(){var keep:Vec<&int64>=Vec::new();{var local:int64=7;store(&mut keep,&local);}}');
  // The reason names the value that dies, the container that outlives it, and the callee that
  // stores the borrow. A refusal that says only "cannot borrow" sends the reader to the wrong line.
  assert.match(d.message, /'local' dies at the end of its block/);
  assert.match(d.message, /'keep' outlives it/);
  assert.match(d.message, /'store' stores the borrow there/);
});

test('the same store stays legal when the borrowed value outlives the container', () => {
  // The container is declared inside the block and the value outside it, so the borrow genuinely
  // ends first: this is the shape the rule must not touch.
  good(STORE + 'fn main(){var local:int64=7;{var keep:Vec<&int64>=Vec::new();store(&mut keep,&local);print("{keep.len()}");}}');
});

test('the same store stays legal when both live in one block', () => {
  good(STORE + 'fn main(){var keep:Vec<&int64>=Vec::new();var local:int64=7;store(&mut keep,&local);}');
});

test('a callee that only reads the borrow stays legal', () => {
  good('fn show(out:&mut Vec<&int64>,v:&int64){print("{*v}");}' +
    'fn main(){var keep:Vec<&int64>=Vec::new();{var local:int64=7;show(&mut keep,&local);}}');
});

test('a callee that stores the borrow in its own vector stays legal', () => {
  // Nothing of the caller's outlives the borrow here, so the same push is not an escape.
  good('fn store(v:&int64){var out:Vec<&int64>=Vec::new();out.push(v);}' +
    'fn main(){var keep:int64=1;{var local:int64=7;store(&local);}}');
});

test('storing a copy of a field of the borrow is not storing the borrow', () => {
  // The rule keys on the reference itself, never a projection of it: `totals[i].units += s.units`
  // reads through the borrow and copies a number.
  good('struct T{units:int64}' +
    'fn add(totals:&mut Vec<T>,s:&T){var i:uint64=0;while i<totals.len(){if totals[i].units==s.units{totals[i].units+=s.units;return;}i+=1;}}' +
    'fn main(){var totals:Vec<T>=Vec::new();{var s:T=T{units:2};add(&mut totals,&s);}}');
});
