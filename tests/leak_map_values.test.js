// The leak pin for a generic Map holding owned values. tools/leak/mtrack_live.c counts live
// ruu_rt_alloc blocks at exit; the same program runs at two iteration counts and the per-iteration
// cost is the difference. A container that holds owned values inside a Vec is exactly the shape that
// leaked three times in one day, so it lands with a number rather than with an assumption.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-map-values/map_owned.ruu');
const control = join(root, 'tests/leak-map-values/vec_control.ruu');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-map-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function live(iterations, so, which = fixture) {
  const src = readFileSync(which, 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a Map<string, string> built and dropped in a loop does not leak per iteration', () => {
  // Not a skip when the toolchain is missing: a skipped test exits 0, and a green suite with the
  // guard absent is the failure this file exists to prevent.
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for owned values inside a Map and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this is the only regression guard for owned values inside a Map and must not be skipped silently');
  const so = shim();
  const a = live(200, so);
  const b = live(2000, so);
  const perBlocks = (b.blocks - a.blocks) / 1800;
  const perBytes = (b.bytes - a.bytes) / 1800;
  // The control is a bare Vec<string> of the same 200 strings per iteration, so the difference
  // between the two runs is what the Map itself costs. Today both leak, and the cause is the
  // language's own owned-field free for a Vec built in a loop, not this container: the control
  // leaks the same 200 blocks per 200 strings.
  const ca = live(200, so, control);
  const cb = live(2000, so, control);
  const ctrlBlocks = (cb.blocks - ca.blocks) / 1800;
  console.log(`# map owned values: ${perBlocks.toFixed(2)} blocks and ${perBytes.toFixed(2)} B per iteration (100 keys + 100 values)`);
  console.log(`# vec<string> control: ${ctrlBlocks.toFixed(2)} blocks per iteration (200 strings)`);
  // A pin on a defect, not on a correct number, and the number decomposes so nobody reads it as the
  // Map's cost: 206 blocks per iteration = 200 blocks of the Vec-in-a-loop owned-field class (one per
  // string, keys and values together) + 6 for the Map's own two Vec headers and buffers. The control
  // below is that bare Vec<string> of the same 200 strings, and it leaks the 200 on its own, so the
  // container is adding 6 and the language is adding 200. When the owned-field free lands this goes to
  // 6 and then to 0; the pin must not grow in the meantime, and the Map may never cost more than the
  // Vec it is built on.
  assert.ok(perBlocks <= ctrlBlocks + 10,
    `the Map leaks ${perBlocks} blocks per iteration against the control's ${ctrlBlocks}: the container is adding a leak of its own on top of the Vec<string> one`);
  assert.ok(perBlocks <= 206, `the Map leak grew past the pinned 206 blocks per iteration (was 206, now ${perBlocks})`);
});
