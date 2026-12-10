// `ruu build` writes its notes on the worker thread and the parent forwards them to its own stdout
// with writeSync. That path called the curried handler wrong - `pipeError(error)` built a handler
// whose fd was the error object, returned it and threw it away - so the catch consumed the
// exception and the bytes went with it. Both failures that produces are silent, so neither can be
// proved by looking for a message: each case below observes the bytes that should have reached
// stdout and the status the pipeline was told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, openSync, closeSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUU = join(root, 'bin/ruu.js');
const PROG = join(root, 'examples/fib.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-forward-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
// The js backend needs no zig, and the notes it prints are the bytes this file is about.
const build = (out) => [RUU, 'build', PROG, '--backend=js', `--out=${join(dir, out)}`];

test('the notes reach stdout when nothing is wrong', { timeout: 120000 }, () => {
  // The control: without it, a fixture that never produces a note would pass both cases below by
  // having nothing to lose.
  const r = spawnSync(process.execPath, build('ok'), { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /wrote .*program\.mjs/, 'the build notes are the bytes on this path');
});

test('a write failure on the forward path is not swallowed', { skip: existsSync('/dev/full') ? false : 'no /dev/full here', timeout: 120000 }, () => {
  // /dev/full accepts a write and then fails it with ENOSPC, so the notes never arrive and the
  // kernel keeps none of them. Exit 0 here is the CLI reporting success while its own output was
  // refused, which is exactly what the swallowed exception used to do.
  const fd = openSync('/dev/full', 'w');
  let r;
  try {
    r = spawnSync(process.execPath, build('full'), { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: 120000 });
  } finally {
    closeSync(fd);
  }
  assert.notEqual(r.status, 0, 'a refused write must not be reported as success');
  assert.match(r.stderr, /ENOSPC|no space/i, 'the failure names itself on stderr');
});

test('a closed reader on the forward path exits 141 and says nothing', { timeout: 120000 }, async () => {
  const child = spawn(process.execPath, build('closed'), { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  // The reader leaves before the build has printed anything: the notes are written a couple of
  // hundred milliseconds later, so the first one meets a pipe with no reader.
  child.stdout.destroy();
  const timer = setTimeout(() => { child.kill('SIGKILL'); }, 60000);
  const { code, signal } = await new Promise((resolve) => child.on('exit', (c, s) => resolve({ code: c, signal: s })));
  clearTimeout(timer);
  assert.equal(signal, null, `killed by ${signal}`);
  assert.equal(code, 141, `a closed reader is 141 (128+SIGPIPE), not ${code}; stderr: ${err.slice(0, 300)}`);
  assert.equal(err, '', 'a closed stdout must not print anything');
});
