// A throw nothing caught and a rejection nothing awaited used to end the process with a bare stack,
// and inside a worker thread a rejection was only a warning: `ruu build` printed its success line
// and exited 0 while an async failure had already been swallowed. A build that did not build and
// says it did is the worst outcome the command has, because the user ships a stale artifact and
// believes it is new.
//
// The exit code is the part that must never be wrong, so it is what these tests check first; the
// report is checked because a crash nobody can diagnose is only half reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { installCrashHandlers } from '../compiler/tools/internal-error.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-crash-handlers-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const MODULE = new URL('../compiler/tools/internal-error.js', import.meta.url).pathname;

function run(script, env = {}) {
  const file = join(dir, `probe-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, `import { installCrashHandlers, exitAfterDrain } from ${JSON.stringify(MODULE)};\n${script}`);
  const crashDir = mkdtempSync(join(dir, 'reports-'));
  const r = spawnSync(process.execPath, [file], {
    encoding: 'utf8', timeout: 60000,
    env: { ...process.env, RUU_CRASH_DIR: crashDir, ...env },
  });
  return { ...r, crashDir, reports: readdirSync(crashDir) };
}

test('a throw nothing caught exits non-zero and writes a report that names the stack', () => {
  const r = run(`installCrashHandlers(() => 'examples/x.ruu', 'worker');
setTimeout(() => { const c = {}; c.self = c; throw new Error('timer boom'); }, 0);`);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /examples\/x\.ruu: internal error while processing examples\/x\.ruu: timer boom/);
  assert.equal(r.reports.length, 1, r.stderr);
  const report = readFileSync(join(r.crashDir, r.reports[0]), 'utf8');
  assert.match(report, /note: uncaught exception/);
  assert.match(report, /file: examples\/x\.ruu/);
  assert.match(report, /message: timer boom/);
  assert.match(report, /stack:\nError: timer boom\n\s+at /);
});

test('a rejection nothing awaited exits non-zero and writes a report', () => {
  // this is the one that used to pass as success
  const r = run(`installCrashHandlers(() => 'examples/x.ruu', 'worker');
async function build() { await Promise.resolve(); void Promise.reject(new Error('rejection boom')); await Promise.resolve(); await exitAfterDrain(0); }
build();`);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /rejection boom/);
  assert.equal(r.reports.length, 1, r.stderr);
  const report = readFileSync(join(r.crashDir, r.reports[0]), 'utf8');
  assert.match(report, /note: unhandled rejection/);
  assert.match(report, /message: rejection boom/);
});

test('the exit code is still non-zero when the report cannot be written', () => {
  // RUU_CRASH_DIR pointing at a path a file already occupies: mkdirSync fails, the report cannot be
  // written, and the process must still fail. A crash report that cannot be written is a smaller
  // problem than a failure that exits 0.
  const occupied = join(dir, 'occupied');
  writeFileSync(occupied, 'not a directory');
  const r = run(`installCrashHandlers(() => null, 'worker');
void Promise.reject(new Error('nowhere to write'));`, { RUU_CRASH_DIR: occupied });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /nowhere to write/);
  assert.match(r.stderr, /could not be written to a file/);
});

test('the main thread installs the same handlers', () => {
  const r = run(`installCrashHandlers(() => 'examples/y.ruu', 'main');
setTimeout(() => { throw new Error('main thread boom'); }, 0);`);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.reports.length, 1, r.stderr);
  assert.match(readFileSync(join(r.crashDir, r.reports[0]), 'utf8'), /pid: \d+ \(main\)/);
});

test('a build that works still exits 0 and prints what it printed before', () => {
  // the handlers must not touch the success path
  const out = mkdtempSync(join(dir, 'build-'));
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'examples/bank.ruu', `--out=${out}`], { encoding: 'utf8', timeout: 170000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /wrote .*program\.mjs/);
  assert.match(r.stdout, /run it with: node /);
  assert.equal(r.stderr.trim(), '');
});
