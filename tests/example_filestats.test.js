import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// examples/filestats.ruu: a CLI tool that takes a file name. Checked against known counts on
// the interpreter and the js build, plus the usage and missing-file exit codes.
const dir = mkdtempSync(join(tmpdir(), 'ruu-fstats-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const EX = join(process.cwd(), 'examples', 'filestats.ruu');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
writeFileSync(join(dir, 'f.txt'), 'Hello, World 42\n\nÉcole ça va?\n');
const WANT = ['file:     f.txt', 'lines:    2', 'words:    6', 'chars:    27', 'letters:  19', 'digits:   2',
  'upper:    3', 'punct:    2', 'spaces:   4', 'longest:  15'];

test('filestats counts a file named on the command line, on both backends', () => {
  const a = run([RUU, 'run', EX, '--cap=args', `--fs-root=${dir}`, '--', 'f.txt']);
  assert.equal(a.status, 0, a.stderr);
  assert.deepEqual(a.stdout.trim().split('\n'), WANT);
  const out = join(dir, 'o');
  assert.equal(run([RUU, 'build', EX, '--cap=args', '--backend=js', `--out=${out}`, `--fs-root=${dir}`]).status, 0);
  const b = run([join(out, 'program.mjs'), 'f.txt']);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.stdout, a.stdout);
});

test('filestats: no argument prints usage and exits 0, a missing file exits 1 with the error', () => {
  const u = run([RUU, 'run', EX, '--cap=args']);
  assert.equal(u.status, 0);
  assert.match(u.stdout, /^usage: filestats FILE/);
  const m = run([RUU, 'run', EX, '--cap=args', `--fs-root=${dir}`, '--', 'missing.txt']);
  assert.equal(m.status, 1);
  assert.match(m.stderr, /error: fs::not_found/);
});
