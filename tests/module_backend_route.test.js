// THE ROUTE THE NOTE POINTED AT IS NOW AN IMPLEMENTATION.
//
// A wasm build that imported `gfx` used to read the llvm implementation and die at codegen, and the
// loader's note said so: it named `canvas` as the route for anyone who wanted the web, because there
// was no wasm implementation of this module to point at. The seam split is that route arriving -
// engine/gpu/gfx.ruu is backend-neutral and engine/gpu/gfx_seam.wasm.ruu is the web host, bound to
// compiler/backend/gfx_host.js - so the same build now compiles and the note has nothing to say.
//
// This pins the new state, and it fails in the direction that matters: take the wasm seam away and
// the build stops writing program.wasm (it reports E0403, because gfx_seam then has two
// implementations and this build names none of them), which is what the old note was warning about.
// The note itself is still exercised for a module that really has one implementation, in
// tests/modules.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
const skip = ZIG ? {} : { skip: 'needs RUU_ZIG: a build with no toolchain refuses before it resolves a module' };

function build(backend, dir) {
  const src = join(dir, 'app.ruu');
  writeFileSync(src, 'import gfx;\nfn main() { print("x"); }\n');
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${backend}`,
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--out=${join(dir, backend)}`], { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 120000 });
  return `${r.stdout}${r.stderr}`;
}

test('a wasm build that imports gfx compiles, because gfx has a wasm seam of its own', skip, () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = build('wasm', dir);
  assert.equal(/has only the llvm implementation/.test(out), false,
    `a wasm build that has a seam of its own was told it was falling back to another backend:\n${out.slice(0, 600)}`);
  assert.equal(/the route to drawing and to real type is the canvas module/.test(out), false,
    `a wasm build that now draws through its own seam was sent to the canvas module instead:\n${out.slice(0, 600)}`);
  assert.match(out, /program\.wasm/,
    `the wasm build wrote no program.wasm, so it did not compile the program at all:\n${out.slice(0, 800)}`);
});

test('a build that resolves its own implementation is not told about another module', skip, () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = build('llvm', dir);
  assert.equal(/has only the llvm implementation/.test(out), false,
    `an llvm build was told about a fallback it did not take:\n${out.slice(0, 600)}`);
  assert.equal(/the canvas module/.test(out), false, `an llvm build was told the web route:\n${out.slice(0, 600)}`);
});
