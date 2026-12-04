import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// A missing glyph must never draw nothing. The bug this pins: the shaper applied Amiri-keyed
// ligature gids to the 96-glyph IBM Plex subset, so "finds" lost its "fi" and rendered "nds".
// texttest.ruu renders every printable ASCII char, the standard Latin ligature sequences,
// accented Latin (outside the subset) and Arabic, and asserts per-character ink coverage from
// the painted pixels. This test builds and runs it on the host.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = process.env.RUU_SHIMENV;
const app = join(root, 'examples', 'kit-demo', 'texttest.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-ink-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('every printable ASCII char, Latin ligature sequence, accented char and Arabic glyph paints ink', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shim}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: process.env, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'INK-OK', r.stdout);
});
