// An internal error has to leave a durable record. A crash that happens once in a hundred builds
// cannot be reproduced on request, so "set RUU_DEBUG=1 and try again" is a dead end, and a crash
// inside the worker thread used to reach describeInternalError with no file and no stack at all.
// These tests pin the record: the two lines name a file, and the file holds the stack, the argv and
// the file being processed, with RUU_DEBUG unset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describeInternalError, writeCrashReport } from '../compiler/tools/internal-error.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-crash-report-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function boom() {
  try { throw new Error('deliberate compiler failure'); } catch (e) { return e; }
}

test('an internal error writes the stack to a file and names it, with RUU_DEBUG unset', () => {
  const was = process.env.RUU_CRASH_DIR;
  process.env.RUU_CRASH_DIR = dir;
  delete process.env.RUU_DEBUG;
  try {
    const before = new Set(readdirSync(dir));
    const lines = describeInternalError(boom(), 'examples/x.ruu');
    assert.equal(lines.length, 2, 'the terminal gets two lines, not a stack');
    assert.match(lines[0], /examples\/x\.ruu: internal error while processing examples\/x\.ruu: deliberate compiler failure/);
    assert.match(lines[1], /this is a bug in ruu, not in your program/);
    const report = lines[1].match(/are in (\S+)$/);
    assert.ok(report, `the second line must name the report file: ${lines[1]}`);
    const path = report[1];
    assert.ok(readdirSync(dir).some((f) => !before.has(f)), 'a new report file was written');
    const body = readFileSync(path, 'utf8');
    assert.match(body, /message: deliberate compiler failure/);
    assert.match(body, /stack:/);
    assert.match(body, /at boom/);
    assert.match(body, /argv: \[/);
    assert.match(body, /file: examples\/x\.ruu/);
    assert.match(body, new RegExp(`node: `));
  } finally {
    if (was === undefined) delete process.env.RUU_CRASH_DIR; else process.env.RUU_CRASH_DIR = was;
  }
});

test('RUU_DEBUG adds the stack to the terminal without replacing the file', () => {
  const was = process.env.RUU_CRASH_DIR;
  process.env.RUU_CRASH_DIR = dir;
  try {
    const lines = describeInternalError(boom(), null, true);
    assert.ok(lines.length > 2, 'the stack is printed as well');
    assert.match(lines.slice(2).join('\n'), /at boom/);
    assert.match(lines[1], /are in \S+$/);
  } finally {
    if (was === undefined) delete process.env.RUU_CRASH_DIR; else process.env.RUU_CRASH_DIR = was;
  }
});

test('a report is written even when the error carries no stack, and the write never throws', () => {
  const was = process.env.RUU_CRASH_DIR;
  process.env.RUU_CRASH_DIR = dir;
  try {
    const bare = { message: 'no stack here' };
    const path = writeCrashReport(bare, 'y.ruu');
    assert.ok(path, 'a path came back');
    assert.match(readFileSync(path, 'utf8'), /the error carried no stack/);
    // A directory that cannot be created is reported, not thrown.
    process.env.RUU_CRASH_DIR = join(dir, 'x'.repeat(300), 'y');
    const lines = describeInternalError(boom(), 'z.ruu');
    assert.match(lines[1], /could not be written to a file/);
  } finally {
    if (was === undefined) delete process.env.RUU_CRASH_DIR; else process.env.RUU_CRASH_DIR = was;
  }
});

test('the command line reports the same file through a spawned process', () => {
  const src = `
    import { describeInternalError } from ${JSON.stringify(new URL('../compiler/tools/internal-error.js', import.meta.url).pathname)};
    for (const l of describeInternalError(new Error('spawned failure'), 'p.ruu')) console.error(l);
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], {
    encoding: 'utf8', env: { ...process.env, RUU_CRASH_DIR: dir, RUU_DEBUG: '' },
  });
  assert.equal(r.status, 0, r.stderr);
  const path = r.stderr.match(/are in (\S+)$/m)?.[1];
  assert.ok(path, r.stderr);
  assert.match(readFileSync(path, 'utf8'), /message: spawned failure/);
});

// The same routing decides the opposite case: a tool refusing to act on this target, and a flag
// given a value it cannot take, are answers about the request, not crashes in the compiler. Both
// used to reach describeInternalError and print "this is a bug in ruu, not in your program" - the
// class `ruu keygen` twice on one keystore belonged to. Neither may leave a crash report, and the
// exit code has to say which kind of answer it was.
const bin = new URL('../bin/ruu.js', import.meta.url).pathname;

test('a refusal about the target is one line and leaves no crash report', () => {
  const before = new Set(readdirSync(dir));
  const r = spawnSync(process.execPath, [bin, 'clean'], {
    cwd: '/', encoding: 'utf8', env: { ...process.env, RUU_CRASH_DIR: dir, RUU_DEBUG: '' },
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /^ruu: refusing to clean \/: run it inside a project$/m);
  assert.doesNotMatch(r.stderr, /bug in ruu/);
  assert.doesNotMatch(r.stderr, /internal error/);
  assert.deepEqual(readdirSync(dir).filter((f) => !before.has(f)), [], 'a refusal is not a crash');
});

test('a flag given a value it cannot take is a usage error, not a crash', () => {
  const work = mkdtempSync(join(tmpdir(), 'ruu-flag-'));
  const file = join(work, 'x.ruu');
  writeFileSync(file, 'fn main() { print("x"); }\n');
  const before = new Set(readdirSync(dir));
  const r = spawnSync(process.execPath, [bin, 'test', '--test-steps=0', file], {
    encoding: 'utf8', env: { ...process.env, RUU_CRASH_DIR: dir, RUU_DEBUG: '' },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /error: --test-steps needs a positive integer/);
  assert.doesNotMatch(r.stderr, /bug in ruu/);
  assert.deepEqual(readdirSync(dir).filter((f) => !before.has(f)), [], 'a usage error is not a crash');
  rmSync(work, { recursive: true, force: true });
});
