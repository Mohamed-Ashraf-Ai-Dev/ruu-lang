// The runner's verdict, fed the exact case it was written for: 78 files asked, results for none.
//
// A run that starts every file and reports nothing for any of them printed "COMPLETE - 0 tests, 0
// fail, 78 files asked". Every number in that line was true and the line read as a pass, which is
// the failure mode this whole file exists to make impossible. The controls below are the two ways a
// verdict can be wrong in the other direction: a legitimate zero (a file whose tests are all skipped)
// must NOT fail the run, and a single failure must.
import test from 'node:test';
import assert from 'node:assert/strict';
import { verdict } from '../tools/test-run-verdict.mjs';

const asked = (n, results) => verdict(n, results);
const okFile = (file, tests = 3) => ({ file, reported: true, tests, fail: 0 });

test('a batch that starts files and reports no results is not complete', () => {
  const files = Array.from({ length: 78 }, (_, i) => `tests/f${i}.test.js`);
  const v = asked(files.length, files.map((file) => ({ file, reported: false })));
  assert.equal(v.complete, false, '78 files started and none answered must not be a pass');
  assert.match(v.why.join('; '), /78 of 78 files printed no summary/);
  assert.equal(v.tests, 0);
});

test('one silent file in a batch of otherwise good files is not complete', () => {
  const v = asked(3, [okFile('a'), { file: 'b', reported: false }, okFile('c')]);
  assert.equal(v.complete, false);
  assert.match(v.why.join('; '), /1 of 3 files printed no summary \(b\)/);
});

test('controls: a legitimate zero-test file passes and is named, and a failure fails', () => {
  const zero = asked(2, [okFile('a', 0), okFile('b', 4)]);
  assert.equal(zero.complete, true, 'a file whose tests are all skipped is not a silent batch');
  assert.deepEqual(zero.empty, ['a']);

  const red = asked(2, [okFile('a'), { file: 'b', reported: true, tests: 2, fail: 1 }]);
  assert.equal(red.complete, false);
  assert.match(red.why.join('; '), /1 fail/);
});
