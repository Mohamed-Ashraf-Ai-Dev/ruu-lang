// TWO FIXTURES IN tests/fixtures/std_llvm STATE A COST CLAIM IN THEIR OWN HEADER, and this is where
// those claims are measured rather than assumed.
//
// The sweep beside them (tests/std_llvm.test.js) proves the three backends agree with the interpreter.
// For a fixture whose subject is an allocation that is the wrong oracle: all four backends leaking
// identically passes. So each fixture here is built at two iteration counts - the n written inside it
// is substituted, so the fixture on disk is untouched - and run under the real allocator
// (tools/leak/mtrack_live.c). The claim is flatness: a shape that retains nothing reads the same live
// block count at both sizes, and that count is the runtime's own baseline rather than a multiple of n.
//
// Measured 29 December over all 121 files under tests/fixtures: 82 are named by no test and run only
// because a directory walk reaches them, and exactly two of those state a cost claim. These are the
// two. The other 80 are conformance examples, which is a legitimate job and not a measurement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/fixtures/std_llvm');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-swept-claims-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// The counter: exact outstanding blocks at exit, over the real allocator.
const shim = () => {
  const so = join(tempDir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
};

// Build the fixture at a given n by substituting the constant it declares, and run it. The fixture
// takes no arguments - that is why the sweep can run it with none - so the iteration count is the one
// written in the file, and this is the only way to measure the same shape at two sizes.
function liveAt(name, n, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const declared = /var n: int64 = (\d+);/.exec(src);
  assert.ok(declared, `${name}: no "var n: int64 = <k>;" to substitute, so the claim cannot be measured at two sizes`);
  const at = src.replace(declared[0], `var n: int64 = ${n};`);
  const d = tempDir();
  const file = join(d, `${name}_${n}.ruu`);
  writeFileSync(file, at);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${name} at n=${n}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', timeout: 300000, env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} at n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name} at n=${n}: no counter line, so nothing is claimed`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function flatClaim(name, { what, baseline = 8 }) {
  return () => {
    assert.ok(zigOk, 'zig is missing: this test is the only guard on the cost these two fixtures claim, and it must not be skipped silently');
    assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c), so the claim cannot be measured and this test must not pass on the sweep alone');
    const so = shim();
    const a = liveAt(name, 2000, so);
    const b = liveAt(name, 4000, so);
    const perIter = (b.blocks - a.blocks) / 2000;
    const bytesPer = (b.bytes - a.bytes) / 2000;
    assert.equal(b.blocks, a.blocks, `${name}: ${what}. Measured through the real allocator: ${a.blocks} blocks live at exit at n=2000 and ${b.blocks} at n=4000, ${perIter.toFixed(2)} blocks and ${bytesPer.toFixed(1)} B an iteration, so the shape retains a block per iteration and the claim in the fixture header is false. Nothing asserted it before this test: the fixture runs in a differential sweep, and all three backends agree - they agree while leaking.`);
    assert.ok(a.blocks <= baseline, `${name}: ${what}. The live count at n=2000 is ${a.blocks}, and a shape that retains nothing reads the runtime's own baseline of a handful of blocks, not ${a.blocks}.`);
  };
}

// A DECLARED LEAK IS PINNED AS A DECLARED LEAK, not as the claim the header used to make. The header
// said the result owns its element blocks; the code does not, and 82ed9867 says so in its own table -
// filter 3.00, map 5.00, both in one program 4.00 blocks an iteration after the fix, against 12.00
// before it - and explains why it stopped there: copying when freshness is not provable leaks one
// block, and freeing a pointer into the constant pool is an invalid free. So the number that is true
// is pinned with a floor and a ceiling, in the shape tools/leak/shapes.mjs uses for a row that still
// leaks: a rise past the ceiling reds, and so does a fall below the floor, because a leak that is
// fixed should move its declaration rather than be absorbed. A red line that states what is still
// leaking beats a green line that hides it.
const DECLARED = { blocks: 4.0, bytes: 136.0, floorBlocks: 3.5, floorBytes: 120, ceilBlocks: 4.5, ceilBytes: 155 };

test('vec_filter_map_owns: the filter and map results still retain their element blocks, at the rate the fix left', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the number this fixture leaves behind, and it must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c), so the number cannot be measured and this test must not pass on the sweep alone');
  const so = shim();
  const a = liveAt('vec_filter_map_owns', 2000, so);
  const b = liveAt('vec_filter_map_owns', 4000, so);
  const perIter = (b.blocks - a.blocks) / 2000;
  const bytesPer = (b.bytes - a.bytes) / 2000;
  assert.ok(perIter <= DECLARED.ceilBlocks && bytesPer <= DECLARED.ceilBytes,
    `vec_filter_map_owns retains ${perIter.toFixed(2)} blocks / ${bytesPer.toFixed(1)} B an iteration (${a.blocks} live at n=2000, ${b.blocks} at n=4000), over the declared ceiling of ${DECLARED.ceilBlocks} blocks / ${DECLARED.ceilBytes} B: the leak this fixture already had has grown, and the header it carries says what is left`);
  assert.ok(perIter >= DECLARED.floorBlocks && bytesPer >= DECLARED.floorBytes,
    `vec_filter_map_owns now reads ${perIter.toFixed(2)} blocks / ${bytesPer.toFixed(1)} B an iteration, under the declared floor of ${DECLARED.floorBlocks} / ${DECLARED.floorBytes}: the leak is GONE or smaller, which is good news and must not be absorbed. Move the declaration in this test and the header in the fixture with a sentence saying what changed, the same way a leak row moves in tools/leak/shapes.mjs`);
});

test('closure_inline_argument_env: the loop is flat at n=2000 and n=4000', { timeout: 900000 },
  flatClaim('closure_inline_argument_env', { what: 'the header says a closure written inline at a fn parameter is released at the call, so the loop is flat' }));
