// A count that cannot tell "passed" from "did not run" is not a verdict. These are the two shapes the
// gate in tools/case-counts.mjs exists for, and both are proved red here rather than described:
//
//   registers_nothing.test.js  declares one case behind a false condition. Node prints a single
//                              top-level entry NAMED AFTER THE FILE, so the count is 1 and the run is
//                              green - the number cannot see it, the name can.
//   three_of_ten.test.js       declares ten cases and registers three. The count reads 3, which is
//                              right for what ran and wrong for what was declared; only a recorded
//                              count makes the loss visible.
//
// The last test pins the reason the mechanism is a recorded count rather than a count of `test(`
// call sites: the fixture has TWO call sites and registers THREE cases, so a source count is wrong in
// the direction that would make a healthy tree red. That was the alternative the row proposed, and
// this is the evidence that retires it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = new URL('..', import.meta.url).pathname;
const tool = new URL('../tools/case-counts.mjs', import.meta.url).pathname;
const runner = new URL('./run-tests.mjs', import.meta.url).pathname;
const nothing = 'tests/fixtures/case_counts/registers_nothing.test.js';
const partial = 'tests/fixtures/case_counts/three_of_ten.test.js';
const dir = mkdtempSync(join(tmpdir(), 'ruu-case-counts-'));

function laneLog(files, from = root) {
  const log = join(dir, `log-${Math.random().toString(36).slice(2)}.txt`);
  const r = spawnSync(process.execPath, [runner, ...files], { encoding: 'utf8', cwd: from });
  writeFileSync(log, `${r.stdout}${r.stderr}`);
  return log;
}

function gate(log, files, table, mode = '--check') {
  const list = join(dir, `files-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(list, `${files.join('\n')}\n`);
  return spawnSync(process.execPath, [tool, mode, log, '--files', list, '--table', table], { encoding: 'utf8', cwd: root });
}

test('a file that registers no cases is red, and the count alone could not have seen it', () => {
  const log = laneLog([nothing]);
  const table = join(dir, 'none.json');
  writeFileSync(table, '{"files":{}}\n');
  // What the count says: one test, passing. That is the defect this gate exists for.
  assert.match(
    readFileSync(log, 'utf8'),
    /RUU-RUN: ok tests\/fixtures\/case_counts\/registers_nothing\.test\.js - 1 tests, 0 fail/,
    'the runner must report it as one passing test, which is the shape being fixed',
  );
  const r = gate(log, [nothing], table);
  assert.equal(r.status, 1, `a file that registered nothing must fail the gate:\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /registered NO cases/, 'the failure must say the file contributed none, not that a count was short');
});

test('a file that registers fewer cases than it was recorded with is red, naming both numbers', () => {
  const full = laneLog([partial]);
  const table = join(dir, 'recorded.json');
  const rec = gate(full, [partial], table, '--record');
  assert.equal(rec.status, 0, rec.stdout + rec.stderr);
  assert.match(readFileSync(table, 'utf8'), /"tests\/fixtures\/case_counts\/three_of_ten\.test\.js": 3/,
    'the recorded count must be the three this file registers');

  // The same shape with one case lost, run through the same runner: this is the decrease the gate is for.
  const fewer = join(root, 'tests/fixtures/case_counts/three_of_two.test.js');
  writeFileSync(fewer, readFileSync(new URL('./fixtures/case_counts/three_of_ten.test.js', import.meta.url), 'utf8').replace('i < 3', 'i < 2'));
  try {
    const lost = laneLog(['tests/fixtures/case_counts/three_of_two.test.js']);
    const log = join(dir, 'lost.txt');
    writeFileSync(log, readFileSync(lost, 'utf8').replaceAll('three_of_two.test.js', 'three_of_ten.test.js'));
    const r = gate(log, [partial], table);
    assert.equal(r.status, 1, `a lost case must fail the gate:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /registered 2 case\(s\) where 3 were recorded/, 'the failure must name both numbers');
  } finally {
    spawnSync('rm', ['-f', fewer]);
  }
});

test('a file that is not in the table is red, so a new file cannot pass unwatched', () => {
  const log = laneLog([partial]);
  const table = join(dir, 'empty.json');
  writeFileSync(table, '{"files":{}}\n');
  const r = gate(log, [partial], table);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /is not in .* so there is no count to hold it to/, 'the failure must say the file was never recorded');
});

test('a recorded file that still registers its cases is green', () => {
  const log = laneLog([partial]);
  const table = join(dir, 'ok.json');
  assert.equal(gate(log, [partial], table, '--record').status, 0);
  const r = gate(log, [partial], table);
  assert.equal(r.status, 0, `a healthy file must pass:\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /every one of 1 file\(s\) registered the cases it was recorded with/);
});

test('the source-count alternative is refuted by this fixture: two call sites, three cases', () => {
  const src = readFileSync(new URL('./fixtures/case_counts/three_of_ten.test.js', import.meta.url), 'utf8');
  // A source count strips comments, or it counts the ones that mention test() in prose.
  const code = src.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  const callSites = (code.match(/\btest\(/g) || []).length;
  const log = laneLog([partial]);
  const registered = Number(/RUU-RUN: ok \S+ - (\d+) tests?/.exec(readFileSync(log, 'utf8'))[1]);
  assert.equal(callSites, 2, 'the fixture has two test() call sites');
  assert.equal(registered, 3, 'and registers three cases');
  assert.notEqual(callSites, registered,
    'a gate that counted call sites would be red on a healthy tree, which is why the mechanism is a recorded count');
});
