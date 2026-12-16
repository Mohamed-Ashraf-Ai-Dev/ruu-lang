// A failing native build deleted its own evidence. The llvm backend writes program.ll into a temporary
// directory and removes that directory on the way out, so when clang rejects the module the message says
// "zig cc exited 1" and the IR that would show which line it rejected is already gone. That is how defect 1
// (Result::Ok(()) emitting `store void`) cost the surrounding lines: the failing build took them with it.
//
// RUU_KEEP_IR names a directory and the failing build copies program.ll there before the temporary directory
// is removed, and the error names the kept file. It is an environment variable rather than a flag so a CI job
// can keep the IR for a whole run without changing any command line. The same retention covers the
// cross-compiling path.
//
// The failure is made deterministic with a fake toolchain that answers `version` with the pinned version,
// succeeds on everything else and rejects program.ll - no real defect is needed to reach the path, and the
// test cannot start passing because some unrelated bug got fixed. The negative control is the same failing
// build without the variable: nothing is kept and the message says nothing about the IR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-keep-ir-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// A toolchain that is the pinned version, compiles the runtime, and rejects the program's IR. The rejection
// is the shape a real clang gives: a line number and the text it did not accept.
const fakeZig = (d) => {
  const p = join(d, 'zig');
  writeFileSync(p, `#!/bin/sh
if [ "$1" = "version" ]; then echo "0.17.1"; exit 0; fi
for a in "$@"; do
  case "$a" in
    *program.ll) echo "program.ll:3:1: error: fake toolchain rejects this module" >&2; exit 1;;
  esac
done
exit 0
`);
  chmodSync(p, 0o755);
  return p;
};

const SOURCE = 'fn main() { print("hello"); }\n';

function build(d, zig, env) {
  const file = join(d, 'main.ruu');
  writeFileSync(file, SOURCE);
  return spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`],
    { encoding: 'utf8', timeout: 300000, env: { ...process.env, RUU_ZIG: zig, ...env } });
}

test('a failed native build keeps the IR in RUU_KEEP_IR and names the file', { timeout: 600000 }, () => {
  const d = tempDir();
  const keep = join(d, 'kept');
  const r = build(d, fakeZig(d), { RUU_KEEP_IR: keep });
  assert.equal(r.status, 1, `the build should fail: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /failed: zig cc exited 1/, 'the failure should be the IR compile');
  assert.ok(r.stderr.includes(`RUU_KEEP_IR kept the IR at ${join(keep, 'program.ll')}`), `the message should name the kept IR: ${r.stderr}`);
  const ir = readFileSync(join(keep, 'program.ll'), 'utf8');
  // The sibling idiom for finding a Ruu function's body (tests/string_passthrough.test.js,
  // tests/vec_drop.test.js): a linkage keyword may sit between `define` and the return type.
  // The assertion is "find main's body", not "assert the linkage keyword is absent" - the latter is
  // what this line used to say by accident, and it broke the moment every function became internal.
  assert.match(ir, /^define [^@]*@ruuf_main\(/m, 'the kept file should be this program\'s IR, not an empty file');
  assert.match(ir, /hello/, 'the kept IR should carry the program\'s own text');
});

// The negative control: the same failing build without the variable keeps nothing and does not mention the
// IR. Without this, a test that passes could be reading a file the backend always wrote.
test('without RUU_KEEP_IR a failed build keeps nothing', { timeout: 600000 }, () => {
  const d = tempDir();
  const env = { ...process.env };
  delete env.RUU_KEEP_IR;
  writeFileSync(join(d, 'main.ruu'), SOURCE);
  // The toolchain has to be the fake one written here. Pointing RUU_ZIG at a path that does not exist
  // made the build fail with "backend 'llvm' is not available here" and this test passed without ever
  // reaching the IR compile - a hollow green of exactly the shape this suite exists to catch.
  const r2 = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`],
    { encoding: 'utf8', timeout: 300000, env: { ...env, RUU_ZIG: fakeZig(d) } });
  assert.equal(r2.status, 1, `the build should fail: ${r2.stdout}${r2.stderr}`);
  // The failure has to be the IR compile, not a missing toolchain: otherwise this test measures nothing.
  assert.match(r2.stderr, /failed: zig cc exited 1/, `the failure should be the IR compile, not a toolchain problem: ${r2.stderr}`);
  assert.doesNotMatch(r2.stderr, /not available here/, `the toolchain went missing and this test measured nothing: ${r2.stderr}`);
  assert.doesNotMatch(r2.stderr, /RUU_KEEP_IR/, 'a build with no RUU_KEEP_IR must not talk about it');
  assert.ok(!existsSync(join(d, 'kept')), 'nothing should have been kept');
});

test('RUU_KEEP_IR=1 picks its own directory and names it', { timeout: 600000 }, () => {
  const d = tempDir();
  const r = build(d, fakeZig(d), { RUU_KEEP_IR: '1' });
  assert.equal(r.status, 1, `the build should fail: ${r.stdout}${r.stderr}`);
  const m = r.stderr.match(/RUU_KEEP_IR kept the IR at (\/\S+\/program\.ll)/);
  assert.ok(m, `the message should name the directory it chose: ${r.stderr}`);
  assert.match(m[1], /ruu-kept-ir-/);
  assert.ok(existsSync(m[1]), 'the named file should exist');
  rmSync(dirname(m[1]), { recursive: true, force: true });
});
