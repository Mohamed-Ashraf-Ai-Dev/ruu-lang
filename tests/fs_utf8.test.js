import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// read_text must not quietly repair bytes it cannot decode: a language that promises exact
// values cannot hand back a string with replacement characters where the file had something
// else. Invalid UTF-8 is an error value, and read_bytes is the way to get the bytes.
//
// THE TWO RULES ARE SEPARATE AND THEY HAVE AN ORDER. A file that does not decode is not text at
// all, so its answer is fs::not_utf8, whatever else the bytes contain. The NUL rule is about a
// file that DID decode and then holds a NUL, which is a later question about text that exists.
// This file holds both rules, one test each, and every test asks EVERY backend the machine can
// build rather than the two that happen to be cheapest: the previous version of the NUL test
// asserted std::nul_in_string on the interpreter and js - the two sides that had the order wrong -
// and never asked llvm or wasm, which had always answered fs::not_utf8. A two-sided test that
// pins the wrong two sides is how the wrong order survived.
const dir = mkdtempSync(join(tmpdir(), 'ruu-utf8-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const src = `fn main() {
  match fs::read_text("payload.bin") {
    Result::Ok(s) => { print("ok " + to_string(string::byte_len(s))); }
    Result::Err(e) => { print(e.code); }
  }
}`;
writeFileSync(join(dir, 'prog.ruu'), src);

const BACKENDS = ['js', 'llvm', 'wasm'];

function runInterp() {
  return spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'run', join(dir, 'prog.ruu')], { encoding: 'utf8', cwd: dir, timeout: 60000 });
}

function runBuilt(backend) {
  const out = join(dir, `build-${backend}`);
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', join(dir, 'prog.ruu'), `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', cwd: dir, timeout: 180000 });
  assert.equal(b.status, 0, `${backend} compiles: ${b.stderr}`);
  const r = backend === 'llvm'
    ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 60000 })
    : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir, timeout: 60000 });
  assert.equal(r.status, 0, `${backend} runs: ${r.stderr}`);
  return r;
}

// Every backend this machine can build answers `expected`, and the ones it cannot are named in the
// output rather than silently left out of the claim.
function everyBackend(t, expected) {
  const got = { interp: runInterp().stdout.trim() };
  for (const b of BACKENDS) {
    const avail = getBackend(b).available();
    if (!avail.ok) { t.diagnostic(`${b}: not built here (${avail.reason})`); continue; }
    got[b] = runBuilt(b).stdout.trim();
  }
  for (const [name, answer] of Object.entries(got)) {
    assert.equal(answer, expected, `${name} answers ${expected}, not ${answer}`);
  }
  return got;
}

test('invalid UTF-8 is fs::not_utf8 on every backend, not repaired text', (t) => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0xff, 0x10, 0x80, 0x7f]));
  everyBackend(t, 'fs::not_utf8');
});

test('a NUL in text that decodes is std::nul_in_string on every backend', (t) => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0x00, 0x61, 0x62, 0x63]));
  everyBackend(t, 'std::nul_in_string');
});

test('a file that does not decode is fs::not_utf8 even when it also holds a NUL', (t) => {
  // The rule, not the order of two checks: 0x00 is valid UTF-8, 0xff is not, so these bytes are
  // not text and the NUL rule never applies to them.
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0x00, 0xff, 0x10]));
  everyBackend(t, 'fs::not_utf8');
});

test('valid UTF-8 still reads, and every backend agrees', (t) => {
  writeFileSync(join(dir, 'payload.bin'), 'hello');
  everyBackend(t, 'ok 5');
});
