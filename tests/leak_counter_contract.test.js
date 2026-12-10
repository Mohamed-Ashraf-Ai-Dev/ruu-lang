// The allocator contract the exact counter has to get right, one case per line.
//
// The counter used to be a side table that had to agree with the allocator, and it did not: it filled
// up, and its delete left holes that truncated probe chains. It now reads a header on the block it is
// about to free, so the contract it depends on is the allocator's own - and that contract has corners
// (calloc's zeroing, realloc moving, realloc(NULL,n), realloc(p,0), free(NULL), a double free) where a
// counter that is merely plausible is wrong in the direction that reads as a clean run.
//
// Each case asserts the exact numbers, not a shape: a counter that double-counted a moving realloc
// would still look linear, and a counter that decremented on a double free would go below the truth
// and certify a leak as freed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-counter-'));
const so = join(dir, 'mtrack.so');
const bin = join(dir, 'contract');

// The build and the image travel with the result: a number from a fixture built by an unknown compiler
// on an unknown image is a number nobody can reproduce. The IMAGE is the field that matters - the same
// source at the same -O1 kept its allocation calls on one gcc and lost them on a runner image - so it
// is read from the runner's own variables rather than guessed from platform and arch, which cannot tell
// ubuntu-22.04 from ubuntu-26.04.
const gccVersion = (spawnSync('cc', ['--version'], { encoding: 'utf8' }).stdout || '').split('\n')[0].trim();
const image = process.env.ImageOS || process.env.RUNNER_IMAGE || process.env.ImageVersion || '';
const imageLabel = image ? `image ${image}` : `image local (${process.platform} ${process.arch}, node ${process.versions.node})`;
console.log(`leak counter contract: ${gccVersion} | ${imageLabel}`);

const build = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
const buildC = spawnSync('cc', ['-O0', '-o', bin, join(root, 'tools/leak/contract.c')], { encoding: 'utf8' });
if (build.status !== 0 || buildC.status !== 0) {
  throw new Error(`could not build the counter or its contract fixture:\n${(build.stderr || '') + (buildC.stderr || '')}`);
}

function run(mode) {
  const r = spawnSync(bin, [mode], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const err = r.stderr || '';
  const total = /LIVE total=(\d+) bytes=(\d+)/.exec(err);
  const extra = /LIVE unknown_free=(\d+) double_free=(\d+)/.exec(err);
  const allocs = /allocs=(\d+)/.exec(err);
  assert.ok(total && extra, `${mode}: the counter printed no report (exit ${r.status}): ${err.trim().split('\n').slice(-1)[0]}`);
  return { exit: r.status, blocks: Number(total[1]), bytes: Number(total[2]), unknown: Number(extra[1]), double: Number(extra[2]), allocs: allocs ? Number(allocs[1]) : null };
}

// mode, expected. Every number is the contract's answer, not this implementation's.
// Every case also declares how many allocation calls the fixture makes, because a run where the
// allocation was optimized away reports 0 blocks and reads exactly like a clean one. `allocs` is the
// counter's own count of allocation calls, so a vacuous run is refused BY NAME before any verdict.
const CASES = [
  ['baseline',     { blocks: 0,  bytes: 0,     unknown: 0, double: 0, allocs: 0 }],
  ['malloc-10',    { blocks: 10, bytes: 80,    unknown: 0, double: 0, allocs: 10 }],
  ['calloc-zero',  { blocks: 10, bytes: 80,    unknown: 0, double: 0, allocs: 11 }], // and the bytes were zeroed: the fixture returns 2 otherwise
  ['realloc-move', { blocks: 1,  bytes: 65536, unknown: 0, double: 0, allocs: 2 }], // moved, counted once
  ['realloc-null', { blocks: 1,  bytes: 8,     unknown: 0, double: 0, allocs: 1 }], // is malloc
  ['realloc-zero', { blocks: 0,  bytes: 0,     unknown: 0, double: 0, allocs: 1 }], // is free
  ['free-null',    { blocks: 0,  bytes: 0,     unknown: 0, double: 0, allocs: 0 }], // a no-op, not an unknown free
  ['double-free',  { blocks: 0,  bytes: 0,     unknown: 0, double: 1, allocs: 1 }], // poison held: the count moves, the live count does not
];

for (const [mode, want] of CASES) {
  test(`${mode}`, () => {
    const got = run(mode);
    assert.equal(got.exit, 0, `${mode}: the fixture itself failed (exit ${got.exit})`);
    if (want.allocs > 0 && got.allocs === 0) {
      // A VACUOUS RUN, refused by name: the mode declares allocations and the counter saw none, so the
      // fixture's work did not happen and every number below would be a verdict on nothing.
      assert.fail(`VACUOUS RUN: ${mode} declares ${want.allocs} allocation(s) and the counter saw 0 - the fixture did not do its work, so this mode has no verdict`);
    }
    assert.deepEqual({ blocks: got.blocks, bytes: got.bytes, unknown: got.unknown, double: got.double, allocs: got.allocs },
      { blocks: want.blocks, bytes: want.bytes, unknown: want.unknown, double: want.double, allocs: want.allocs });
  });
}

// THE TWO LIMITS OF THE POISON, asserted so they stay facts rather than fading into the code's
// comment. Neither is a defect to fix here: the first is the allocator unmapping the chunk, the second
// is the absence of a table to tell a stale pointer from a live one.
test('a double free above the mmap threshold dies on the poison read, and reports nothing', () => {
  const r = spawnSync(bin, ['double-free-big'], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.signal, 'SIGSEGV', 'the 4 MiB chunk is unmapped on free, so the poison read faults');
  assert.doesNotMatch(r.stderr || '', /LIVE total=/, 'and with no report there is no number to misread');
});

test('a child that aborts prints no total at all, which is why a missing total is a refusal', () => {
  const r = spawnSync(bin, ['abort-signal'], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.signal, 'SIGABRT');
  assert.doesNotMatch(r.stderr || '', /LIVE total=/, 'abort skips the exit path, so the counter never prints');
});

test('a double free that reused the chunk UNDER-COUNTS the live blocks, silently', () => {
  // p freed, q malloc'd into the same address, stale p freed again: the header belongs to q, so the
  // counter decrements a block that is still allocated. The fixture writes through q afterwards, which
  // is the proof q was live when the count said nothing was.
  const r = run('reuse-then-double-free');
  assert.equal(r.exit, 0, 'the fixture completed: q was still writable after the stale free');
  assert.equal(r.blocks, 0, 'the live count says nothing is alive');
  assert.equal(r.double, 0, 'and the double-free count did not move either - the under-count is silent');
});

test('the unknown-free baseline is zero on a program that allocates nothing unusual', () => {
  // Condition on trusting this counter at all: if a trivial program already shows unknown frees, the
  // number is noise and a real one hides inside it. It is zero, so any future non-zero has a cause.
  assert.equal(run('baseline').unknown, 0);
});
