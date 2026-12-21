// A wasm build that imports `gfx` reads the llvm implementation and dies at codegen. The note that
// says so is true and, on its own, useless: it names the module the build cannot use and suggests
// passing --backend=llvm, which is not a route to anything for someone who wants the web. The route
// is `canvas`, a different module rather than a different suffix of this one, so the note names it.
// Only the fallback carries the sentence - a build that resolves its own implementation is not told
// about another module's, which the second case checks.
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

test('a wasm build that imports gfx is told where the web route is', skip, () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = build('wasm', dir);
  assert.match(out, /module 'gfx' has only the llvm implementation/,
    `the fallback note no longer fires, so this test is checking nothing:\n${out.slice(0, 600)}`);
  assert.match(out, /the route to drawing and to real type is the canvas module/,
    `the note names the module the build cannot use and not the one that works on the web:\n${out.slice(0, 600)}`);
  assert.match(out, /fill_text/, 'the note does not name the call that draws the text');
  // Order matters: a wasm build must be offered the web route BEFORE the flag that abandons it.
  const routeAt = out.indexOf('the route to drawing and to real type');
  const flagAt = out.indexOf('pass --backend=llvm');
  assert.ok(routeAt >= 0 && flagAt >= 0 && routeAt < flagAt,
    `the note offers --backend=llvm before the web route, which reads as advice to abandon the web:\n${out.slice(0, 600)}`);
});

test('a build that resolves its own implementation is not told about another module', skip, () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = build('llvm', dir);
  assert.equal(/has only the llvm implementation/.test(out), false,
    `an llvm build was told about a fallback it did not take:\n${out.slice(0, 600)}`);
  assert.equal(/the canvas module/.test(out), false, `an llvm build was told the web route:\n${out.slice(0, 600)}`);
});
