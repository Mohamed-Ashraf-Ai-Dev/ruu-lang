// Copyright (c) 2026 Mohamed Ashraf; MIT licensed; see LICENSE.
// A lane job whose records never arrived used to throw out of readdirSync and conclude FAILURE, which
// is the same word a failing test produces: the history then says a test failed when no test ran, and
// the next person reads a log that does not exist. These cases hold both directions - the missing
// path names itself and says nothing ran, and the ordinary union failure still says what it always
// said, so the new sentence cannot be a message that appears for every problem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(args) {
  const r = spawnSync(process.execPath, [join(root, 'tools/test-lanes.mjs'), ...args], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

test('a records directory that does not exist names the path and says no test ran', () => {
  const dir = join(tmpdir(), 'test-lanes-records-absent-does-not-exist');
  const r = run(['--lanes', '2', '--check', '--records', dir]);
  // 2, not 1: a refusal is now its own exit code, so no wrapper can average it into a failing test.
  assert.equal(r.status, 2, `the check did not refuse a verdict with no records at all: ${r.out}`);
  assert.match(r.out, /NO TEST RAN in this job/, `the failure does not say nothing ran: ${r.out}`);
  assert.ok(r.out.includes(dir), `the failure does not name the path it looked in: ${r.out}`);
  assert.match(r.out, /This is not a failing test/, `the failure reads like a failing test: ${r.out}`);
  // The old behaviour, for the record: a stack from readdirSync is what a reader cannot tell apart
  // from a test failure.
  assert.doesNotMatch(r.out, /readdirSync|ENOENT/, `the failure is still a raw throw: ${r.out}`);
});

test('a records directory that is there but empty says so, rather than reporting every lane as silent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-lanes-empty-'));
  try {
    const r = run(['--lanes', '2', '--check', '--records', dir]);
    assert.equal(r.status, 2, `the check did not refuse a verdict with an empty records directory: ${r.out}`);
    assert.match(r.out, /holds no \.json record/, `the empty case is not named as empty: ${r.out}`);
    assert.match(r.out, /NO TEST RAN in this job/, `the empty case does not say nothing ran: ${r.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an ordinary union failure still reports the union, and does not claim nothing ran', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-lanes-bogus-'));
  try {
    // A record that parses but describes a lane that ran the wrong set: this is a real check failure,
    // and the "no test ran" sentence must not appear for it or the two cases are indistinguishable.
    writeFileSync(join(dir, 'lane-0.json'), JSON.stringify({ lane: 0, files: ['tests/nope.test.js'], tests: 1, pass: 1, fail: 0, complete: true }));
    const r = run(['--lanes', '2', '--check', '--records', dir]);
    assert.equal(r.status, 1, `a bogus record was accepted: ${r.out}`);
    assert.match(r.out, /did not run the set this tree computes for it/, `the union failure is not named: ${r.out}`);
    assert.doesNotMatch(r.out, /NO TEST RAN/, `the union failure claims nothing ran: ${r.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('counts with no file list names the missing list instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-lanes-counts-'));
  try {
    const tap = join(dir, 'lane.tap');
    writeFileSync(tap, 'TAP version 13\n1..0\n# tests 0\n# pass 0\n# fail 0\n# skipped 0\n');
    const missing = join(dir, 'lane.files');
    const r = run(['--lanes', '2', '--lane', '0', '--counts', tap, '--files', missing, '--out', join(dir, 'lane.json')]);
    assert.equal(r.status, 1, `counts passed with no file list: ${r.out}`);
    assert.ok(r.out.includes(missing), `the failure does not name the missing list: ${r.out}`);
    assert.match(r.out, /not a failing test/, `the failure reads like a failing test: ${r.out}`);
    assert.doesNotMatch(r.out, /readdirSync|ENOENT/, `the failure is still a raw throw: ${r.out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
