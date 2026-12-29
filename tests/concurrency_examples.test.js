// The two concurrency examples are the documentation for channels and a mutex, so the test runs the
// example files themselves rather than a copy of them: one copy, no drift, and an example that stops
// working goes red here.
//
// Each acceptance is a property, not a run. The counter is exactly WORKERS * PER_WORKER - a lost update
// gives a smaller number, which is the failure the lock exists to prevent - and the pipeline pins the
// exact FIFO sequence, the count against the count sent, and the bound: a channel holding its capacity
// refuses another value and takes one again after a receive.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.conc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The numbers the examples are built on, restated here so the assertions are this test's own.
const WORKERS = 4;
const PER_WORKER = 5000;
const ITEMS = 50;

const CASES = [
  {
    example: 'concurrency_counter.ruu',
    want: [String(WORKERS * PER_WORKER)],
    why: `${WORKERS} workers adding one ${PER_WORKER} times each is ${WORKERS * PER_WORKER}, never less`,
  },
  {
    example: 'concurrency_pipeline.ruu',
    want: [
      'full=true',
      'first=100',
      'room=true',
      // 101 was queued before the producer started, then 0..ITEMS-1 in the producer's own order.
      // 101 queued before the producer started, then the producer's own 0..ITEMS-1 in order, then the
      // count: ITEMS + 1 received, so nothing was lost and nothing arrived twice.
      [String(101), ...Array.from({ length: ITEMS }, (_, i) => String(i)), `count=${ITEMS + 1}`].join(','),
    ],
    why: 'one queue, one order, and as many items received as were sent',
  },
];

for (const backend of ['js', 'llvm']) {
  for (const c of CASES) {
    test(`${c.example} on ${backend}`, (t) => {
      if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
      const src = join(root, 'examples', c.example);
      const out = join(dir, `${c.example.replace('.ruu', '')}-${backend}`);
      const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
      assert.equal(b.status, 0, b.stderr);
      const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
      const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.trim(), c.want.join('\n'), `${c.why}\n${r.stdout}`);
    });
  }
}
