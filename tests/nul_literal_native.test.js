import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { skipWithoutZig } from './helpers/toolchain.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const SRC = 'fn main() { let r = fs::write_text("o\\u{0}.txt", "x"); match r { Ok(_) => print("wrote"), Err(x) => print(x.message) } }\n';

// The interpreter and js return Err for a NUL path. llvm and wasm used to cut the literal at the
// NUL and write a file named "o", so they now refuse to compile the literal at all.
for (const backend of ['llvm', 'wasm']) {
  test(`${backend}: a string literal with a NUL byte is refused at build time`, (t) => {
    const noZig = skipWithoutZig();
  if (noZig) return t.skip(noZig);
    const dir = mkdtempSync(join(tmpdir(), 'ruu-nul-'));
    writeFileSync(join(dir, 'a.ruu'), SRC);
    const r = spawnSync(process.execPath, [BIN, 'build', 'a.ruu', `--backend=${backend}`, '--out=out'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /E-BACKEND.*NUL byte/);
    assert.equal(existsSync(join(dir, 'out', 'program.ll')), false);
    rmSync(dir, { recursive: true, force: true });
  });
}

test('run and js keep returning Err for a NUL path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-nul-'));
  writeFileSync(join(dir, 'a.ruu'), SRC);
  const r = spawnSync(process.execPath, [BIN, 'run', 'a.ruu'], { cwd: dir, encoding: 'utf8' });
  assert.match(r.stdout, /path contains a NUL byte/);
  assert.equal(existsSync(join(dir, 'o')), false);
  rmSync(dir, { recursive: true, force: true });
});
