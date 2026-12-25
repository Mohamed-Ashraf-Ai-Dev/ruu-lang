// The leak guard for a generic Map holding owned values. tools/leak/mtrack_live.c counts live
// ruu_rt_alloc blocks at exit; the same program runs at two iteration counts and the per-iteration
// cost is the difference. A container that holds owned values inside a Vec is exactly the shape that
// leaked three times in one day, so it lands with a number rather than with an assumption.
//
// WHAT THE NUMBER IS AND IS NOT. The Map's per-fill cost is compared against forward_control.ruu - the
// same 200 owned strings per fill handed by value through a callee that forwards them, with no
// container. That control is the language's own cost on this tree (one block per owned string that
// reaches another call); the Map may not cost materially more than it. The absolute figure is printed
// on every run so a movement in either half is visible without being a pin that breaks when the
// language's half is fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-map-values/map_owned.ruu');
const forward = join(root, 'tests/leak-map-values/forward_control.ruu');
const structControl = join(root, 'tests/leak-map-values/struct_control.ruu');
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

function live(iterations, so, which) {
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

function perIteration(so, which) {
  const a = live(200, so, which);
  const b = live(2000, so, which);
  return { blocks: (b.blocks - a.blocks) / 1800, bytes: (b.bytes - a.bytes) / 1800 };
}

test('a Map<string, string> built and dropped in a loop costs no more than the same strings without it', () => {
  // Not a skip when the toolchain is missing: a skipped test exits 0, and a green suite with the
  // guard absent is the failure this file exists to prevent.
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for owned values inside a Map and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this is the only regression guard for owned values inside a Map and must not be skipped silently');
  const so = shim();
  const map = perIteration(so, fixture);
  const ctrl = perIteration(so, forward);
  const struct = perIteration(so, structControl);
  console.log(`# map owned values: ${map.blocks.toFixed(2)} blocks and ${map.bytes.toFixed(2)} B per fill (100 keys + 100 values)`);
  console.log(`# forwarding control, no container: ${ctrl.blocks.toFixed(2)} blocks and ${ctrl.bytes.toFixed(2)} B per fill`);
  console.log(`# struct of two Vec<string> control: ${struct.blocks.toFixed(2)} blocks per fill`);
  // The struct-local drop is the thing the Map's fields rely on, and it is clean on this tree: a plain
  // struct of two Vec<string> holding the same 200 strings frees both. If this ever reads above zero the
  // Map's number below is not the Map's, and this line says so before the other one is read.
  assert.equal(struct.blocks, 0,
    `the struct-of-two-Vecs control leaks ${struct.blocks.toFixed(2)} blocks per fill: the field drop the Map relies on has regressed`);
  // The container's own share is the difference: the slot table's growth buffers (grown in place, so
  // no buffer is stranded) and the three Vec headers of an empty map. Measured at 9 blocks per
  // 100-entry fill when this landed, against a control of 200. The byte figure is that same share
  // counted in bigger allocations - an entry buffer of 100 keys is one block and a few kilobytes -
  // so it is bounded more loosely and the block count is the precise half.
  assert.ok(map.blocks <= ctrl.blocks + 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks per fill against the control's ${ctrl.blocks.toFixed(2)}: the container is leaking on top of the language's own cost`);
  assert.ok(map.bytes <= ctrl.bytes + 8192,
    `the Map costs ${map.bytes.toFixed(2)} B per fill against the control's ${ctrl.bytes.toFixed(2)}: same rule, counted in bytes`);
  // The Map may not be cheaper than the control by a wide margin either: that would mean the strings
  // it was given are not being kept at all, which is a wrong program rather than a fixed one.
  assert.ok(map.blocks >= ctrl.blocks - 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks against the control's ${ctrl.blocks.toFixed(2)}: fewer than the strings it stores - it is not keeping them`);
});
