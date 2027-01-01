// THE PROBE RECIPE RUNS IN A SCRATCH DIRECTORY, and the tree is unchanged afterwards.
//
// WHY THIS TEST EXISTS. Probes that render a picture write it with a bare filename, which resolves
// against the process's working directory - and fs:: is rooted there too, so that directory is the
// whole sandbox. Run from the repo root, the picture lands in the tree: one of these renders got
// into a commit and had to be amended out, and a `*.ppm` line in .gitignore was the first answer,
// which makes the litter invisible rather than absent.
//
// The fix is tools/probe-run.sh: build into a temp directory, run with that directory as the working
// directory, and print where anything written can be read. This test runs a probe that writes a
// picture through the recipe and requires BOTH halves:
//   1. the picture exists, in the directory the recipe reports;
//   2. nothing new exists in the repository afterwards.
// Half 2 is the one that would have caught the original litter, and it is why the check is
// `git status --porcelain` on the tree rather than a look at the probe's own output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const ROOT = new URL('..', import.meta.url).pathname;
const SKIP = (!ZIG || !SHIM || !existsSync(SHIM)) ? 'needs RUU_ZIG and the host shim' : false;

// The pictures a probe run must never leave behind. A stray one in the repo root is the defect.
const LITTER = ['subpixel.ppm', 'scene8.ppm', 'after.ppm', 'before.ppm', 'frame.ppm', 'labels.ppm'];

test('the probe recipe runs in a scratch directory and leaves the tree alone', { skip: SKIP }, () => {
  const before = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(before.status, 0, before.stderr);
  for (const f of LITTER) {
    assert.equal(existsSync(join(ROOT, f)), false, `${f} is in the repo root BEFORE the run, so this test cannot tell whether the run made it`);
  }

  const recipe = (extra) => spawnSync('bash', [join(ROOT, 'tools/probe-run.sh'),
    'tests/subpixel_cases/phases.ruu', `--link=${SHIM}`, '--cap=env',
    `--module-root=${join(ROOT, 'engine/gpu')}`, `--module-root=${join(ROOT, 'compiler/stdruu')}`,
    `--module-root=${join(ROOT, 'tests/fonts')}`, ...extra],
  { cwd: ROOT, encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  // --keep, because the picture has to be readable to be checked; the cleanup half is the run below.
  const r = recipe(['--keep']);
  const said = String(r.stdout) + String(r.stderr);
  assert.equal(r.status, 0, said);

  const m = /scratch (\S+) wrote (.*)$/m.exec(said);
  assert.ok(m, 'the recipe must say where the picture went: ' + said);
  const dir = m[1];
  const wrote = m[2].trim();
  assert.match(wrote, /subpixel\.ppm/, `the probe wrote nothing to the scratch directory: ${said}`);
  assert.equal(existsSync(join(dir, 'subpixel.ppm')), true, `no subpixel.ppm in ${dir}: ${said}`);

  // Half two: the tree. Neither a new file nor a modified one.
  const after = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(after.status, 0, after.stderr);
  assert.equal(String(after.stdout), String(before.stdout),
    `the probe run changed the tree:\n${after.stdout}`);
  for (const f of LITTER) {
    assert.equal(existsSync(join(ROOT, f)), false, `${f} was written into the repo root by the run`);
  }
  rmSync(dir, { recursive: true, force: true });

  // And a caller does not accumulate scratch directories either: without --keep the recipe removes
  // the one it made once the program exits 0. The picture is gone with it, which is the point -
  // what a person keeps is the directory they asked for, not one the tree happened to be.
  const again = recipe([]);
  assert.equal(again.status, 0, String(again.stdout) + String(again.stderr));
  const m2 = /scratch (\S+) wrote/m.exec(String(again.stdout) + String(again.stderr));
  assert.ok(m2, 'the recipe must say where it ran: ' + again.stdout);
  assert.equal(existsSync(m2[1]), false, `the scratch directory ${m2[1]} was left behind after a clean run`);
});
