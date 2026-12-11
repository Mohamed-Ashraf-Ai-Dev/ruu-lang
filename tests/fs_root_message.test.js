// The same refused path read the same way on every backend. The interpreter and the js backend say
// "path escapes the filesystem root: <path>"; the native backend appended "(this binary's root, baked in
// at build time; rebuild with --fs-root=<dir> or --fs-open)". The parenthetical was false where it was
// printed most often - the interpreter has no binary and no build - and it made one error message two.
// The native text now matches, and this pins all four backends on one string so the next edit to any of
// them has to change this test.
//
// The refusal needs a filesystem root, so each backend runs with --fs-root pointing at a temporary
// directory and the program asks for a path one level above it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fsroot-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SRC = `fn main() {
  match fs::read_text("../escape.txt") {
    Result::Ok(t) => { print("read " + t); }
    Result::Err(e) => { print(core::error_message(e)); }
  }
}
`;
const WANT = 'path escapes the filesystem root: ../escape.txt\n';

// The other message a filesystem root can put on screen: a path that does not exist. The
// path in it is the one the program wrote, so without the root the reader cannot tell a
// missing file from a wrong working directory. Same rule as above - one string on all four
// backends, and no silent skip when a backend cannot be built.
const MISSING_SRC = `fn main() {
  match fs::read_text("missing.txt") {
    Result::Ok(t) => { print("read " + t); }
    Result::Err(e) => { print(core::error_message(e)); }
  }
}
`;

test('every backend names the root in a not-found message', { timeout: 900000 }, () => {
  const d = tempDir();
  const rootDir = join(d, 'root');
  mkdirSync(rootDir, { recursive: true });
  const file = join(d, 'missing.ruu');
  writeFileSync(file, MISSING_SRC);
  const want = `no such file or directory: missing.txt (fs:: is rooted at ${rootDir})\n`;
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const out = join(d, 'missing-out-' + backend);
    let r;
    if (backend === 'interp') {
      r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file, `--fs-root=${rootDir}`], { encoding: 'utf8', timeout: 300000 });
    } else {
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${backend}`, `--fs-root=${rootDir}`, `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
      r = backend === 'llvm'
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000 })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, want, `${backend}: the message differs from the interpreter's`);
  }
});

test('every backend prints the same message for a path outside the filesystem root', { timeout: 900000 }, () => {
  const d = tempDir();
  const rootDir = join(d, 'root');
  writeFileSync(join(d, 'escape.txt'), 'secret');
  const file = join(d, 'main.ruu');
  writeFileSync(file, SRC);
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const out = join(d, 'out-' + backend);
    let r;
    if (backend === 'interp') {
      r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file, `--fs-root=${rootDir}`], { encoding: 'utf8', timeout: 300000 });
    } else {
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${backend}`, `--fs-root=${rootDir}`, `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
      r = backend === 'llvm'
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000 })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, WANT, `${backend}: the message differs from the interpreter's`);
    assert.doesNotMatch(r.stdout, /baked in at build time/, `${backend}: the withdrawn parenthetical is back`);
  }
});
