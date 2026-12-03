// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `export fn` is for the wasm backend. The js backend used to build it without a word and
// never call it; it must now refuse with a located error, on every target.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const RUU = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-export-js-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const src = join(dir, 'e.ruu');
writeFileSync(src, 'export fn frame(ms: int32) { print("frame"); }\nfn main() { print("hi"); }\n');
const build = (...flags) => spawnSync(process.execPath, [RUU, 'build', ...flags, `--out=${join(dir, 'out' + flags.join(''))}`, src], { encoding: 'utf8' });

test('js backend refuses export fn with --target=html', () => {
  const r = build('--backend=js', '--target=html');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /e\.ruu:1:1: error\[E-BACKEND\].*export fn 'frame' is for the wasm backend/);
  assert.equal(existsSync(join(dir, 'out--backend=js--target=html', 'program.html')), false);
});

test('js backend refuses export fn on the default target too', () => {
  const r = build('--backend=js');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /export fn 'frame' is for the wasm backend/);
});

test('ruu run still ignores export and runs main', () => {
  const r = spawnSync(process.execPath, [RUU, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'hi\n');
});

test('the wasm backend still builds the page', (t) => {
  if (!process.env.RUU_ZIG) return t.skip('RUU_ZIG not set');
  const r = build('--backend=wasm', '--target=html');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'out--backend=wasm--target=html', 'program.html')));
});
