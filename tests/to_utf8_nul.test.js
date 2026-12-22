// One fixture, four backends, the same two lines from each.
//
// binary::to_utf8 is a fallible function, and a NUL is a valid codepoint a `string` cannot carry, so
// it is one more way the input is not acceptable: the answer is a named Err, not a trap and not a
// silent Ok holding a string whose length lies at the next C boundary. Before this test the
// interpreter and js returned Ok for a NUL and llvm and wasm trapped, so a program tested on the
// interpreter died on the phone. A failure here means one backend has drifted from the other three.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const src = join(root, 'tests', 'to_utf8_nul.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-utf8nul-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// Three lines, and the third is the one that pins the order: a buffer that is not UTF-8 at all
// answers binary::bad_utf8 even though it also holds a NUL.
const WANT = 'err binary::nul_in_string\nok ab\nerr binary::bad_utf8\n';

test('a NUL in to_utf8 is the same named error on all four backends, and validity decides first', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: the llvm and wasm builds cannot run, and this test exists to compare all four');
  const d = tempDir();

  const interp = spawnSync(process.execPath, [cli, 'run', src], { encoding: 'utf8', cwd: d });
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, WANT, 'interpreter');

  for (const backend of ['js', 'wasm', 'llvm']) {
    const out = join(d, backend);
    const built = spawnSync(process.execPath, [cli, 'build', src, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', cwd: root });
    assert.equal(built.status, 0, `${backend}: ${built.stdout}${built.stderr}`);
    const prog = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
    const r = backend === 'llvm'
      ? spawnSync(prog, [], { encoding: 'utf8', cwd: d, env: { ...process.env, MALLOC_CHECK_: '3' } })
      : spawnSync(process.execPath, [prog], { encoding: 'utf8', cwd: d });
    assert.equal(r.status, 0, `${backend}: exited ${r.status}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, WANT, backend);
  }
});
