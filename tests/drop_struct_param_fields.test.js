// A struct with an array field, passed by value, must free the field blocks its copy owns.
//
// The generated clone allocates a fresh block for every array field (clone_struct::Shape calls
// clone_[float64;8] at each array offset), so a by-value copy owns those blocks. Freeing only the
// outer struct block orphans them: 64 bytes an array field, per copy, forever. The callee that
// drops its by-value parameter is where those copies die, and until this change it pushed
// `structFields: []` and freed the block alone.
//
// Both shapes are checked because they reach the callee differently: a binding used again after
// the call is deep-copied at the call site, and a binding whose last use is the call is moved into
// the parameter with no clone. Both must free exactly once - a second free here is a double free,
// not a leak, so the runs carry MALLOC_CHECK_=3 and MALLOC_PERTURB_=165 to make it abort loudly.
//
// The measurement is the allocation count, not peak RSS: tools/leak/mtrack_live.c counts the blocks
// and bytes outstanding at exit, at 400,000 and at 800,000 copies. This test used to assert peak RSS
// grew by less than 4096 kB, a high-water mark blind to a one-block-per-call leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-dropstructfields-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

// The binding is read AFTER the call, so the call site must copy it.
const COPIED = `struct S { a: int64, pts: [float64; 8] }
fn sink(s: S) -> int64 { return s.a + (s.pts[0] as int64) + (s.pts[7] as int64); }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var v: Vec<S> = Vec::new();
  var k: int64 = 0;
  while k < 8 {
    let pts: [float64; 8] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
    v.push(S { a: k, pts: pts });
    k += 1;
  }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let s = v[(i % 8) as uint64];
    acc = acc + sink(s);
    acc = acc + s.a;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// The binding's last use is the call, so the block is moved into the parameter instead.
const MOVED = `struct S { a: int64, pts: [float64; 8] }
fn sink(s: S) -> int64 { return s.a + (s.pts[0] as int64) + (s.pts[7] as int64); }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var v: Vec<S> = Vec::new();
  var k: int64 = 0;
  while k < 8 {
    let pts: [float64; 8] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
    v.push(S { a: k, pts: pts });
    k += 1;
  }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let s = v[(i % 8) as uint64];
    acc = acc + sink(s);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, arg, so) => {
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  return { b, bin: join(out, 'program') };
};

for (const [name, src, expect, counted] of [
  ['copied', COPIED, 'acc 640000', ['acc 6400000', 'acc 12800000']],
  ['moved', MOVED, 'acc 500000', ['acc 5000000', 'acc 10000000']],
]) {
  test(`llvm: a by-value struct parameter frees the array field its copy owns (${name})`, async (t) => {
    const a = getBackend('llvm').available();
    if (!a.ok) { t.skip(a.reason); return; }
    const { b, bin } = build(name, src);
    assert.equal(b.status, 0, b.stderr);

    const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
    assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
    assert.equal(run.stdout.trim(), expect);

    const so = shim();
    // Six-digit arguments in both runs, so the parsed argument strings are the same size and the
    // byte totals are comparable as well as the block counts.
    const few = live(bin, '400000', so);
    const many = live(bin, '800000', so);
    assert.equal(few.out, `${counted[0]}\n`, 'the 400,000-copy loop must actually run');
    assert.equal(many.out, `${counted[1]}\n`, 'the 800,000-copy loop must actually run');
    // 400,000 copies at 64 bytes an array field is 25.6 MB; one unfreed field block per copy is one
    // block per copy, which a peak could not see.
    console.log(`blocks: ${few.blocks} at 400000, ${many.blocks} at 800000 (${((many.blocks - few.blocks) / 400000).toFixed(3)} per copy); bytes: ${few.bytes} -> ${many.bytes}`);
    assert.equal(many.blocks, few.blocks, `800,000 by-value copies left ${many.blocks} blocks outstanding, 400,000 left ${few.blocks}`);
    assert.equal(many.bytes, few.bytes, `800,000 by-value copies left ${many.bytes} B outstanding, 400,000 left ${few.bytes} B`);
  });
}
