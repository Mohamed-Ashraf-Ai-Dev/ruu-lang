// A JsonValue the program builds and then only reads owns its text (tag 4) and its own 24-byte block,
// and nothing freed either: a `let v = json::str(to_string(i))` loop measured 7.00 blocks / 142.8 B an
// iteration with ONE free in main (the final print's temporary).
//
// The copy json::str makes (6a6329f2) is what makes the drop possible at all: before it the payload
// was the caller's pointer, so freeing it here would have freed somebody else's block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/json-value/str_in_loop.ruu');
const dir = mkdtempSync(join(tmpdir(), 'jsonvalue-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

function run(calls, so) {
  const d = mkdtempSync(join(dir, 'b-'));
  const src = readFileSync(fixture, 'utf8').replace('i < 1000', `i < ${calls}`);
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `program failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), printed: r.stdout.trim() };
}

test('a JsonValue that is only read releases its text and its block', { timeout: 600000 }, () => {
  assert.ok(have('cc'), 'a C compiler is needed for the allocation counter');
  const so = join(dir, 'mt.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = run(1000, so), b = run(2000, so);
  assert.equal(a.printed, '4890');
  assert.equal(b.printed, '10890');
  // 7.00 blocks / 142.8 B before. Three blocks go: the JsonValue's own 24-byte block, the text it
  // owns, and the to_string temporary - the last one because json::str now has a row in
  // STRING_PARAM_READS, so the caller frees the argument at a direct native call site too. What is
  // left is the Result box json::stringify returns, which is a different item.
  assert.equal(((b.blocks - a.blocks) / 1000).toFixed(2), '4.00', 'blocks per call');
  assert.equal(((b.bytes - a.bytes) / 1000).toFixed(2), '109.00', 'bytes per call');
});
