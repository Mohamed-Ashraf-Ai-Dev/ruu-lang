// json::parse of a \u0000 escape: one answer on every backend the suite can reach here.
//
// A Ruu string is NUL-terminated on the compiled backends, so a \u0000 escape cannot become one.
// The llvm parser said so and the interpreter and js accepted it and produced a string carrying a
// NUL - a value two of the four runtimes cannot represent. The rule is Err everywhere, one code, one
// sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-jsonnul-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'json_nul_escape.ruu');
const EXPECTED = 'json::bad_value true\nparsed\n';

const run = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });

test('the interpreter refuses a \u0000 escape instead of producing a string that holds a NUL', () => {
  const r = run(['bin/ruu.js', 'run', program]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the js backend answers the same', () => {
  const out = join(dir, 'js');
  const b = run(['bin/ruu.js', 'build', program, `--out=${out}`]);
  assert.equal(b.status, 0, `the js backend compiles it: ${b.stderr}`);
  const r = run([join(out, 'program.mjs')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the llvm backend answers the same rather than its own sentence', () => {
  // The native row is the one Android runs. With no toolchain there is nothing to build, and the row
  // is skipped by name rather than passing unmeasured.
  const probe = spawnSync('sh', ['-c', 'command -v zig || ls -d /tmp/zig-*/zig 2>/dev/null | head -1'], { encoding: 'utf8' });
  const zig = (probe.stdout || '').trim();
  const out = join(dir, 'llvm');
  const b = run(['bin/ruu.js', 'build', program, '--backend=llvm', `--out=${out}`], {
    env: { ...process.env, PATH: `${zig ? zig.replace(/\/zig$/, '') : ''}:${process.env.PATH}` },
  });
  assert.equal(b.status, 0, `the llvm backend compiles it: ${b.stderr}`);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});
