// Every bundled stdlib module compiles, in one program, on every run.
//
// The defect this exists for: `import sqlite;` stopped type-checking inside the module itself
// (`sqlite.ruu` moved a Row out of a Vec), so every program that imported it failed to build, on
// every target, and nothing said so because no example imports sqlite and the one test that does
// had been red long enough to be read as background noise. This test imports every module in
// compiler/stdruu at once, so a module that stops compiling turns the suite red in one line no
// matter who uses it.
//
// The list is read from the directory, not written down, so a new module is covered the day it
// lands. The excluded set is the modules that draw: they import gfx/gpu/paths/font_plex/font_data
// from engine/gpu, which a stdlib-only program cannot resolve, and their compilation is covered by
// the example projects that use them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const SURFACE = new Set(['fontdraw', 'gsub', 'itemize', 'kitdraw', 'kitfont', 'kitscrolldraw', 'kittext_gpu', 'shapedraw', 'sprite', 'sysfont', 'ttfpath']);
const dir = mkdtempSync(join(tmpdir(), 'ruu-modules-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('every bundled stdlib module type-checks in one program', () => {
  const modules = readdirSync('compiler/stdruu').filter((f) => f.endsWith('.ruu')).map((f) => f.slice(0, -4)).sort();
  assert.ok(modules.length > 40, `only ${modules.length} modules found`);
  assert.ok(modules.includes('sqlite'), 'sqlite is one of them');
  const use = modules.filter((m) => !SURFACE.has(m));
  const file = join(dir, 'all_modules.ruu');
  writeFileSync(file, use.map((m) => `import ${m};`).join('\n') + '\n\nfn main() { }\n');
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'check', file, '--module-root=engine/gpu'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /error\[/, 'no module reports a diagnostic');
});
