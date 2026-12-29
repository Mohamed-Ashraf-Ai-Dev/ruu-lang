// A C mistake in the embedded runtime is a BUILD ERROR, not a compiler crash.
//
// The embedded runtime C is a surface a reader can edit - it is the translation unit the phone
// compiles - so a mistake in it is their mistake and the C compiler already said exactly what is
// wrong. It used to reach the internal-error handler, which printed "this is a bug in ruu, not in
// your program" and sent them to report a bug against the language they were extending.
//
// The two frames are asserted apart on purpose: a build error and a crash can both exit non-zero,
// so the exit code proves nothing. What must not regress is the FRAMING - and the crash framing has
// to stay for a failure in ruu's own generated code, which is why the second test exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RuntimeBuildError } from '../compiler/backend/errors.js';
import { describeInternalError } from '../compiler/tools/internal-error.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-rt-c-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A zig that answers `version` and refuses every `cc` with the error a declaration placed after its
// use produces. The freestanding audit is the first thing a build compiles, so this reaches it
// without a toolchain: the point of the test is the framing, not the C.
function fakeZig() {
  const p = join(dir, 'zig');
  writeFileSync(p, [
    '#!/bin/sh',
    'if [ "$1" = "version" ]; then echo "0.17.1"; exit 0; fi',
    'echo "ruu_rt.freestanding.c:42:5: error: call to undeclared function \'ruu_net_forward\'; ISO C99 and later do not support implicit function declarations" >&2',
    'echo "1 error generated." >&2',
    'exit 1',
    '',
  ].join('\n'));
  chmodSync(p, 0o755);
  return p;
}

test('a C mistake in the embedded runtime reports as a build error, not a crash', () => {
  const crashDir = join(dir, 'crashes');
  mkdirSync(crashDir, { recursive: true });
  writeFileSync(join(dir, 'prog.ruu'), 'fn main() {\n  print("hi");\n}\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', join(dir, 'prog.ruu'), '--backend=llvm', `--out=${join(dir, 'out')}`], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, RUU_ZIG: fakeZig(), RUU_CRASH_DIR: crashDir },
  });
  assert.notEqual(r.status, 0, 'a C mistake must fail the build');
  assert.match(r.stderr, /error\[E-RUNTIME-C\]/, 'the failure is framed as a build error');
  assert.match(r.stderr, /call to undeclared function 'ruu_net_forward'/, "the C compiler's own first error is printed");
  assert.doesNotMatch(r.stderr, /this is a bug in ruu|internal error/, 'and it is NOT framed as a compiler crash');
  assert.deepEqual(readdirSync(crashDir), [], 'no crash report is written, because nothing crashed');
});

test('a failure in ruu\u2019s own code keeps the crash framing', () => {
  const crashDir = join(dir, 'crashes2');
  mkdirSync(crashDir, { recursive: true });
  const before = process.env.RUU_CRASH_DIR;
  process.env.RUU_CRASH_DIR = crashDir;
  try {
    const lines = describeInternalError(new TypeError('the generated helper was handed a null type'), 'prog.ruu');
    assert.match(lines[0], /internal error/);
    assert.match(lines[1], /this is a bug in ruu, not in your program/);
    assert.equal(readdirSync(crashDir).length, 1, 'a real internal failure still leaves its report');
  } finally {
    if (before === undefined) delete process.env.RUU_CRASH_DIR; else process.env.RUU_CRASH_DIR = before;
  }
});

test('the class carries the first error and nothing that would read as a position', () => {
  const e = new RuntimeBuildError('the runtime C', 'ruu_rt.freestanding.c:42:5: error: call to undeclared function');
  assert.ok(e instanceof Error);
  assert.equal(e.name, 'RuntimeBuildError');
  assert.match(e.message, /does not compile: .*undeclared function/);
  assert.equal(e.line, null, 'a C failure has no ruu line to point at, and inventing one would send the reader elsewhere');
  assert.equal(e.col, null);
});
