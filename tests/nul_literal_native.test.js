import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const SRC = 'fn main() { let r = fs::write_text("o\\u{0}.txt", "x"); match r { Ok(_) => print("wrote"), Err(x) => print(x.message) } }\n';

// A string literal holding a NUL is refused WHERE IT IS WRITTEN, on every backend, and the refusal
// is E0400: the source says something a `string` cannot hold, so it is not a backend's opinion.
// This used to be a split - the interpreter and js ran it and returned Err for the path, llvm and
// wasm refused the literal at build time with E-BACKEND - and the split is what S2.7 now forbids.
//
// WHAT THIS TEST PROTECTS, unchanged by the rewrite: a NUL must never silently truncate a path. It
// used to protect that by asserting the two native backends refused to compile; it now asserts that
// NO backend gets as far as running the program, so the file named "o" can never be created.
for (const backend of ['run', 'js', 'llvm', 'wasm']) {
  test(`${backend}: a string literal holding a NUL is refused with E0400, and no file is written`, (t) => {
    if ((backend === 'llvm' || backend === 'wasm') && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set');
    const dir = mkdtempSync(join(tmpdir(), 'ruu-nul-'));
    writeFileSync(join(dir, 'a.ruu'), SRC);
    const args = backend === 'run' ? ['run', 'a.ruu'] : ['build', 'a.ruu', `--backend=${backend}`, '--out=out'];
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /error\[E0400\].*NUL character/);
    assert.match(r.stderr, /bytes for arbitrary bytes/);
    assert.equal(existsSync(join(dir, 'o')), false, 'a NUL in a path must not create the truncated name');
    assert.equal(existsSync(join(dir, 'out', 'program.ll')), false);
    rmSync(dir, { recursive: true, force: true });
  });
}
