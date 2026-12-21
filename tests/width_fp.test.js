// The exact fixed-point width and the rounded pixel width are one measurement, and the cache is
// transparent to both.
//
// The differential runs over the Arabic corpus, sampled every 8th string at one size, twice: the
// first pass fills the cache, the second reads it. Every second-pass value must equal its first-pass
// value bit for bit, for the exact width and for the rounded one. Then two counts decide whether the
// fixture can see anything at all: `off` is how many widths are not a multiple of 256 (those are the
// only ones where rounding up and truncating can differ), and `shift` is how many strings where they
// DO differ. A cache that stored the rounded width instead of the exact one makes `off` zero and
// `shift` zero, because every value it hands back would already be a whole pixel.
//
// WHY THIS FILE SWEEPS A SAMPLE AND NOT THE CORPUS. It used to run all 361 corpus strings inside a
// spawn with a 300 s timeout, and the runner decided the verdict: the same tree was green on one push
// and red on another, and the red was killed mid-pass at `cold|i=80` rather than at an assertion. A
// wall clock cannot tell a slow machine from a regression, so it no longer decides the values. The
// cost was the first shape of each string in the interpreter, about 160 ms on the machine this was
// written on, times 361 strings times two passes; 46 sampled strings exercise the same cache
// transitions and take about 10 s.
//
// AND WHY THERE IS NO COST ASSERTION HERE, measured rather than assumed: with `width_cache_clear()`
// put between the two passes - so the second pass misses every string - the timed region still came
// in at 10 ms against 7530 ms, because the expensive part of the first pass is the shaper's own
// first shape of each string and that cache is not the one this probe clears. A "warm must beat cold"
// row would therefore pass with the width cache switched off entirely: it would measure the shaper's
// cache while claiming to measure this one. The cache's own contract - hit, miss on a size or face
// change, a bounded table, every answer equal to the shaper's - is tests/width_cache.test.js, and a
// cost claim belongs to a bench with a recorded baseline, not to a gate. The probe still prints
// `time|cold=<ms>|warm=<ms>` so the numbers are visible in a log; nothing asserts them.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/width_fp.ruu', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const demo = new URL('../examples/kit-demo-ar', import.meta.url).pathname;
const corpus = new URL('../examples/kit-demo-ar/corpus_data.ruu', import.meta.url).pathname;

// HOW MANY STRINGS THE PROGRAM SAMPLES IS COUNTED, NOT WRITTEN DOWN. It was written down as 45, the
// corpus grew by one string, and this file then asserted a sample count the program could not print -
// the same stale-constant defect tests/shape_corpus.test.js already fixed for the corpus itself. The
// program samples every 8th string and prints (len + 7) / 8, so the expected count is derived from the
// same source it derives from: the corpus file.
const CORPUS_N = (readFileSync(corpus, 'utf8').match(/\bv\.push\(/g) ?? []).length;
const SAMPLES = Math.ceil(CORPUS_N / 8);

// A HANG GUARD, NOT A VERDICT. The assertions below are about values, and a runner that is slow must
// not turn a correct value into a failure. The probe takes about 10 s here and about 20 s on the
// slowest runner this has been seen on; ten minutes is the point at which something is stuck rather
// than slow, and the message says so.
//
// THE 600 s HERE IS A HANG GUARD, NOT A BUDGET: it is where something is stuck, not where something
// is slow. The per-string cost this test pays is the INTERPRETER, not the shaper. Measured on this
// fixture: about 0.37 ms per fresh string built natively (--backend=llvm) against about 169 ms
// interpreted, roughly 450x, with identical counts from both builds (n=46 off=46 shift=46 hits=136
// bad=0). A second probe over a different corpus measured 0.75 ms and 260 ms, about 350x - the ratio
// is the point, not the absolute. The two builds must print the same counts, which is what makes
// this the same work at two speeds rather than two different programs.
const HANG_GUARD_MS = 600000;

function fields(line) {
  const out = {};
  for (const part of line.split('|').slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

// One run, shared by both rows: the probe is the expensive part and both rows read the same output.
let cached;
function probe() {
  if (cached) return cached;
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${gpu}`, `--module-root=${demo}`],
    { encoding: 'utf8', timeout: HANG_GUARD_MS });
  assert.equal(r.status, 0,
    `the width probe did not finish in ${HANG_GUARD_MS} ms or exited non-zero (status ${r.status}, signal ${r.signal}); this is a hang guard, not a timing budget:\n${r.stdout}\n${r.stderr}`);
  cached = String(r.stdout);
  return cached;
}

function check(out) {
  const cold = new Map();
  const warm = new Map();
  let count = null;
  for (const line of String(out).split('\n')) {
    if (line.startsWith('cold|')) { const f = fields(line); cold.set(f.i, f); }
    else if (line.startsWith('warm|')) { const f = fields(line); warm.set(f.i, f); }
    else if (line.startsWith('count|')) count = fields(line);
  }
  assert.ok(count, `no count line in:\n${out}`);
  assert.equal(Number(count.n), SAMPLES, `every 8th of the ${CORPUS_N}-string corpus`);
  assert.equal(cold.size, SAMPLES, 'one cold line per sampled string');
  assert.equal(warm.size, SAMPLES, 'one warm line per sampled string');
  // The cache is transparent: the same string measured again answers bit for bit the same, in the
  // exact width and in the rounded one.
  for (const [i, c] of cold) {
    const w = warm.get(i);
    assert.equal(w.fp, c.fp, `string ${i}: warm fp ${w.fp} against cold ${c.fp}`);
    assert.equal(w.w, c.w, `string ${i}: warm w ${w.w} against cold ${c.w}`);
  }
  // measure() is the exact width rounded up, on every string, not on most of them.
  for (const [i, c] of cold) {
    assert.equal(Number(c.w), Math.floor((Number(c.fp) + 255) / 256), `string ${i}: w ${c.w} from fp ${c.fp}`);
  }
  // The fixture must be able to see the difference it is about, or it proves nothing.
  assert.ok(Number(count.off) > 0, `no width off a 256 boundary in ${count.n} strings - the differential is blind`);
  assert.ok(Number(count.shift) > 0, `no string where truncating differs from rounding up in ${count.n} strings`);
  assert.equal(Number(count.bad), 0, `${count.bad} of the sampled corpus strings: a cached exact width disagrees with the shaper`);
  assert.ok(Number(count.hits) >= SAMPLES, `the second pass must hit, saw ${count.hits}`);
  return count;
}

test('width: the exact fixed-point width and the rounded one, cached and not', () => {
  check(probe());
});
