// Every std native whose declared parameter can be a bytes block must carry a recorded decision:
// either the argument positions that are DEAD when the call returns (NATIVE_ARG_DEAD, each naming the
// C function it describes and why) or an entry saying the pointer may outlive the call
// (NATIVE_ARG_MAY_RETAIN). A native that takes bytes and appears in neither table silently gets no
// free, which is a leak; a native put in NATIVE_ARG_DEAD without its C body being read is a
// use-after-free waiting for the first fresh temporary passed to it. This test keeps that decision in
// front of whoever adds a native, which is the only thing that stops the table drifting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STD_TYPES } from '../std/signatures.js';
import { NATIVE_ARG_DEAD, NATIVE_ARG_MAY_RETAIN } from '../compiler/backend/llvm.js';

const isBytes = (t) => !!t && t.k === 'prim' && t.name === 'bytes';

test('every native that can take a bytes block has a recorded argument decision', () => {
  const natives = Object.entries(STD_TYPES).filter(([, sig]) => (sig.params ?? []).some(isBytes));
  // The count is pinned, not just checked for being non-zero: if the predicate stops matching or the
  // signature table changes shape, the enumeration shrinks and a `> 0` floor would let this test pass
  // on one entry. 21 is the set the tables were closed against.
  assert.equal(natives.length, 21, `the bytes-parameter set is ${natives.length} (${natives.map(([n]) => n).join(', ')}); it was 21 when the table was closed`);
  const missing = [];
  for (const [name, sig] of natives) {
    const dead = NATIVE_ARG_DEAD.get(name);
    const keep = NATIVE_ARG_MAY_RETAIN.get(name);
    if (!dead && !keep) { missing.push(name); continue; }
    if (dead) {
      (sig.params ?? []).forEach((t, i) => {
        if (!isBytes(t)) return;
        const e = dead[i];
        if (!e) { missing.push(`${name} argument ${i}`); return; }
        assert.ok(e.kind === 'copies' || e.kind === 'reads', `${name} argument ${i} has a kind`);
        assert.match(String(e.why), /ruu_std_|ruu_rt_/, `${name} argument ${i} names the C function it describes`);
      });
    } else {
      assert.ok(String(keep[0] ?? '').length > 40, `${name} says why the pointer may outlive the call`);
    }
  }
  assert.deepEqual(missing, [], `natives that take bytes with no recorded decision: ${missing.join(', ')}`);
});

test('a table entry never claims a position the signature does not have', () => {
  for (const [name, dead] of NATIVE_ARG_DEAD) {
    const sig = STD_TYPES[name];
    assert.ok(sig, `${name} is a declared native`);
    for (const key of Object.keys(dead)) {
      const i = Number(key);
      assert.ok(Array.isArray(sig.params) && i < sig.params.length, `${name} argument ${i} exists`);
    }
  }
});
