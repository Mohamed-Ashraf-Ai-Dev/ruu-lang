// The exact fixed-point width and the rounded pixel width are one measurement, and the cache is
// transparent to both.
//
// The differential runs over the 360-string Arabic corpus at one size, twice: the first pass fills
// the cache, the second reads it. Every second-pass value must equal its first-pass value bit for
// bit, for the exact width and for the rounded one. Then two counts decide whether the fixture can
// see anything at all: `off` is how many widths are not a multiple of 256 (those are the only ones
// where rounding up and truncating can differ), and `shift` is how many strings where they DO
// differ. A cache that stored the rounded width instead of the exact one makes `off` zero and
// `shift` zero, because every value it hands back would already be a whole pixel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/width_fp.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const demo = new URL('../examples/kit-demo-ar', import.meta.url).pathname;

function fields(line) {
  const out = {};
  for (const part of line.split('|').slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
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
  assert.equal(Number(count.n), 45, 'every 8th of the 360-string corpus');
  assert.equal(cold.size, 45, 'one cold line per sampled string');
  assert.equal(warm.size, 45, 'one warm line per sampled string');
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
  assert.equal(Number(count.bad), 0, `${count.bad} of the 360 corpus strings: a cached exact width disagrees with the shaper`);
  assert.ok(Number(count.hits) >= 45, `the second pass must hit, saw ${count.hits}`);
}

test('width: the exact fixed-point width and the rounded one, cached and not', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${gpu}`, `--module-root=${demo}`],
    { encoding: 'utf8', timeout: 300000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  check(String(r.stdout));
});
