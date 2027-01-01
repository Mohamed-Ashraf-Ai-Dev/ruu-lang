// A constant that shadows a source it could be derived from goes stale silently, because nothing
// compares the two. `tools/shadow-constants.mjs` is the reader that compares them, and this file
// proves it in both directions: a pair that agrees must come back agreeing, and a pair that
// disagrees must come back disagreeing with the same subject and field named. A check that has only
// ever been seen pass is not a check, so the disagreeing case is here permanently and not only in a
// commit message.
//
// The floor at the end is the other half. The reader binds very few pairs on this tree, and a reader
// that binds nothing would also be green. If a change ever makes it bind fewer pairs than it binds
// today, that is a regression in the reader and this file says so, rather than reporting a clean run
// over an empty set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { comparePair } from '../tools/shadow-constants.mjs';

const tool = new URL('../tools/shadow-constants.mjs', import.meta.url).pathname;

test('a pair that agrees comes back agreeing', () => {
  const code = 'assert.equal(alone.blocks, 2);\n';
  const prose = '//   alone          2.00 blocks / 19.0 B per call\n';
  const pairs = comparePair(code, prose);
  assert.ok(pairs.length >= 1, 'the pair must bind at all, or the next assertion proves nothing');
  assert.equal(pairs[0].subject, 'alone');
  assert.equal(pairs[0].field, 'blocks');
  assert.equal(pairs[0].agree, true, 'code says 2 and prose says 2.00, and they are the same number');
});

test('a pair that disagrees comes back disagreeing, with the subject named', () => {
  const code = 'assert.equal(alone.blocks, 2);\n';
  const prose = '//   alone          2.50 blocks / 19.0 B per call\n';
  const pairs = comparePair(code, prose);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].agree, false, 'code says 2 and prose says 2.50, and a reader that cannot see that is not a reader');
  assert.equal(pairs[0].subject, 'alone');
  assert.equal(pairs[0].code, 2);
  assert.equal(pairs[0].prose, 2.5);
});

test('a sentence about another tree is not a claim about this one', () => {
  const code = 'assert.equal(nest.blocks, 0);\n';
  const prose = 'nest measured on f97b6ed at 6.00 blocks per iteration\n';
  const pairs = comparePair(code, prose);
  assert.equal(pairs.length, 0, 'a number stamped with a sha is a record of that tree, and comparing it is a false red');
});

test('a row with two labelled numbers does not say which is the claim', () => {
  const code = 'assert.equal(nest.blocks, 0);\n';
  const prose = '| nest.ruu | 6.00 blocks / 80.00 B | 0.00 blocks / 0.00 B |\n';
  const pairs = comparePair(code, prose);
  assert.equal(pairs.length, 0, 'two columns of blocks is ambiguous, and picking one would be a guess');
});

test('the reader is green on this tree, and binds enough to mean something', () => {
  const r = spawnSync(process.execPath, [tool, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the reader must pass on this tree:\n${r.stdout}\n${r.stderr}`);
  const m = r.stdout.match(/(\d+) bound pair\(s\) agree/);
  assert.ok(m, `the reader must report how many pairs it bound:\n${r.stdout}`);
  assert.ok(
    Number(m[1]) >= 3,
    `the reader bound ${m[1]} pair(s). It bound 3 on the tree this check was written against; fewer means the binding broke, and a green run over nothing is the defect this check exists to catch`,
  );
});
