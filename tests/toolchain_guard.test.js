// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// tools/toolchain-guard.mjs protects a suite from reporting a missing compiler by accident. Its list
// is only worth having if it is checked in both directions, so both are pinned here: a suite that
// builds for llvm or wasm without the helper and is not listed, and a listed suite that has since
// started using the helper. A list that only ever grows is a lie the table keeps telling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const GUARD = 'tools/toolchain-guard.mjs';
const LIST = 'tests/toolchain-guard-allow.txt';
const dir = mkdtempSync(join(tmpdir(), 'ruu-toolchain-guard-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const run = (allowPath) => spawnSync(process.execPath, [GUARD], {
  encoding: 'utf8',
  env: { ...process.env, RUU_TOOLCHAIN_ALLOW: allowPath },
});
const lines = () => readFileSync(LIST, 'utf8').split('\n');
const write = (name, rows) => {
  const p = join(dir, name);
  writeFileSync(p, rows.join('\n'));
  return p;
};

test('the tree and the list agree', () => {
  const r = run(LIST);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test('a suite that builds natively without the helper and is not listed fails', () => {
  const rows = lines();
  // Drop the first real entry: that suite is still building natively, so it is now unlisted.
  const victim = rows.findIndex((l) => l.trim() && !l.startsWith('#'));
  assert.ok(victim > 0, 'the list has no entries to drop');
  const dropped = rows[victim].trim();
  const r = run(write('dropped.txt', rows.filter((_, i) => i !== victim)));
  assert.equal(r.status, 1, 'the guard passed a suite that builds natively without the helper');
  assert.match(r.stderr, /build for llvm or wasm without tests\/helpers\/toolchain\.js and are not on the list/);
  assert.ok(r.stderr.includes(dropped), `the failure does not name ${dropped}: ${r.stderr}`);
});

test('a listed suite that no longer needs the entry fails until its line is removed', () => {
  const rows = lines();
  // A suite that does not build natively is exactly what a stale line looks like.
  const stale = 'tests/trap_position_never_zero.test.js';
  const r = run(write('stale.txt', [...rows, stale]));
  assert.equal(r.status, 1, 'the guard accepted a line that no longer describes a suite that needs it');
  assert.match(r.stderr, /no longer describe a suite that needs it/);
  assert.ok(r.stderr.includes(stale), `the failure does not name ${stale}: ${r.stderr}`);
});
