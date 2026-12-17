import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// A Ruu string cannot hold a NUL byte on the native backend, and `cstr` depends on it: the pointer
// a string holds is handed to C with no copy and no scan, so a string that could hold a NUL would
// reach C as a truncated string - a wrong answer that reads as a right one. That invariant is not a
// property of the language (the interpreter and js both hold NUL bytes in strings, deliberately:
// fs::read_text of a file with a NUL byte returns the text there), so it has to be kept by the
// native backend refusing at every door a NUL could come through. This is the test that walks those
// doors, so that a new input surface fails here instead of quietly widening the hole.
//
// One site is "cannot produce" rather than "refuses", and it is not a hole: os::args and os::env
// read argv and environ through strlen, so a NUL would truncate - and that is unreachable, because
// argv and environ are arrays of NUL-terminated C strings and the kernel cannot hand a process an
// embedded NUL. A reader who sees the strlen and no refusal beside it should find this sentence
// rather than reopen the question.

const zigPath = llvmInternals.findZig();
const opts = { skip: !zigPath && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-nul-entry-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, ...o });
const ruu = (...args) => run(process.execPath, ['bin/ruu.js', ...args]);

// Build one program for llvm and run it, returning the build and the run.
function program(name, src, { stdin } = {}) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const out = join(dir, name);
  const b = ruu('build', f, '--backend=llvm', `--out=${out}`);
  if (b.status !== 0) return { b, r: null };
  const r = run(join(out, 'program'), [], { cwd: dir, input: stdin });
  return { b, r };
}

test('nul: a string literal with a NUL byte is refused at build', opts, () => {
  const { b } = program('lit', 'fn main() { let p = "a\\u{0}b"; print(p); }\n');
  assert.equal(b.status, 1, b.stdout + b.stderr);
  assert.match(b.stderr, /E-BACKEND.*NUL byte/);
});

test('nul: fs::read_text traps on a file holding a NUL byte', opts, () => {
  writeFileSync(join(dir, 'nul.txt'), Buffer.from([0x61, 0x00, 0x62]));
  const { b, r } = program('read', 'fn main() { match fs::read_text("nul.txt") { Ok(s) => print("kept {len(s)}"), Err(x) => print(x.message) } }\n');
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /fs::read_text: the file contains a NUL byte, which a string cannot hold in the llvm backend/);
});

test('nul: io::read_all traps on stdin holding a NUL byte', opts, () => {
  const { b, r } = program('io', 'fn main() { match io::read_all() { Ok(s) => print("kept {len(s)}"), Err(x) => print(x.message) } }\n', { stdin: Buffer.from([0x61, 0x00, 0x62]) });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /io::read_all: the input holds a NUL byte, which this backend cannot represent/);
});

test('nul: json::parse of a \\u0000 escape is an Err, not a string with a NUL in it', opts, () => {
  const { b, r } = program('json', 'fn main() { match json::parse("\\"a\\\\u0000b\\"") { Ok(v) => print("kept"), Err(x) => print(x.message) } }\n');
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /a NUL character in a string is not in the llvm and wasm backends/);
});

test('nul: binary::to_utf8 of bytes holding a NUL traps', opts, () => {
  const { b, r } = program('tutf', 'fn main() { let b = binary::zero(3); match binary::to_utf8(b) { Ok(s) => print("kept"), Err(x) => print(x.message) } }\n');
  assert.equal(b.status, 0, b.stderr);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /binary::to_utf8: a NUL character in a string is not supported on this backend/);
});
