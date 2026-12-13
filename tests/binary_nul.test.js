// binary::to_utf8 of bytes holding a NUL: one contract on every backend the suite can reach here.
//
// A Ruu string is NUL-terminated on the compiled backends, so those bytes cannot become a string.
// The interpreter returned an Ok carrying a NUL, and the llvm runtime trapped, which on Android
// aborts the whole program where the host hands back an Err the caller can handle. Found on a device
// decoding a font name table (UTF-16BE: every other byte is a NUL). The rule is Err everywhere, with
// the same code, and the UTF-8 check comes first so the same bytes give the same code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-nul-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'binary_nul.ruu');
const EXPECTED = 'binary::nul_in_string\nbinary::bad_utf8\nab\n';

const run = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });

test('the interpreter returns Err for a NUL instead of an Ok carrying one', () => {
  const r = run(['bin/ruu.js', 'run', program]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the js backend returns the same Err', () => {
  const out = join(dir, 'js');
  const b = run(['bin/ruu.js', 'build', program, `--out=${out}`]);
  assert.equal(b.status, 0, `the js backend compiles it: ${b.stderr}`);
  const r = run([join(out, 'program.mjs')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the llvm backend returns the same Err rather than trapping', () => {
  // The native row is the one Android runs. It needs a toolchain: with no zig there is nothing to
  // build and the row is skipped by name rather than passing unmeasured.
  const probe = spawnSync('sh', ['-c', 'command -v zig || ls -d /tmp/zig-*/zig 2>/dev/null | head -1'], { encoding: 'utf8' });
  const zig = (probe.stdout || '').trim();
  const out = join(dir, 'llvm');
  const b = run(['bin/ruu.js', 'build', program, '--backend=llvm', `--out=${out}`], {
    env: { ...process.env, PATH: `${zig ? zig.replace(/\/zig$/, '') : ''}:${process.env.PATH}` },
  });
  assert.equal(b.status, 0, `the llvm backend compiles it: ${b.stderr}`);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  assert.equal(r.status, 0, `a NUL is an Err the caller handles, not a trap: ${r.stderr}`);
  assert.equal(r.stdout, EXPECTED);
});
