// A host hand-out must be a block the program owns, every time.
//
// The wasm host used to intern what it handed the program: the same content came back as the same
// pointer on every later call, to save an allocation for hosts that answer with the same few texts.
// That is not the host's to save. The program owns the block it is handed and may free it, so two
// live values of identical content aliased one block, and a read after a free got the freed pointer
// back. No counter sees it, no gate reds on it, and the interpreter, llvm and js are all correct,
// which is why this test asks the question directly at the boundary instead of through a program:
// two hand-outs of the same content must be two pointers.
//
// A test that only ran a program and checked it did not crash would pass on the broken host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ruuWasmImports } from '../compiler/backend/wasm_host.js';

// The smallest thing the host will accept: a memory and an allocator. The allocator is a bump
// pointer that never reuses a block, so a repeated pointer can only come from the host caching one.
function fakeExports() {
  const memory = new WebAssembly.Memory({ initial: 2 });
  let next = 64;
  const ruu_alloc = (n) => { const p = next; next += (n + 7) & ~7; return p; };
  return { memory, ruu_alloc, ruu_rt_depth_get: () => 0, ruu_gc_pressure: () => 0 };
}

const readStr = (ex, p) => {
  const m = new Uint8Array(ex.memory.buffer);
  let e = p; while (m[e] !== 0) e++;
  return new TextDecoder().decode(m.subarray(p, e));
};

test('a string handed out twice is two blocks, not one', () => {
  const ex = fakeExports();
  const text = 'the same forty bytes handed out twice 12345';
  const imps = ruuWasmImports([{ name: 'same', params: [], ret: 'string' }], { same: () => text }, () => ex);
  const a = imps.same(), b = imps.same();
  assert.notEqual(a, b, `the host returned block ${a} for both hand-outs: two live strings alias it, and freeing either frees the other's data`);
  assert.equal(readStr(ex, a), text);
  assert.equal(readStr(ex, b), text);
  // Overwriting the first hand-out must not touch the second: that is what aliasing costs.
  const m = new Uint8Array(ex.memory.buffer);
  m[a] = 0x58; m[a + 1] = 0x58;
  assert.equal(readStr(ex, b), text, 'writing through the first hand-out changed the second');
});

test('bytes handed out twice are two blocks, not one', () => {
  const ex = fakeExports();
  const payload = new Uint8Array(40).fill(7);
  const imps = ruuWasmImports([{ name: 'sameb', params: [], ret: 'bytes' }], { sameb: () => payload }, () => ex);
  const a = imps.sameb(), b = imps.sameb();
  assert.notEqual(a, b, `the host returned block ${a} for both hand-outs: two live bytes values alias it`);
  const view = new DataView(ex.memory.buffer);
  assert.equal(Number(view.getBigUint64(a, true)), 40);
  assert.equal(Number(view.getBigUint64(b, true)), 40);
  new Uint8Array(ex.memory.buffer)[a + 8] = 99;
  assert.equal(new Uint8Array(ex.memory.buffer)[b + 8], 7, 'writing through the first hand-out changed the second');
});

test('the block a hand-out returns is one the allocator gave, at the size asked for', () => {
  const ex = fakeExports();
  const imps = ruuWasmImports([{ name: 'one', params: [], ret: 'string' }], { one: () => 'abc' }, () => ex);
  const before = new Uint8Array(ex.memory.buffer).slice(64, 80);
  const p = imps.one();
  assert.equal(p, 64, 'the first hand-out did not come from the allocator');
  assert.equal(readStr(ex, p), 'abc');
  const after = new Uint8Array(ex.memory.buffer).slice(64, 80);
  assert.notDeepEqual(before, after, 'the hand-out wrote nothing into the block it returned');
});
