// The site instrument's survivor table, driven past several doublings on the host.
//
// The table answered confidently and wrongly twice: it had a fixed capacity and silently dropped
// every insert past it (617,061 blocks lost on the device, and a live column that under-counted with
// no way to say which site it belonged to), and it recomputed live by walking the survivor table, so
// one dropped insert corrupted the whole column and a program that asked for the table twice printed
// the sum of two walks.
//
// This drives 2,500,000 distinct blocks through 100 sites, which is more than three doublings from the
// starting capacity, and checks the counters against arithmetic that has nothing to do with the
// table: every block noted is one allocation, every block dropped is one survivor gone, and the live
// sum must fall by exactly the number dropped. If the table drops an insert, `lost` says so and the
// live sum comes up short - which is the failure this test exists to catch, so it fails on it rather
// than reporting a number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const llvmJs = resolve(here, '../compiler/backend/llvm.js');

function siteRuntime() {
  const src = readFileSync(llvmJs, 'utf8');
  const start = src.indexOf('const SITES_RT_C = String.raw`');
  assert.ok(start >= 0, 'SITES_RT_C is in llvm.js');
  const open = start + 'const SITES_RT_C = String.raw`'.length;
  const end = src.indexOf('\n`;', open);
  assert.ok(end > open, 'SITES_RT_C is a closed template');
  return src.slice(open, end);
}

// More blocks than the fixed table this replaced could hold (2,097,152 entries), so the same driver
// reds on the old table for the loss as well as for having no growth at all.
const N = 2500000;
const PER = N / 100;

const DRIVER = `
#include <stdio.h>
void (*ruu_site_hook)(void);
#define NOTE(n) ruu_site_note((void *)(unsigned long)(((n) + 1) * 64), (n) % 100)
int main(void) {
  for (unsigned long i = 0; i < ${N}UL; i++) NOTE(i);
  fprintf(stderr, "--- after note ---\\n");
  ruu_site_dump();
  // The first half of the blocks are ids 0..99 over and over, so this drops exactly half of every
  // site's blocks and leaves the other half held.
  for (unsigned long i = 0; i < ${N / 2}UL; i++) ruu_site_drop((void *)(unsigned long)((i + 1) * 64));
  fprintf(stderr, "--- after drop ---\\n");
  ruu_site_dump();
  return 0;
}
`;

function dumps(out) {
  // One dump ends at its SITEINSTR line, which is printed last on purpose: that is what makes a dump
  // a unit. The destructor prints a third dump at exit, and the test uses it as a second reading of
  // the same state rather than ignoring it.
  const groups = [];
  let cur = null;
  for (const raw of out.split('\n')) {
    const line = raw.trim();
    const m = /^SITELIVE (\d+) total=(\d+) live=(\d+)$/.exec(line);
    if (m) {
      cur ??= { total: 0, liveSum: 0, live: new Map(), info: null };
      cur.total += Number(m[2]);
      cur.liveSum += Number(m[3]);
      cur.live.set(Number(m[1]), Number(m[3]));
      continue;
    }
    const s = /^SITEINSTR (lost=.*)$/.exec(line);
    if (s) {
      cur ??= { total: 0, liveSum: 0, live: new Map(), info: null };
      cur.info = Object.fromEntries(s[1].split(' ').filter((t) => t.includes('=')).map((t) => t.split('=')));
      groups.push(cur);
      cur = null;
    }
  }
  return groups;
}

test('the survivor table grows instead of dropping inserts, and live is a counter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-sites-tab-'));
  try {
    const c = join(dir, 'sites.c');
    writeFileSync(c, siteRuntime() + DRIVER);
    const bin = join(dir, 'sites');
    // The wrap flags are the ones the real link uses: without them __real_free and __real_realloc
    // have no definition, which is exactly what a reader of this test should see rather than a stub.
    const cc = spawnSync('cc', ['-O1', '-Wl,--wrap=free', '-Wl,--wrap=realloc', '-o', bin, c], { encoding: 'utf8' });
    assert.equal(cc.status, 0, `the site runtime compiles on the host:\n${(cc.stderr ?? '').slice(0, 900)}`);
    const r = spawnSync(bin, [], { encoding: 'utf8' });
    assert.equal(r.status, 0, `the driver ran:\n${(r.stderr ?? '').slice(0, 400)}`);
    const groups = dumps((r.stdout ?? '') + (r.stderr ?? ''));
    assert.equal(groups.length, 3, 'two dumps asked for, and the destructor prints a third');
    const [afterNote, afterDrop, atExit] = groups;

    // The counters, first: 400,000 allocations over 100 sites, and not one insert lost.
    assert.equal(afterNote.info.lost, '0', `no insert was dropped (lost=${afterNote.info.lost})`);
    assert.equal(afterNote.info.drop_missed, '0', 'every drop found its block');
    assert.equal(afterNote.total, N, 'every note is counted as an allocation');
    assert.equal(afterNote.liveSum, N, 'every noted block is a survivor while nothing is dropped');
    assert.ok(Number(afterNote.info.grows) >= 2,
      `the table doubled at least twice to hold ${N} blocks (grows=${afterNote.info.grows})`);
    assert.ok(Number(afterNote.info.cap) >= N,
      `the capacity is at least the number of live blocks (cap=${afterNote.info.cap})`);
    assert.ok(Number(afterNote.info.tab_bytes) > 0, 'the table states its own resident cost');

    // Half the blocks dropped: the live sum falls by exactly 200,000 and the allocation count does not
    // move. A dump that added to the previous walk would read 600,000 here.
    assert.equal(afterDrop.total, N, 'dropping a block does not change the allocation count');
    assert.equal(afterDrop.liveSum, N / 2, `the live sum is the blocks still held (${afterDrop.liveSum})`);
    assert.equal(afterDrop.info.lost, '0', 'still no insert dropped after the doublings');
    for (const [id, n] of afterDrop.live) {
      assert.equal(n, PER / 2, `site ${id} holds half of its ${PER} blocks`);
    }
    assert.equal(afterDrop.live.size, 100, 'all 100 sites are still named');
    // The destructor reads the same state again. A dump that added to the previous walk would print
    // 400,000 here, which is the defect that made a site with an identical allocation count in two
    // runs report a positive live delta between them.
    assert.equal(atExit.liveSum, N / 2, `the exit dump repeats the state, it does not add to it (${atExit.liveSum})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
