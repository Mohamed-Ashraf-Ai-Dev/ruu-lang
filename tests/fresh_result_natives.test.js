// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE TWO OWNERSHIP TABLES HAVE TO MATCH THE SOURCE, IN BOTH DIRECTIONS, AND UNTIL 2 JAN NOTHING SAID SO.
//
// compiler/backend/fresh-result-natives.mjs derives FRESH_RESULT_NATIVES and FRESH_BYTES_NATIVES from the
// runtime C the compiler actually ships, and prints the diff. Its exit code counted the use-after-free
// direction (an entry the source does not prove) and the dead entries, and NOT the leak direction - a
// native that builds a block on every return and is missing from the table printed a line and left the
// exit code at 0. So the instrument reported the class it would not fail on, and nothing ran it in CI:
// on f454d766 it printed 49 unmarked Result natives and 68 unmarked bytes natives, and every one of them
// is a block the caller never frees.
//
// This test is the pin. It runs the generator, requires exit 0, and requires both tables to be reported
// with zero unmarked entries - so a native that is fresh in the source and missing from a table reds
// here, and so does a table entry the source no longer proves. The selftest is run too, because the
// comment stripper is part of the proof: it removed `//` to end of line inside string literals until
// 2 Jan, which can swallow a return on the same line, and a return the proof cannot see is a path it
// cannot classify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gen = join(root, 'compiler/backend/fresh-result-natives.mjs');
const run = (...args) => spawnSync(process.execPath, [gen, ...args], { encoding: 'utf8' });

test('both ownership tables equal the derivation, in both directions', () => {
  const r = run();
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  assert.equal(r.status, 0, `the generator exited ${r.status}:\n${out.split('\n').slice(0, 30).join('\n')}`);
  for (const table of ['FRESH_RESULT_NATIVES', 'FRESH_BYTES_NATIVES']) {
    assert.match(out, new RegExp(`${table}: (\\d+) marked, \\1 derived from the runtime source`),
      `${table} must be diffed against the derivation and read equal in both directions`);
  }
  assert.match(out, /MARKED BUT NOT FRESH \(0\)/, 'no entry may claim an ownership the source does not prove');
  const unmarked = [...out.matchAll(/FRESH BUT UNMARKED \((\d+)\)/g)].map((m) => Number(m[1]));
  assert.equal(unmarked.length, 2, 'both tables are diffed, not just the Result one');
  assert.deepEqual(unmarked, [0, 0], 'every native whose every return builds a block is marked, because an unmarked one leaks');
});

test('the proof self-tests, including a return on a line with a string containing //', () => {
  const r = run('--selftest');
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  assert.equal(r.status, 0, `the selftest exited ${r.status}:\n${out}`);
  assert.match(out, /selftest: ok fresh: a return on the same line as a string containing \/\//,
    'the comment stripper must not swallow a return that follows a string literal containing //');
  assert.doesNotMatch(out, /selftest: FAILED/);
});
