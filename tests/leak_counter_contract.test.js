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
  assert.ok(total && extra, `${mode}: the counter printed no report (exit ${r.status}): ${err.trim().split('\n').slice(-1)[0]}`);
  return { exit: r.status, blocks: Number(total[1]), bytes: Number(total[2]), unknown: Number(extra[1]), double: Number(extra[2]) };
}

// mode, expected. Every number is the contract's answer, not this implementation's.
const CASES = [
  ['baseline',     { blocks: 0,  bytes: 0,     unknown: 0, double: 0 }],
  ['malloc-10',    { blocks: 10, bytes: 80,    unknown: 0, double: 0 }],
  ['calloc-zero',  { blocks: 10, bytes: 80,    unknown: 0, double: 0 }], // and the bytes were zeroed: the fixture returns 2 otherwise
  ['realloc-move', { blocks: 1,  bytes: 65536, unknown: 0, double: 0 }], // moved, counted once
  ['realloc-null', { blocks: 1,  bytes: 8,     unknown: 0, double: 0 }], // is malloc
  ['realloc-zero', { blocks: 0,  bytes: 0,     unknown: 0, double: 0 }], // is free
  ['free-null',    { blocks: 0,  bytes: 0,     unknown: 0, double: 0 }], // a no-op, not an unknown free
  ['double-free',  { blocks: 0,  bytes: 0,     unknown: 0, double: 1 }], // poison held: the count moves, the live count does not
];

for (const [mode, want] of CASES) {
  test(`${mode}`, () => {
    const got = run(mode);
    assert.equal(got.exit, 0, `${mode}: the fixture itself failed (exit ${got.exit})`);
    assert.deepEqual({ blocks: got.blocks, bytes: got.bytes, unknown: got.unknown, double: got.double }, want);
  });
}

test('the unknown-free baseline is zero on a program that allocates nothing unusual', () => {
  // Condition on trusting this counter at all: if a trivial program already shows unknown frees, the
  // number is noise and a real one hides inside it. It is zero, so any future non-zero has a cause.
  assert.equal(run('baseline').unknown, 0);
});
