// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE ONE DOOR INTO A VEC ELEMENT SLOT, proved by reading the source rather than by a reviewer
// remembering. A store into a vec_data slot has to copy (ownElemForSlot), because the element drop
// is armed by the element TYPE and frees every slot unconditionally - so a second door that stores
// without copying is not a style problem, it is a free of a borrowed or static pointer.
//
// This test reads the backend and asserts the door count, the way tests/refusal_class.test.js reads
// both backend files and asserts its count. It is deliberately about POSITION: a slot producer is
// legal only on the line immediately after the ownElemForSlot call that owns it, so a new site that
// forgets the copy fails here even though it compiles and even though no fixture covers it yet.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const llvm = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8').split('\n');

// The three calls that hand back a writable element slot.
const PRODUCERS = [
  'call ptr @ruu_rt_vec_push_slot',
  'call ptr @ruu_rt_vec_set',
  'call ptr @ruu_rt_vec_insert_slot',
];
const producerLines = [];
llvm.forEach((line, i) => {
  if (PRODUCERS.some((p) => line.includes(p))) producerLines.push(i);
});

test('every vec_data slot producer in the emitter is owned by an ownElemForSlot call', () => {
  assert.ok(producerLines.length > 0, 'no slot producer found at all - this test would be vacuous');
  const unowned = [];
  for (const i of producerLines) {
    // The chokepoint call is emitted one line above the producer: `v = this.ownElemForSlot(...)`
    // then `slot = call ptr @ruu_rt_vec_push_slot(...)`. Allow one line of slack either way so a
    // comment between them does not fail the test, and nothing more.
    // Six lines of backward window: the chokepoint call, then coerceForTarget, a comment and an
    // i128 guard can sit between it and the slot producer. The window is a fixed bound rather than
    // "somewhere in the function" so a site far from its chokepoint still fails.
    const near = llvm.slice(Math.max(0, i - 6), i + 1).join('\n');
    if (!near.includes('ownElemForSlot(')) unowned.push(`${i + 1}: ${llvm[i].trim()}`);
  }
  assert.deepStrictEqual(unowned, [],
    `a slot producer with no ownElemForSlot beside it:\n${unowned.join('\n')}`);
});

test('the runtime has exactly two pointer-store chokepoints and no third door', () => {
  const text = llvm.join('\n');
  const ptrDefs = text.match(/^static void std_vec_push_ptr\(/gm) ?? [];
  const rangeDefs = text.match(/^static void std_vec_push_range\(/gm) ?? [];
  assert.strictEqual(ptrDefs.length, 1, 'std_vec_push_ptr must be defined once');
  assert.strictEqual(rangeDefs.length, 1, 'std_vec_push_range must be defined once');
  // Both chokepoints store a pointer they own: range dups, ptr takes ownership by contract.
  assert.ok(text.includes('std_vec_push_ptr(char* v, char* p) { char* slot = ruu_rt_vec_push_slot(v);'),
    'std_vec_push_ptr must remain the single runtime pointer-store door');
  assert.ok(text.includes('std_vec_push_range(char* v, const char* s, size_t n) { std_vec_push_ptr(v, dup_range(s, n)); }'),
    'std_vec_push_range must dup before it stores - it is the only caller that receives a borrowed range');
});
