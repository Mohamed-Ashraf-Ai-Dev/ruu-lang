// `--fs-root=program` has to mean the program's own directory on a build exactly as it does for
// run and test. It used to be resolved as a path, so a build baked <cwd>/program into the
// artifact: a directory that usually does not exist, silently, and a run and a build of the same
// file then disagreed about where fs:: may look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fsroot-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

test('a build bakes the program directory for --fs-root=program, not <cwd>/program', () => {
  const a = getBackend('js').available();
  if (!a.ok) return;
  const file = join(dir, 'p.ruu');
  writeFileSync(join(dir, 'sentinel.txt'), 'ok');
  writeFileSync(file, 'fn main() { if fs::exists("sentinel.txt") { print("seen"); } else { print("blind"); } }');
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=js', '--fs-root=program', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const emitted = readFileSync(join(out, 'program.mjs'), 'utf8');
  assert.match(emitted, new RegExp(`R\\.setFsRoot\\("${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\)`), 'the baked root is the program directory');
  assert.doesNotMatch(emitted, /setFsRoot\(".*\/program"\)/, 'never a directory named program under the cwd');
  // And the artifact behaves like the run it must match: run from elsewhere, it still sees its file.
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'seen');
  assert.ok(existsSync(file));
});
