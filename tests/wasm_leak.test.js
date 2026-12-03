// Memory growth across the wasm boundary (examples/canvas/leak.ruu, 100000 crossings per phase).
// Values the host repeats must cost the program memory once, not once per call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('wasm string/bytes crossings do not grow memory when the content repeats', { skip: !zig, timeout: 120000 }, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-leak-'));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/canvas/leak.ruu'), '--backend=wasm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  copyFileSync(join(root, 'examples/canvas/leak_host.mjs'), join(out, 'host.mjs'));
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const rows = Object.fromEntries([...r.stdout.matchAll(/^\s*(\d+) bytes  (.+)$/gm)].map((m) => [m[2], Number(m[1])]));
  const grew = (label) => { assert.ok(label in rows, label); return rows[label]; };
  for (const label of ['string argument to host (same literal)', 'string result, same text every time', 'string result, one of 16 texts', 'bytes result, 64 bytes, same content', 'callback string, same text every time', 'callback string, one of 16 texts']) {
    assert.ok(grew(label) < 4096, `${label}: grew ${rows[label]} bytes`);
  }
});
