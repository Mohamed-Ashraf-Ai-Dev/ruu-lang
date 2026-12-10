// A closed reader is not always reported as EPIPE. Node raises ECONNRESET when the other end goes
// away mid-write and ERR_STREAM_DESTROYED when the stream was destroyed under it, and all three
// mean the same thing: the reader is gone, so the program writing to it ends the way SIGPIPE ends a
// native one, 141 and silent. The errno a real pipe produces is timing-dependent and cannot be
// forced, so tests/epipe_exit.test.js can only prove the code path the kernel happened to take; the
// one run that was red at e3a1f042 took ECONNRESET and the CLI reported "internal error while
// processing ..." with exit 1. This file pins the predicate itself, which is the part that was too
// narrow, and pins that the two artifacts that cannot import it carry its source instead of a copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeGone } from '../compiler/backend/pipe_gone.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const coded = (code) => { const e = new Error(`write failed: ${code}`); e.code = code; return e; };

test('the reader is gone: EPIPE, ECONNRESET and ERR_STREAM_DESTROYED', () => {
  for (const code of ['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED']) {
    assert.equal(pipeGone(coded(code)), true, `${code} means the reader is gone`);
  }
});

test('the predicate is not "any error is fine"', () => {
  // A real failure must still reach the program, or a full disk would end a run at 141 and look
  // like a closed pipe. EAGAIN and EINTR are the retry cases the harnesses handle separately.
  for (const code of ['ENOSPC', 'EACCES', 'EAGAIN', 'EINTR', 'EBADF']) {
    assert.equal(pipeGone(coded(code)), false, `${code} is not a closed reader`);
  }
  assert.equal(pipeGone(new Error('no code at all')), false, 'a plain error is not a closed reader');
  assert.equal(pipeGone(undefined), false);
  assert.equal(pipeGone(null), false);
});

test('the errno list is spelled in one file, so there is one place to widen it', () => {
  // The defect was four copies, one widened. These are the callers that must ask the predicate
  // instead of writing the list out again.
  for (const f of ['bin/ruu.js', 'compiler/backend/runtime.js', 'compiler/backend/wasm.js', 'compiler/interpreter/interpreter.js']) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const code of ['ECONNRESET', 'ERR_STREAM_DESTROYED']) {
      assert.doesNotMatch(src, new RegExp(`['"]${code}['"]`), `${f} must ask pipeGone, not spell out ${code}`);
    }
  }
});

test('the interpreter treats ECONNRESET as a closed reader, and still ignores a closed stderr', () => {
  // This is the path the red run took: `ruu run prog.ruu` writing to a reader that went away, with
  // Node reporting ECONNRESET. The kernel chooses that errno, so it cannot be driven from a pipe
  // here; the sink is called with it directly instead, in a child so process.exit is observable.
  const script = [
    `import { pipeSink } from ${JSON.stringify(join(root, 'compiler/interpreter/interpreter.js'))};`,
    'const gone = (code) => { const e = new Error("write failed: " + code); e.code = code; return e; };',
    'pipeSink(2, () => { throw gone("ECONNRESET"); })("to stderr");',
    'pipeSink(1, () => { throw gone("ECONNRESET"); })("to stdout");',
    'process.exit(7);',
  ].join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 141, `a closed stdout must end the run at 141, not ${r.status}: ${String(r.stderr).slice(0, 300)}`);
  assert.equal(r.stdout, '', 'a closed stdout must not print anything');
  assert.equal(r.stderr, '', 'the closed stderr is ignored and the run says nothing about it');
});

test('the emitted js runtime carries the definition instead of importing it', () => {
  // The runtime is copied into a build output, where the compiler is not beside it, so js.js writes
  // the predicate's own source over the import line. A build output that imported pipe_gone.js
  // would fail at run time on a machine with no ruu checkout, and one that kept an older copy of
  // the list would be the same defect again in an artifact nobody reads.
  const dir = mkdtempSync(join(tmpdir(), 'ruu-pipegone-'));
  try {
    const src = join(dir, 'main.ruu');
    writeFileSync(src, 'fn main() {\n  print("x");\n}\n');
    const out = join(dir, 'build');
    const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
    assert.equal(b.status, 0, `js build failed: ${String(b.stderr).slice(0, 600)}`);
    const emitted = readFileSync(join(out, 'ruu-runtime.mjs'), 'utf8');
    assert.doesNotMatch(emitted, /from '\.\/pipe_gone\.js'/, 'the artifact must not import a compiler file');
    assert.match(emitted, /const pipeGone = function pipeGone\(error\)/, 'the predicate itself is inlined');
    for (const code of ['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED']) {
      assert.match(emitted, new RegExp(`'${code}'`), `the inlined predicate still carries ${code}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the wasm harnesses carry the definition instead of a copy', () => {
  // The harnesses are emitted text too: four of them, and the one that was widened once is why the
  // others could drift. wasm.js holds no errno list of its own, only pipeGone.toString().
  const src = readFileSync(join(root, 'compiler/backend/wasm.js'), 'utf8');
  assert.equal(src.match(/\$\{pipeGone\.toString\(\)\}/g)?.length, 4, 'all four harnesses inline the predicate');
});
