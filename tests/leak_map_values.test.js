// The leak guard for a generic Map holding owned values. tools/leak/mtrack_live.c counts live
// ruu_rt_alloc blocks at exit; each fixture runs at two fill counts and the per-fill cost is the
// difference, so the process's own constant cancels.
//
// WHAT THE NUMBERS ARE, and this file is written so none of them can be read as the container's when
// they are the language's:
//
//   forward_control  a by-value string handed to a callee that passes it on, no container: 0.00
//   struct_control   a struct of two Vec<string> holding the same 200 strings: 0.00
//   map_literal      the Map filled with a LITERAL key and value, 100 and 1000 entries: a constant,
//                    and the two counts must agree - that is the container's own accounting
//   map_owned        the Map filled with 100 owned keys and 100 owned values: 200 blocks, one per
//                    owned string, plus the container's constant
//
// The 200 is the language's: a by-value owned parameter that the callee moves into a local leaks the
// caller's block (four lines, in forward_control's header). It is pinned as a cost per owned argument
// rather than as a ceiling on the container, and it falls to zero when that row closes.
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
const literal = join(root, 'tests/leak-map-values/map_literal.ruu');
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

function live(iterations, so, which, entries) {
  let src = readFileSync(which, 'utf8').replace('i < 2000', `i < ${iterations}`);
  if (entries) src = src.replace('const ENTRIES: int64 = 100;', `const ENTRIES: int64 = ${entries};`);
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function perIteration(so, which, entries) {
  const a = live(200, so, which, entries);
  const b = live(2000, so, which, entries);
  return { blocks: (b.blocks - a.blocks) / 1800, bytes: (b.bytes - a.bytes) / 1800 };
}

test('a Map of N entries costs one block per owned argument and nothing more, and its own cost does not grow with N', () => {
  // Not a skip when the toolchain is missing: a skipped test exits 0, and a green suite with the
  // guard absent is the failure this file exists to prevent.
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for owned values inside a Map and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this is the only regression guard for owned values inside a Map and must not be skipped silently');
  const so = shim();
  const map = perIteration(so, fixture);
  const ctrl = perIteration(so, forward);
  const struct = perIteration(so, structControl);
  const lit100 = perIteration(so, literal, 100);
  const lit1000 = perIteration(so, literal, 1000);
  console.log(`# map owned values: ${map.blocks.toFixed(2)} blocks and ${map.bytes.toFixed(2)} B per fill (100 keys + 100 values)`);
  console.log(`# forwarding control, no container: ${ctrl.blocks.toFixed(2)} blocks and ${ctrl.bytes.toFixed(2)} B per fill`);
  console.log(`# struct of two Vec<string> control: ${struct.blocks.toFixed(2)} blocks per fill`);
  console.log(`# map with literal key and value: ${lit100.blocks.toFixed(2)} blocks per fill at 100 entries, ${lit1000.blocks.toFixed(2)} at 1000`);

  // The two language controls. If either reads above zero the Map's number below is not the Map's.
  assert.equal(ctrl.blocks, 0,
    `the by-value forwarding control leaks ${ctrl.blocks.toFixed(2)} blocks per fill: a language regression, and the Map inherits it`);
  assert.equal(struct.blocks, 0,
    `the struct-of-two-Vecs control leaks ${struct.blocks.toFixed(2)} blocks per fill: the field drop the Map relies on has regressed`);

  // THE CONTAINER'S OWN ACCOUNTING: ten times the entries must not cost ten times the blocks. A map
  // that leaked a block per entry, or copied an entry it was given, would read 100 against 1000 here.
  assert.ok(lit1000.blocks <= lit100.blocks + 12,
    `the Map costs ${lit100.blocks.toFixed(2)} blocks per fill at 100 entries and ${lit1000.blocks.toFixed(2)} at 1000: the container's own cost is growing with the entry count`);
  assert.ok(lit100.blocks <= 12,
    `the Map costs ${lit100.blocks.toFixed(2)} blocks per fill for 100 entries with no owned argument at all: that is the container's own buffer cost and it should be a constant in the low tens`);

  // THE WHOLE MAP: one block per owned argument (200 strings), plus the container's constant. Not two
  // per string, and not a block per entry on top of them.
  assert.ok(map.blocks <= 200 + lit100.blocks + 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks per fill for 200 owned strings against a container constant of ${lit100.blocks.toFixed(2)}: more than one block per owned argument`);
  assert.ok(map.blocks >= 200 - 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks per fill for 200 owned strings: fewer than the strings it was given, so it is not keeping them`);
  assert.ok(map.bytes <= ctrl.bytes + lit1000.bytes + 16384,
    `the Map costs ${map.bytes.toFixed(2)} B per fill: more than the arguments it was given plus its own buffers`);
});
