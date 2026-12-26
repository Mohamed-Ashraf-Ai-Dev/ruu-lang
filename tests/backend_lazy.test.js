// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The backend seam loads a backend when something asks for it, and not before.
//
// This is asserted by looking at what the process imported, not by timing it: a timing test is
// flaky, and it cannot tell a re-added static import from a slow machine. `ruu --version` and a
// trivial `ruu run` must not resolve llvm.js or wasm.js; `ruu backends` must, which is the negative
// control - it proves the spy observes those modules at all, so the two assertions above can fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HOOK = join(ROOT, 'tests', '_backend_lazy_hook.mjs');

function runWithSpy(args, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-lazy-'));
  const log = join(dir, 'resolved.log');
  writeFileSync(log, '');
  const r = spawnSync(process.execPath, ['--import', HOOK, join(ROOT, 'bin', 'ruu.js'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, RUU_LAZY_LOG: log, ...extraEnv },
    maxBuffer: 32 * 1024 * 1024,
  });
  const urls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { r, urls };
}

// Match the backend module by its full path: std/wasm.js is the standard library's wasm module and
// has nothing to do with the wasm backend, so a suffix match confuses the two.
const loaded = (urls, name) => urls.some((u) => u.endsWith('/compiler/backend/' + name));

test('ruu --version does not load the llvm or wasm backend', () => {
  const { r, urls } = runWithSpy(['--version']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(loaded(urls, 'interpreted.js') || urls.length > 0, 'the spy recorded nothing at all');
  assert.equal(loaded(urls, 'llvm.js'), false, 'llvm.js was loaded by --version');
  assert.equal(loaded(urls, 'wasm.js'), false, 'wasm.js was loaded by --version');
});

test('a trivial ruu run does not load the llvm or wasm backend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-lazy-prog-'));
  const prog = join(dir, 'trivial.ruu');
  writeFileSync(prog, 'fn main() {\n  print("RESULT 0");\n}\n');
  const { r, urls } = runWithSpy(['run', prog]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /RESULT 0/);
  assert.equal(loaded(urls, 'llvm.js'), false, 'llvm.js was loaded by a run');
  assert.equal(loaded(urls, 'wasm.js'), false, 'wasm.js was loaded by a run');
});

test('negative control: ruu backends loads every backend, so the spy can see them', () => {
  const { r, urls } = runWithSpy(['backends']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(loaded(urls, 'llvm.js'), true, 'the spy did not observe llvm.js even for `backends`');
  assert.equal(loaded(urls, 'wasm.js'), true, 'the spy did not observe wasm.js even for `backends`');
});
