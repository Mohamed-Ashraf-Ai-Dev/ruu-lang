import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// `ruu run` and a built artifact must resolve a relative path to the same file. They did not:
// run and test gave fs:: the program's own directory as its root, while a built artifact used the
// working directory, so a program that worked in development read a different file - or none -
// once it was built. The default is now the working directory on both sides, and
// `--fs-root=program` asks for the old behaviour explicitly. This test is the thing that stops the
// two drifting apart again.
const ROOT = process.cwd();
const ruu = (...a) => spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), ...a], { encoding: 'utf8', timeout: 60000 });

test('a relative path resolves the same way in ruu run and in a built artifact', () => {
  const base = mkdtempSync(join(tmpdir(), 'fs-root-parity-'));
  test.after(() => rmSync(base, { recursive: true, force: true }));
  const work = join(base, 'work');
  const progDir = join(base, 'prog');
  mkdirSync(work);
  mkdirSync(progDir);
  writeFileSync(join(work, 'data.txt'), 'from-the-working-directory\n');
  const prog = join(progDir, 'prog.ruu');
  writeFileSync(prog, 'fn main() {\n  print(to_string(fs::read_text("data.txt")));\n}\n');

  const run = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'run', prog], { encoding: 'utf8', cwd: work, timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Ok\(from-the-working-directory/, run.stdout);

  const out = join(base, 'built');
  const b = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'build', prog, '--backend=js', `--out=${out}`], { encoding: 'utf8', cwd: work, timeout: 60000 });
  assert.equal(b.status, 0, b.stderr);
  const built = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: work, timeout: 60000 });
  assert.equal(built.status, 0, built.stderr);
  assert.equal(built.stdout, run.stdout, 'the built artifact and ruu run must read the same file');

  // The old behaviour is still available, and it is a different directory, which is the point.
  const old = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'run', prog, '--fs-root=program'], { encoding: 'utf8', cwd: work, timeout: 60000 });
  assert.equal(old.status, 0, old.stderr);
  assert.match(old.stdout, /not_found/, 'the program directory has no data.txt, so --fs-root=program must not find it');
});
