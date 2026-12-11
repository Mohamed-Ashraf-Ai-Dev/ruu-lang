// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `no such file or directory: notes.txt` does not say which directory it looked in, so a file
// sitting next to the source reads as missing and the reader has no way to see that `fs::` is
// rooted at the place the program was started from. The message names the root now, on every
// backend that has one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The CLI is named absolutely: the runs below start in a temporary directory, and a relative
// `bin/ruu.js` would be looked for there.
const CLI = join(process.cwd(), 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-fs-root-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const prog = join(dir, 'read.ruu');
writeFileSync(prog, 'fn main() -> Result<()> {\n  let t = fs::read_text("notes.txt")?;\n  print(t);\n  return Result::Ok(());\n}\n');

test('the not-found message names the directory the program was rooted in', () => {
  const r = spawnSync(process.execPath, [CLI, 'run', prog], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no such file or directory: notes\.txt/);
  assert.ok(r.stderr.includes(`(fs:: is rooted at ${dir})`), `names the root: ${r.stderr}`);
});

test('started somewhere else, the message names that somewhere else', () => {
  const other = mkdtempSync(join(tmpdir(), 'ruu-fs-other-'));
  try {
    const r = spawnSync(process.execPath, [CLI, 'run', prog], { encoding: 'utf8', cwd: other });
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(`(fs:: is rooted at ${other})`),
      'a file next to the source is not found, and the message says where it looked instead');
  } finally { rmSync(other, { recursive: true, force: true }); }
});

test('a program built to JavaScript says the same thing', () => {
  const out = join(dir, 'b');
  const build = spawnSync(process.execPath, [CLI, 'build', prog, `--out=${out}`], { encoding: 'utf8', cwd: dir });
  assert.equal(build.status, 0, build.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(`(fs:: is rooted at ${dir})`), r.stderr);
});

test('a path that is found says nothing about the root', () => {
  writeFileSync(join(dir, 'notes.txt'), 'alpha\n');
  const r = spawnSync(process.execPath, [CLI, 'run', prog], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'alpha\n\n'); // print adds the newline the file already ends with
  assert.doesNotMatch(r.stderr, /rooted at/);
});
