// A struct field written after the struct was built. `var b: Box = Box { s: "x" }; b.s = make();`
// is a shape people write, and it used to cost 2.00 blocks / 48.00 B an iteration: the 32 B buffer
// make() returns, and the 16 B struct block, which stopped being freed the moment a field was
// assigned at all. The assignment vetoed the struct's own free, and the exit-free list was built
// from the literal's fields, so a field the literal gave a string literal to was never owned.
//
// The rule is one predicate (assignedOwnedStringField in compiler/backend/llvm.js) asked by both
// sides: the field may stop vetoing the struct's free only when it is written exactly once, at the
// top level of the block, with a value this block built, and never read in a way that can hand the
// pointer out; and that same answer is what puts the field in the exit-free list. One fact, two
// uses - a free on one side and a veto on the other would be a double free, and silent.
//
// A veto is a leak, and a leak is the safe direction. Every shape this predicate cannot decide
// keeps its veto and is measured here as a recorded leak, with the reason next to the number:
//   * written twice: the first buffer is orphaned, and this record would not own it;
//   * read out through a let: the block cannot free a pointer somebody else now holds;
//   * assigned a borrowed value: the buffer is not this block's to free;
//   * assigned a fresh Vec: the Vec free path is its own rule, anchored on a Vec::new() in the
//     literal, and folding the two together is how a Vec field gets freed by the wrong one;
//   * carried out of the block, by `return b` or by `let c: Box = b`: the block cannot free what
//     it hands on. These two are the crash direction, not the leak direction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-field-store-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it prevents.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for struct field ownership and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the allocation counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
}

const make = `fn make() -> string {
  var s: string = to_string(12);
  s = s + "x";
  return s;
}
`;
const box = `struct Box { s: string, n: int64, }
`;

// Each source loops `i < 2000`; the harness builds the same file at 2000 and 4000 and the row is
// the difference, so a per-iteration figure never depends on one run.
const shapes = {
  // the row this rule exists for: one write, at the top level, with a value the block built
  once_len: `${make}${box}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: Box = Box { s: "x", n: 0 }; b.s = make(); acc = acc + (len(b.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  twice: `${make}${box}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: Box = Box { s: "x", n: 0 }; b.s = make(); b.s = make(); acc = acc + (len(b.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  read_out: `${make}${box}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: Box = Box { s: "x", n: 0 }; b.s = make(); let t: string = b.s; acc = acc + (len(t) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  borrowed: `${make}${box}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var o: string = to_string(7); var b: Box = Box { s: "x", n: 0 }; b.s = o; acc = acc + (len(b.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  fresh_vec: `struct VB { v: Vec<int64>, }
fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: VB = VB { v: Vec::new() }; b.v = Vec::new(); b.v.push(1); acc = acc + (b.v.len() as int64); i += 1; } print("acc " + to_string(acc)); }`,
  returned_out: `${make}${box}fn mk() -> Box { var b: Box = Box { s: "x", n: 0 }; b.s = make(); return b; } fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { let r: Box = mk(); acc = acc + (len(r.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  carried_out: `${make}${box}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: Box = Box { s: "x", n: 0 }; b.s = make(); let c: Box = b; acc = acc + (len(c.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
};

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}
function build(src, iterations, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  // MALLOC_CHECK_=3 turns a double free or a free of static memory into an abort here rather than
  // into a wrong number later; every fixture must still exit 0 with the output it should print.
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
}
function perIteration(src, so) {
  const a = build(src, 2000, so), b = build(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: a.out };
}

test('a field the block filled is freed at the block end, and the undecidable shapes keep the leak', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const expected = {
    // the fix: 32 B returned buffer and 16 B struct block, both freed, was 2.00 / 48.00
    once_len: { blocks: 0, bytes: 0, out: 'acc 6000\n' },
    // written twice: the first buffer is orphaned. 16 B struct + 2 x 32 B buffers.
    twice: { blocks: 3, bytes: 80, out: 'acc 6000\n' },
    // read out through a let: the block cannot free what another binding holds.
    read_out: { blocks: 2, bytes: 48, out: 'acc 6000\n' },
    // a borrowed value is not this block's buffer: 16 B struct + the 2 B to_string(7) local.
    borrowed: { blocks: 2, bytes: 18, out: 'acc 2000\n' },
    // a fresh Vec keeps its own free path: 16 B struct, the literal's Vec, the assigned Vec.
    fresh_vec: { blocks: 4, bytes: 120, out: 'acc 2000\n' },
    // the crash direction: the block hands the struct on and must not free it.
    returned_out: { blocks: 3, bytes: 64, out: 'acc 6000\n' },
    carried_out: { blocks: 2, bytes: 48, out: 'acc 6000\n' },
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(shapes[name], so);
    assert.equal(got.out, want.out, `${name}: printed ${JSON.stringify(got.out)} want ${JSON.stringify(want.out)}`);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
  }
});
