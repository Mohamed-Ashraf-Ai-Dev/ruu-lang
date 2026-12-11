// A value that moves into a container slot is owned by the container from the moment it is stored.
// Two shapes reach that move by different routes, and only one of them is marked:
//
//   p4  store(x)      the value is held in a local and handed to a call, so the free pass is told the
//                     local is shared (@ruu_rt_share_local) and suppresses the free for it.
//   p5  v.push(expr)  the value never becomes a local. The concat result goes straight into the slot
//                     returned by ruu_rt_vec_push_slot, so there is no local to mark and no marker is
//                     emitted at all.
//
// The property both shapes must keep is the same one, and it is not the marker: nothing frees the
// moved value. In p5 the marker cannot protect it, so the only thing standing between that value and
// a free is the free pass declining to treat a moved-into-slot value as owned. A widening of the free
// pass can take that away without touching @ruu_rt_share_local, and p4 would stay green. That is why
// both shapes are pinned here, with p3 as the control that shows the detector does see frees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ZIG = process.env.RUU_ZIG;
const ruu = fileURLToPath(new URL('../bin/ruu.js', import.meta.url));
const fixture = (name) => fileURLToPath(new URL(`./fixtures/move_into_slot/${name}`, import.meta.url));

function ir(file) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-move-into-slot-'));
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  const ssa = (re) => [...ll.matchAll(re)].map((m) => m[1]);
  return {
    ll,
    // Values produced by a call that allocates a temporary string.
    temporaries: new Set(ssa(/^\s*(%\w+) = call ptr @ruu_rt_i64_to_string\(/gm)),
    // Values handed to the free runtime call.
    freed: ssa(/^\s*call void @ruu_rt_free\(ptr (%\w+)\)/gm),
    // Values handed to the share marker.
    shared: ssa(/^\s*call void @ruu_rt_share_local\(ptr (%\w+)\)/gm),
    // The value a concat produced, and where it went.
    concat: ssa(/^\s*(%\w+) = call ptr @ruu_rt_concat\(/gm),
  };
}

test('p3 control: the detector sees the frees this program really emits', () => {
  const p3 = ir(fixture('p3_control.ruu'));
  // Without this, "the moved value is never freed" would be satisfied by a program that frees nothing.
  assert.ok(p3.freed.length >= 1, `expected at least one free in the control, saw none in ${p3.freed.length} frees`);
  for (const v of p3.freed) {
    assert.ok(p3.temporaries.has(v), `control freed ${v}, which no allocation produced - the detector is reading the wrong operand`);
  }
});

test('p4: the escape is marked and the moved value is not freed', () => {
  const p4 = ir(fixture('p4_escape_call.ruu'));
  assert.equal(p4.shared.length, 1, `expected one @ruu_rt_share_local on the store(x) path, got ${p4.shared.length}`);
  assert.ok(p4.freed.length >= 1, 'expected the temporaries to be freed so the assertion below is not vacuous');
  for (const v of p4.freed) {
    assert.ok(p4.temporaries.has(v), `freed ${v}, which is not a temporary - the moved value or another owned value was freed`);
  }
  for (const c of p4.concat) {
    assert.ok(!p4.freed.includes(c), `the concat result ${c} was freed; it was stored into a container slot and the container owns it`);
  }
});

test('p5: the value moves into the slot with no marker and is not freed', () => {
  const p5 = ir(fixture('p5_escape_push.ruu'));
  // Not an oversight to be fixed by adding a marker: there is no local here to mark. Asserting zero
  // keeps that visible, so a future change that starts marking this shape is a deliberate one.
  assert.equal(p5.shared.length, 0, `expected no @ruu_rt_share_local on the inline-push shape, got ${p5.shared.length}`);
  assert.ok(p5.freed.length >= 1, 'expected the temporaries to be freed so the assertion below is not vacuous');
  for (const v of p5.freed) {
    assert.ok(p5.temporaries.has(v), `freed ${v}, which is not a temporary - the moved value or another owned value was freed`);
  }
  assert.equal(p5.concat.length, 1, `expected exactly one concat in the inline-push fixture, got ${p5.concat.length}`);
  for (const c of p5.concat) {
    assert.ok(!p5.freed.includes(c), `the concat result ${c} was freed; it was moved into the vector slot and the vector owns it`);
  }
});
