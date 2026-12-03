// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The js backend's native-call routing lists each module prefix once (a second, identical,
// unreachable copy of the string/collections/math/binary/json/io/os/fs/net/time/testing
// blocks was removed), and the routing still reaches every runtime entry point.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = readFileSync(new URL('../compiler/backend/js.js', import.meta.url), 'utf8');

test('each native module prefix is routed exactly once', () => {
  for (const m of ['string', 'collections', 'math', 'binary', 'json', 'io', 'os', 'fs', 'net', 'time', 'testing']) {
    const n = src.split(`t.native.startsWith('${m}::')`).length - 1;
    assert.equal(n, 1, `${m}:: is routed ${n} times`);
  }
});

test('js output and interpreter output agree for string and math calls', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-js-route-'));
  try {
    const file = join(dir, 'm.ruu');
    writeFileSync(file, 'fn main() {\n  print("[" + string::pad_left(string::trim("  ab "), 5, "*") + "]");\n  print(to_string(math::abs_int(-3)));\n}\n');
    const a = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
    const out = join(dir, 'o');
    const b = spawnSync(process.execPath, [cli, 'build', file, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr + a.stderr);
    const c = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(c.status, 0, c.stderr);
    assert.equal(c.stdout, a.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
