import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// read_text must not quietly repair bytes it cannot decode: a language that promises exact
// values cannot hand back a string with replacement characters where the file had something
// else. Invalid UTF-8 is an error value, and read_bytes is the way to get the bytes.
const dir = mkdtempSync(join(tmpdir(), 'ruu-utf8-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const src = `fn main() {
  match fs::read_text("payload.bin") {
    Result::Ok(s) => { print("ok " + to_string(string::byte_len(s))); }
    Result::Err(e) => { print(e.code); }
  }
}`;
writeFileSync(join(dir, 'prog.ruu'), src);
// No NUL in this fixture: a NUL has its own refusal (std::nul_in_string, tested below), and this
// test is about bytes that are not UTF-8 at all. Mixing the two would let one refusal stand in for
// the other and neither assertion would mean what its name says.
writeFileSync(join(dir, 'payload.bin'), Buffer.from([0xff, 0x10, 0x80, 0x7f]));

function both() {
  const interp = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'run', join(dir, 'prog.ruu')], { encoding: 'utf8', cwd: dir });
  const out = join(dir, 'build');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', join(dir, 'prog.ruu'), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `compiles: ${b.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
  return { interp, js };
}

// THE NATIVE BACKENDS ARE THE ONES THAT GOT THIS WRONG, and this file did not measure them: llvm and
// wasm validated UTF-8 before checking for a NUL, so a file holding 00 ff 10 80 7f answered
// fs::not_utf8 where the reference answered std::nul_in_string. The conformance lane caught it on
// 26 Dec (conformance/programs/67_fs_bytes.ruu) while this file was green, because its helper built
// the js backend and the test names said "both backends". A missing toolchain fails loudly here rather
// than passing: a green suite with the native path unmeasured is the failure this exists to prevent.
const zigOk = (() => {
  const zig = process.env.RUU_ZIG || 'zig';
  try { return spawnSync(zig, ['version'], { stdio: 'ignore' }).status === 0; } catch { return false; }
})();
function built(backend) {
  assert.ok(zigOk, `zig is missing, so the ${backend} backend cannot be measured - and ${backend} is a backend that got this wrong`);
  const out = join(dir, `out-${backend}`);
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', join(dir, 'prog.ruu'), `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `compiles for ${backend}: ${b.stderr}`);
  return spawnSync(backend === 'wasm' ? process.execPath : join(out, 'program'), backend === 'wasm' ? [join(out, 'program.mjs')] : [], { encoding: 'utf8', cwd: dir });
}
// Every backend the compiler has, named one at a time so a name cannot claim more coverage than it has.
function everyBackend() {
  const { interp, js } = both();
  return { interp: interp.stdout.trim(), js: js.stdout.trim(), llvm: built('llvm').stdout.trim(), wasm: built('wasm').stdout.trim() };
}

test('invalid UTF-8 with no NUL is fs::not_utf8 on the interpreter, the js backend, llvm and wasm', () => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0xff, 0x10, 0x80, 0x7f]));
  assert.deepEqual(everyBackend(), { interp: 'fs::not_utf8', js: 'fs::not_utf8', llvm: 'fs::not_utf8', wasm: 'fs::not_utf8' });
});

test('a NUL beside an invalid byte is std::nul_in_string on the interpreter, the js backend, llvm and wasm', () => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0x00, 0xff, 0x10]));
  assert.deepEqual(everyBackend(), { interp: 'std::nul_in_string', js: 'std::nul_in_string', llvm: 'std::nul_in_string', wasm: 'std::nul_in_string' });
});

// THE FIXTURE THE FIX NEEDED: a NUL in text that is otherwise perfectly valid UTF-8. Without it a fix
// that checks for a NUL first and then stops checking UTF-8 would pass every other case in this file
// and quietly lose fs::not_utf8.
test('a NUL in otherwise valid UTF-8 is std::nul_in_string on the interpreter, the js backend, llvm and wasm', () => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0x68, 0x00, 0x69]));
  assert.deepEqual(everyBackend(), { interp: 'std::nul_in_string', js: 'std::nul_in_string', llvm: 'std::nul_in_string', wasm: 'std::nul_in_string' });
});

test('valid UTF-8 reads as text on the interpreter, the js backend, llvm and wasm', () => {
  writeFileSync(join(dir, 'payload.bin'), 'hello');
  assert.deepEqual(everyBackend(), { interp: 'ok 5', js: 'ok 5', llvm: 'ok 5', wasm: 'ok 5' });
});
