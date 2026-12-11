// Three instruments, three line formats, and no parser may read another's output.
//
// The runner in tools/leak/measure.mjs decides "did the program run, and did the instrument say
// anything" for every shim, and it takes the shim's line as a parameter. That is only safe if the
// parameters cannot be confused: a dfree row that read the counter's output and reported fires would
// be an instrument pretending to be another instrument, and it would look like a green row.
//
// The counter is about to grow per-class lines, which is exactly when a substring starts matching
// something it should not, so this matrix is pinned before the format changes rather than after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
import { COUNTER, DFREE, SITE } from '../tools/leak/measure.mjs';

// Real lines, copied from each shim's own output, not written from memory of them. The counter's
// line gained `allocs=` when the counter started counting calls, and this sample did not follow it:
// the file then failed its own first assertion ("counter parser FAILED to read its own counter line")
// and the second one threw on a null match. A sample written from memory of a format is the same
// defect as a comment naming a generator that does not exist, so the format is now read out of the
// shim's own printf below and this literal has to agree with it.
const SAMPLES = {
  counter: 'LIVE total=1007 bytes=52226 allocs=1007\nLIVE size=48 count=1000 bytes=48000\nLIVE size=99999 count=1 bytes=4096\n',
  dfree: 'DOUBLE FREE 0x55d0c0\nDFREE fires=0\n',
  site: 'SITE cnt=1000 bytes=48000 bt=ruuf_mk+0x12 ruuf_main+0x40\n',
};

const PARSERS = { counter: COUNTER, dfree: DFREE, site: SITE };

test('each parser reads its own shim and refuses the other two', () => {
  const wrong = [];
  for (const [pname, parser] of Object.entries(PARSERS)) {
    for (const [sname, sample] of Object.entries(SAMPLES)) {
      const hit = parser.re.exec(sample);
      if (pname === sname && !hit) wrong.push(`${pname} parser FAILED to read its own ${sname} line`);
      if (pname !== sname && hit) wrong.push(`${pname} parser read the ${sname} line ("${hit[0]}")`);
    }
  }
  // 3 correct matches and 6 refusals; a wrong entry names both sides so the fix is obvious.
  assert.deepEqual(wrong, []);
});

test('the parsers carry the field names their callers read', () => {
  assert.deepEqual(Object.keys(COUNTER.fields(COUNTER.re.exec(SAMPLES.counter))), ['blocks', 'bytes', 'allocs']);
  assert.deepEqual(Object.keys(DFREE.fields(DFREE.re.exec(SAMPLES.dfree))), ['fires']);
  assert.deepEqual(Object.keys(SITE.fields(SITE.re.exec(SAMPLES.site))), ['sites', 'bytes']);
});

test('a counter per-class line cannot satisfy the dfree or site patterns', () => {
  // The specific hazard named when this file was written: the counter growing per-class lines.
  const perClass = 'LIVE size=48 count=1000 bytes=48000';
  assert.equal(DFREE.re.exec(perClass), null);
  assert.equal(SITE.re.exec(perClass), null);
});

test('the counter sample agrees with the counter shim\'s own printf', () => {
  // THE DRIFT GUARD. The sample above was stale once already, and the failure it caused looked like
  // the parser being broken rather than the sample being old. The shim's format string is the source
  // of truth, so it is read from the C and compared with the sample: every field the printf emits
  // must appear in the sample line, and every field the parser requires must appear in the printf.
  const c = readFileSync(join(root, 'tools/leak/mtrack_live.c'), 'utf8');
  const line = /fprintf\(stderr, "(LIVE total=[^"]*)"/.exec(c);
  assert.ok(line, 'the counter shim no longer has the LIVE total fprintf this test reads');
  const emitted = [...line[1].matchAll(/([a-z_]+)=%/g)].map((m) => m[1]);
  const sample = SAMPLES.counter.split('\n')[0];
  const present = [...sample.matchAll(/([a-z_]+)=/g)].map((m) => m[1]);
  assert.deepEqual(present, emitted, `the sample line carries ${present.join(',')} where the shim emits ${emitted.join(',')}`);
  const required = COUNTER.re.source.replace(/\\d\+/g, '').match(/[a-z_]+=/g).map((x) => x.slice(0, -1));
  assert.deepEqual([...new Set(required)].sort(), [...new Set(emitted)].sort(),
    'the parser requires a field the shim does not emit, or the shim emits one the parser ignores');
});
