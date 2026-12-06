import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// binary::u8 takes a uint8, so a value over 255 is refused by the checker before the program runs
// rather than truncated to a byte. This file is the negative control for that: remove the range
// check and u8(300) compiles, prints 2c, and these tests go red.
const dir = mkdtempSync(join(tmpdir(), 'ruu-u8-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8' });
const program = (name, body) => {
  const f = join(dir, name);
  writeFileSync(f, `fn main() {\n${body}\n}\n`);
  return f;
};

test('binary::u8 refuses a literal over 255, by name and by range', () => {
  const f = program('over.ruu', '  let b = binary::u8(300);\n  print(binary::hex_encode(b));');
  const r = ruu('run', f);
  assert.notEqual(r.status, 0, 'a program with u8(300) must not run');
  assert.match(r.stderr, /does not fit in uint8/, 'the message names the type');
  assert.match(r.stderr, /0\.\.255/, 'the message names the range');
  assert.equal(r.stdout.trim(), '', 'nothing ran');
});

test('binary::u8 takes the top of the range and gives exactly one byte', () => {
  const f = program('top.ruu', '  print(binary::hex_encode(binary::u8(255)));');
  const r = ruu('run', f);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ff');
});

// The second line of defence: a value the checker never saw, arriving through a cast. Whatever the
// cast does, u8 must never quietly truncate 300 to 44 (0x2c).
test('binary::u8 never truncates a value that comes through a cast', () => {
  const f = program('cast.ruu', '  let x: int64 = 300;\n  let b = binary::u8(x as uint8);\n  print(binary::hex_encode(b));');
  const r = ruu('run', f);
  assert.doesNotMatch(r.stdout, /^2c$/m, 'the value must not be truncated to a byte');
});
