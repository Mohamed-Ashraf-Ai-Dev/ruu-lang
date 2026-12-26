// A struct with a string field is freed for its own block but NOT for the string's characters, and
// the fixture proves which block leaks by making the string long.
//
// THE SHAPE: `struct R { name: string, n: int64 }` built by its literal inside a loop, read once, and
// dropped at the end of the iteration. Measured on 720d8317 with the exact counter, one binary taking
// n as argv[0], n=500 and n=1000:
//   a 1-4 character runtime string   1.00 block / 4.004 B per iteration
//   a 44-character runtime string    1.00 block / 45.004 B per iteration
// One block either way, and its SIZE tracks the string's length. That is what distinguishes "the
// struct block leaks" from "the characters leak": a short-string fixture alone cannot tell them
// apart, because one block is one block. The struct's own block is freed - the count is one, not two.
//
// WHY THE TWO SIZES ARE THE POINT AND NOT A NICETY: this row was on the board as a character-block
// leak with no fixture, and a fixture that only used to_string(i) would have measured 4 B a call and
// been equally consistent with a small struct block leaking. The long string is the control.
//
// THE PINS ARE DECLARED LEAKS. Each asserts today's number, so it is green now and the commit that
// fixes this moves it, naming the fixture and the before and after in that commit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-struct-fields/struct_string_char_block.ruu');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-char-block-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

// The two variants differ ONLY in the length of the runtime string stored in the field, which is what
// separates "the struct block leaks" from "the characters leak".
function variant(long) {
  const src = readFileSync(fixture, 'utf8');
  return long ? src : src.replace('to_string(i) + "-0123456789012345678901234567890123456789"', 'to_string(i)');
}

function run(long, rounds, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, variant(long));
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm',
    '--module-root=compiler/stdruu', `--out=${out}`, '--cap=args'], { cwd: root, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [String(rounds)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `exited ${r.status} at n=${rounds}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function slope(long, so) {
  const a = run(long, 500, so), b = run(long, 1000, so);
  return { blocks: (b.blocks - a.blocks) / 500, bytes: (b.bytes - a.bytes) / 500, out: b.out };
}

test('a struct string field leaks its characters: one block, and its size tracks the string', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this pin is the record of a measured leak and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const short = slope(false, so);
  const long = slope(true, so);

  assert.equal(short.out, 's3 1000 sink 2890', 'the short-string variant answer moved');
  assert.equal(long.out, 's3 1000 sink 43890', 'the long-string variant answer moved');

  // One block a call in both, so the count cannot tell the two readings apart...
  assert.equal(short.blocks, 1, `the short variant moved from 1 block per iteration to ${short.blocks}`);
  assert.equal(long.blocks, 1, `the long variant moved from 1 block per iteration to ${long.blocks}`);
  // ...and the size is what proves the block that leaks is the characters.
  assert.ok(Math.abs(short.bytes - 4) <= 1, `the short variant moved from 4.004 to ${short.bytes} B per iteration`);
  assert.ok(Math.abs(long.bytes - 45) <= 1, `the long variant moved from 45.004 to ${long.bytes} B per iteration`);
  assert.ok(long.bytes > short.bytes + 30,
    'the leaked block no longer grows with the string, so it is no longer the characters - re-read this row before moving the pin');
});
