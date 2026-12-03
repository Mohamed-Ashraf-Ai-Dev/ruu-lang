// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Undoing a large Vec clear, and committing a large nested journal, must not spread the whole
// array into call arguments: V8 throws RangeError above roughly 125k arguments.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../compiler/backend/runtime.js';
import { VEC_NATIVE } from '../std/vec.js';
import { installJsHost } from '../compiler/backend/js_host.js';
import { makeInterp } from '../compiler/interpreter/interpreter.js';

const N = 300000;
const big = () => Array.from({ length: N }, (_, i) => BigInt(i));

test('js runtime: a 300k vec_clear rolls back', () => {
  const v = R.vec_from(big());
  const saved = R.beginAtomic();
  R.vec_clear(v);
  assert.equal(R.vec_len(v), 0n);
  R.abortAtomic(saved);
  assert.equal(R.vec_len(v), BigInt(N));
  assert.equal(R.vec_get(v, 299999n), 299999n);
});

test('js runtime: a nested block with a 300k journal commits and rolls back with the outer', () => {
  const v = R.vec_from([]);
  const outer = R.beginAtomic();
  const inner = R.beginAtomic();
  for (let i = 0; i < N; i++) R.vec_push(v, 1n);
  R.commitAtomic(inner);
  assert.equal(R.vec_len(v), BigInt(N));
  R.abortAtomic(outer);
  assert.equal(R.vec_len(v), 0n);
});

test('interpreter natives: a 300k vec_clear undo step restores the vec', () => {
  const undo = [];
  const it = { deref: (x) => x, record: (f) => undo.push(f), callNode: { line: 1, col: 1 } };
  const v = { $vec: big() };
  VEC_NATIVE.vec_clear(it, [v]);
  assert.equal(v.$vec.length, 0);
  undo.forEach((f) => f());
  assert.equal(v.$vec.length, N);
  assert.equal(v.$vec[N - 1], 299999n);
});

test('interpreter: a nested atomic block with 300k journal steps commits', () => {
  const it = makeInterp(`fn f(v: &mut Vec<int64>) { atomic { atomic { var i: int64 = 0; while i < 300000 { v.push(i); i = i + 1; } } } }`);
  const vec = { $vec: [] };
  const ref = { $r: { get: () => vec, set: () => {} } };
  it.callByName('f', [ref]);
  assert.equal(vec.$vec.length, N);
});

test('interpreter: a 300k journal of a trapped nested block rolls back', () => {
  const it = makeInterp(`fn f(v: &mut Vec<int64>) { atomic { atomic { var i: int64 = 0; while i < 300000 { v.push(i); i = i + 1; } } assert false, "abort"; } }`);
  const vec = { $vec: [] };
  const ref = { $r: { get: () => vec, set: () => {} } };
  assert.throws(() => it.callByName('f', [ref]));
  assert.equal(vec.$vec.length, 0);
});

test('js host: a call with a huge argument array is a clean error and the host stays usable', () => {
  const host = { err() {}, out() {} };
  installJsHost(host, {}, {});
  const arr = host.js_arr_new();
  const one = host.js_num(1);
  for (let i = 0; i < 300000; i++) host.js_arr_push(arr, one);
  const fn = host.js_eval('(function () { return arguments.length; })');
  const self = host.js_eval('null');
  const r = host.js_apply(fn, self, arr);
  assert.equal(r, -1);
  assert.match(host.js_last_error(), /RangeError/);
  assert.equal(host.js_to_num(host.js_num(7)), 7);
  const small = host.js_arr_new();
  host.js_arr_push(small, one);
  assert.equal(host.js_to_num(host.js_apply(fn, self, small)), 1);
});
