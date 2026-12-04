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


// A label must sit inside its own widget, and a centred label must be centred. The bug this pins:
// a hug button took its width from the shaped advance but not from its own horizontal padding, so
// "Cancel" drew as "Cance" with the label starting at the padding edge and ending past the fill.
// widgettest.ruu lays out the gpu2 widget card, the kit demo's stretched button row and the
// longest demo label, draws every text run on its own canvas, and asserts each run's ink lies
// fully inside the rect of the widget that owns it.
test('every widget label paints inside its own widget rect', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const out = join(dir, 'widgetbuild');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', join(root, 'examples', 'kit-demo', 'widgettest.ruu'), '--backend=llvm', `--link=${shim}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: process.env, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^WIDGET-INK-OK checked=\d+$/m, r.stdout);
  // Three surface scales, each with its own token set: the same widget types and the same labels,
  // so a widget measured in fixed px on one scale and scaled on another fails here.
  // 28 labels per scale: the app card, the stretched button row, the long-label card, the
  // per-widget-type tree (app bar, card body, muted, RTL leaf, fixed button, fit buttons) and the
  // list/tab/chip/input/table-cell tree.
  for (const n of [28, 56, 84]) assert.match(r.stdout, new RegExp('^scale \\d+ checked=' + n + '$', 'm'), r.stdout);
});
