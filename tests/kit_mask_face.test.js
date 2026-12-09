import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Two faces in one process must not share a glyph mask.
//
// The bug this pins: the glyph-mask cache was keyed by (glyph id, pixel size, pen subpixel phase)
// and lived at module level, so every face in the process shared it. A glyph id means something
// different in every face, so the first face to bake an id owned it for all of them and the face
// that drew second replayed the wrong outline. A single-face render cannot show it: the two faces
// the kit draws with share 43 inked ids at 54 px, and a probe that draws one face in one process
// comes back exact either way.
//
// The fixture finds a shared inked id by search, draws each face alone with the cache off as a
// reference, then draws both faces through the cache in both orders. A same-face repeat through the
// cache is the control: it must stay exact and must still bake once and hit once, so a non-zero
// cross-face diff means the cache crossed faces and not that the cache is broken in general.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const app = join(root, 'tests', 'fixtures', 'maskface.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-maskface-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const field = (line, name) => {
  const m = new RegExp(`${name}=(-?\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
};

test('two faces do not share a glyph mask', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app,
    '--backend=llvm', `--link=${shim}`, '--android-gfx', '--cap=env',
    `--module-root=${join(root, 'compiler', 'stdruu')}`,
    `--module-root=${join(root, 'engine', 'gpu')}`,
    `--module-root=${join(root, 'examples', 'kit-demo-ar')}`,
    `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_W: '512', SHIM_H: '512' }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const stdout = r.stdout;

  // A run that could not find a shared id would otherwise pass by having nothing to compare, so
  // the search has to be reported as having found one.
  assert.match(stdout, /^MASKFACE-PAIRS gid1=\d+ gid2=\d+/m, `no two inked glyph ids are shared by the two faces any more, so this test has nothing to compare:\n${stdout}`);
  assert.doesNotMatch(stdout, /MASKFACE-NO-COLLISION/);
  assert.doesNotMatch(stdout, /MASKFACE-SAME-OUTLINE/);

  const control = stdout.split('\n').find((l) => l.startsWith('MASKFACE-CONTROL'));
  assert.ok(control, stdout);
  assert.equal(field(control, 'same_face_diffs'), 0, `the same face drawn twice through the cache must be exact:\n${control}`);
  assert.equal(field(control, 'bakes'), 1, `the same face drawn twice must bake once, or the cache is not being used at all:\n${control}`);
  assert.equal(field(control, 'hits'), 1, `the same face drawn twice must hit once:\n${control}`);

  const cross = stdout.split('\n').find((l) => l.startsWith('MASKFACE-CROSS'));
  assert.ok(cross, stdout);
  assert.equal(field(cross, 'ab_diffs'), 0, `face B drew face A's outline for a shared glyph id:\n${cross}`);
  assert.equal(field(cross, 'ba_diffs'), 0, `face A drew face B's outline for a shared glyph id:\n${cross}`);
});
