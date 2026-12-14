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
const control = join(root, 'tests/leak-map-values/struct_control.ruu');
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
  // The control is the Map's shape without the Map: a plain struct of two Vec<string> fields holding
  // the same 100 keys and 100 values, built as a local and dropped in a loop. Whatever it leaks is the
  // language's struct-field drop, not this container's logic.
  const ca = live(200, so, control);
  const cb = live(2000, so, control);
  const ctrlBlocks = (cb.blocks - ca.blocks) / 1800;
  console.log(`# map owned values: ${perBlocks.toFixed(2)} blocks and ${perBytes.toFixed(2)} B per iteration (100 keys + 100 values)`);
  console.log(`# struct of two Vec<string> control: ${ctrlBlocks.toFixed(2)} blocks per iteration (100 keys + 100 values)`);
  // A pin on a defect, not on a correct number, and the number decomposes so nobody reads it as the
  // Map's cost: 206 blocks per iteration = 200 blocks, one per string (keys and values together),
  // + 6 for the Map's own two Vec headers and buffers. A bare Vec<string> local of the same 200
  // strings leaks nothing on main - that free landed in 7a4e1168 and 9342597b - while the
  // struct-with-two-Vec-fields control leaks 204, so the remaining leak is the struct-field drop and
  // the Map inherits it rather than causing it: the 2 blocks between the control and the Map are the
  // Map's own two Vec headers, and that is the part this container could be blamed for.
  //
  // WHO OWNS THE 200: the llvm backend's drop of a struct LOCAL whose fields are owning Vecs - the
  // counterpart of what 7a4e1168 fixed for a bare Vec local. Nothing on main pins it today: the
  // field-store tests (leak_field_store, leak_outer_store, leak_elem_copy) cover the store rule, and
  // their notes name "the local's own free" as a different rule from theirs. This control is the
  // first test that pins that path, which is why the number is written here rather than assumed.
  // THIS PIN RECORDS CURRENT BEHAVIOUR AND IS NOT AN ACCEPTANCE OF IT: when that drop lands, this
  // goes to 0 and the assertion below should be tightened to 0 in the same commit. Until then the pin
  // must not grow, and the Map may never cost more than the struct it is built on.
  assert.ok(perBlocks <= ctrlBlocks + 10,
    `the Map leaks ${perBlocks} blocks per iteration against the control's ${ctrlBlocks}: the container is adding a leak of its own on top of the Vec<string> one`);
  // A PIN, NOT A CEILING. The prediction for this row is 206 -> 6 -> 0: 6 when the struct-local drop
  // lands (the Map's own two Vec headers), 0 when the struct-field drop lands under it. A ceiling of
  // 206 would let every one of those movements pass without a word, which is the opposite of what
  // this row is for. So the number is pinned to the stage it is at, and the stage after it is named
  // here so the person who sees this go red knows which commit to expect.
  const STAGE_BLOCKS = 206;   // next: 6 (struct-local drop), then 0 (struct-field drop)
  assert.equal(perBlocks, STAGE_BLOCKS,
    `the Map leaks ${perBlocks} blocks per iteration and this stage pins ${STAGE_BLOCKS}. If it fell, the ` +
    'drop landed: move STAGE_BLOCKS and the number beside it in this comment in the same commit. If it ' +
    'rose, the container is adding a leak of its own.');
  // The bytes are the same defect counted differently, and a blocks-only pin lets the byte figure
  // drift on its own - a change that holds the same number of blocks while each one gets bigger is
  // exactly the kind of movement this row should catch. Pinned to the stage it is at, like the blocks,
  // and moved in the same commit that lands a drop.
  const STAGE_BYTES = 2908;   // next: measured again when the blocks move; it falls with them
  assert.equal(perBytes, STAGE_BYTES,
    `the Map leaks ${perBytes} B per iteration and this stage pins ${STAGE_BYTES}. The byte figure ` +
    'moves with the block figure; when a drop lands, measure both and move both.');
});
