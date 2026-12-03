// Two wasm runtime faults found with real programs: wasm::fb_init took a new buffer on every call
// (a redraw that builds a canvas per event ran out of memory), and the node harness lost the end of
// a large stdout when the reader was slow (the pipe was full, the write failed, the C library gave up).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const probe = spawnSync(process.execPath, ['bin/ruu.js', 'backends'], { encoding: 'utf8' }).stdout;
const skip = /wasm\s+works\s+ready/.test(probe) ? false : 'wasm backend unavailable (no zig)';
const dir = mkdtempSync(join(tmpdir(), 'ruu-wasmrt-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const build = (name, src) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', f, '--backend=wasm', `--out=${join(dir, name)}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return join(dir, name, 'program.mjs');
};

test('fb_init in a loop reuses its buffer, clears it, and keeps the new size', { skip, timeout: 120000 }, () => {
  const prog = build('reinit', `fn main() {
  wasm::fb_init(4, 4); wasm::fb_fill(0xff0000ff);
  wasm::fb_init(2, 2);
  print(to_string(wasm::fb_get(0, 0)) + " " + to_string(wasm::fb_width()));
  wasm::fb_init(8, 8);
  print(to_string(wasm::fb_get(7, 7)) + " " + to_string(wasm::fb_height()));
  var i: int32 = 0;
  while i < 20000 { wasm::fb_init(240, 280); wasm::fb_set(1, 1, 7); i += 1; }
  print(to_string(wasm::fb_get(1, 1)) + " " + to_string(wasm::fb_get(2, 2)));
}`);
  const r = spawnSync(process.execPath, [prog], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, '0 2\n0 8\n7 0\n');
});

test('a large stdout survives a slow reader on a pipe', { skip, timeout: 120000 }, async () => {
  const prog = build('bigout', `fn main() {
  var i: int32 = 0;
  while i < 30000 { print("line " + to_string(i) + " 0123456789012345678901234567890123456789"); i += 1; }
}`);
  let want = '';
  for (let i = 0; i < 30000; i++) want += `line ${i} 0123456789012345678901234567890123456789\n`;
  for (let round = 0; round < 3; round++) {
    const child = spawn(process.execPath, [prog], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.pause();
    await new Promise((r) => setTimeout(r, 400));
    const chunks = [];
    child.stdout.on('data', (c) => chunks.push(c));
    child.stdout.resume();
    await new Promise((r) => child.once('close', r));
    const got = Buffer.concat(chunks).toString();
    assert.equal(got.length, want.length, `round ${round}: ${got.length} of ${want.length} bytes`);
    assert.equal(got, want);
  }
});
