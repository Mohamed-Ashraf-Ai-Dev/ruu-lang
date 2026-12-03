import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// std/io.js and std/filesystem.js run in the interpreter; the js backend has its own copy
// in compiler/backend/runtime.js. This drives one program through both and demands the same
// bytes. The program works in relative paths, so each run gets an empty directory of its own.
const dir = mkdtempSync(join(tmpdir(), 'ruu-iofs-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Both backends confine fs:: to the program's own directory, so the program has to live in
// the temp directory the run works in. Copying it there keeps the tree clean and keeps the
// two backends in the same sandbox.
const program = join(dir, 'iofs_natives.ruu');
const eprint = join(dir, 'io_eprint.ruu');
copyFileSync(join(process.cwd(), 'tests', 'fixtures', 'iofs_natives.ruu'), program);
copyFileSync(join(process.cwd(), 'tests', 'fixtures', 'io_eprint.ruu'), eprint);
// io::read_line reads the first line, io::read_all the rest, and then there is nothing left.
const stdin = 'one\ntwo';

function runBoth(file, input) {
  const opts = { encoding: 'utf8', input };
  const interp = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'run', file], { ...opts, cwd: dir });
  const out = join(dir, 'build-' + file.split(/[\\/]/).pop());
  const build = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', file, `--out=${out}`], opts);
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { ...opts, cwd: dir });
  return { interp, js };
}

test('io and fs give the same answer on both backends', () => {
  const { interp, js } = runBoth(program, stdin);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth(program, stdin).js.stdout.trim().split('\n');
  assert.equal(lines[0], 'ab', 'print writes no newline, print_line writes one');
  assert.equal(lines[1], 'out');
  assert.equal(lines[2], 'line:one', 'read_line hands back the line without its newline');
  assert.equal(lines[3], 'rest:two', 'read_all hands back everything that is left');
  assert.equal(lines[4], 'again:io::eof', 'past the end of the input read_line is Err(io::eof)');
  assert.equal(lines[5], 'ok', 'create_dir_all makes the parents too');
  assert.equal(lines[6], 'ok');
  assert.equal(lines[7], 'ok');
  assert.equal(lines[8], 'hello world', 'write_text then append_text');
  assert.equal(lines[9], 'fs::not_found', 'reading a file that is not there');
  assert.equal(lines[10], 'fs::is_dir', 'reading a directory as text');
  assert.equal(lines[11], 'size 11', 'size counts bytes');
  assert.equal(lines[12], 'true false', 'exists answers yes and no');
  assert.equal(lines[13], 'true true false', 'is_file and is_dir');
  assert.equal(lines[14], 'fs::exists', 'create_dir will not overwrite');
  assert.equal(lines[15], 'fs::not_a_dir', 'remove_dir on a file');
  assert.equal(lines[16], 'ok');
  assert.equal(lines[17], 'count 3');
  assert.equal(lines[18], 'a.txt', 'list_dir comes back sorted');
  assert.equal(lines[19], 'one');
  assert.equal(lines[20], 'sub');
  assert.equal(lines[21], 'ok', 'rename moves the file');
  assert.equal(lines[22], 'false hello world', 'and the contents move with it');
  assert.equal(lines[23], 'ok');
  assert.equal(lines[24], '00ff', 'write_bytes then read_bytes');
  assert.equal(lines[25], 'iofs_tmp/b.txt b.txt /x/y', 'join, basename, dirname');
  assert.equal(lines[26], 'ok');
  assert.equal(lines[27], 'fs::not_found', 'removing a file twice');
  assert.equal(lines[28], 'ok');
  assert.equal(lines[29], 'ok');
  assert.equal(lines[30], 'fs::io', 'remove_dir on a directory that is not empty');
  assert.equal(lines[31], 'ok');
  assert.equal(lines[32], 'ok');
  assert.equal(lines[33], 'false', 'and the tree is gone');
});

test('every io and fs native ran, so a missing one shows up as a short output', () => {
  const lines = runBoth(program, stdin).js.stdout.trim().split('\n');
  assert.equal(lines.length, 34);
});

test('eprint and eprint_line write the error stream, not the output stream', () => {
  const { interp, js } = runBoth(eprint, '');
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, 'out\n');
  assert.equal(js.stderr, interp.stderr);
  assert.equal(js.stderr, 'err!\n');
});
