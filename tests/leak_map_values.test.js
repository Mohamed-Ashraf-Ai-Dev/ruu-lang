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
// The last three lines are a DIFFERENT CONTAINER: colls::map_add and colls::map_update take a
// collections::Map (the builtin ordered map, string keys and int64 values), not the map::Map<K, V> the
// four lines above measure. They landed after this pin was written, so they are pinned here too, on
// their own numbers - about one block and four hundred bytes an entry, not the forty bytes above.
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
const distinct = join(root, 'tests/leak-map-values/map_distinct.ruu');
// The two entry points that landed after the put pin, on the collections::Map the colls idioms take -
// NOT the map::Map<K, V> above, so their per-entry number is their own and is asserted on its own terms.
const addDistinct = join(root, 'tests/leak-map-values/map_add_distinct.ruu');
const updateDistinct = join(root, 'tests/leak-map-values/map_update_distinct.ruu');
const updateClosure = join(root, 'tests/leak-map-values/map_update_closure.ruu');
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

test('a Map of N distinct entries costs one block and about forty bytes per entry, repeated puts on one key cost a constant, and the colls idioms that land entries cost one block too', () => {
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
  const dis100 = perIteration(so, distinct, 100);
  const dis1000 = perIteration(so, distinct, 1000);
  const add100 = perIteration(so, addDistinct, 100);
  const add1000 = perIteration(so, addDistinct, 1000);
  const upd100 = perIteration(so, updateDistinct, 100);
  const upd1000 = perIteration(so, updateDistinct, 1000);
  const clo100 = perIteration(so, updateClosure, 100);
  const clo1000 = perIteration(so, updateClosure, 1000);
  console.log(`# map owned values: ${map.blocks.toFixed(2)} blocks and ${map.bytes.toFixed(2)} B per fill (100 keys + 100 values)`);
  console.log(`# forwarding control, no container: ${ctrl.blocks.toFixed(2)} blocks and ${ctrl.bytes.toFixed(2)} B per fill`);
  console.log(`# struct of two Vec<string> control: ${struct.blocks.toFixed(2)} blocks per fill`);
  console.log(`# map, one key put N times (the map holds ONE entry): ${lit100.blocks.toFixed(2)} blocks per fill at 100 puts, ${lit1000.blocks.toFixed(2)} at 1000`);
  console.log(`# map of N distinct entries: ${dis100.blocks.toFixed(2)} blocks / ${dis100.bytes.toFixed(2)} B per fill at 100, ${dis1000.blocks.toFixed(2)} blocks / ${dis1000.bytes.toFixed(2)} B at 1000`);
  console.log(`# colls::map_add, collections::Map: ${(add100.blocks / 100).toFixed(4)} blocks / ${(add100.bytes / 100).toFixed(1)} B per entry at 100, ${(add1000.blocks / 1000).toFixed(4)} / ${(add1000.bytes / 1000).toFixed(1)} at 1000`);
  console.log(`# colls::map_update, named function: ${(upd100.blocks / 100).toFixed(4)} blocks / ${(upd100.bytes / 100).toFixed(1)} B per entry at 100, ${(upd1000.blocks / 1000).toFixed(4)} / ${(upd1000.bytes / 1000).toFixed(1)} at 1000`);
  console.log(`# colls::map_update, inline closure: ${(clo100.blocks / 100).toFixed(4)} blocks / ${(clo100.bytes / 100).toFixed(1)} B per entry at 100, ${(clo1000.blocks / 1000).toFixed(4)} / ${(clo1000.bytes / 1000).toFixed(1)} at 1000`);

  // The two language controls. If either reads above zero the Map's number below is not the Map's.
  assert.equal(ctrl.blocks, 0,
    `the by-value forwarding control leaks ${ctrl.blocks.toFixed(2)} blocks per fill: a language regression, and the Map inherits it`);
  assert.equal(struct.blocks, 0,
    `the struct-of-two-Vecs control leaks ${struct.blocks.toFixed(2)} blocks per fill: the field drop the Map relies on has regressed`);

  // PUTS ON ONE KEY: the map holds a single entry at both counts, so the table never grows and the cost
  // must be a constant. This is NOT the N-entries claim - that is the distinct-keys pair below - and it
  // said so wrongly until 25 Dec, when the fixture was read and found to put the same key every time.
  assert.ok(lit1000.blocks <= lit100.blocks + 12,
    `repeated puts on one key cost ${lit100.blocks.toFixed(2)} blocks per fill at 100 puts and ${lit1000.blocks.toFixed(2)} at 1000: a put on an existing key is accumulating instead of reusing the entry`);
  assert.ok(lit100.blocks <= 12,
    `repeated puts on one key cost ${lit100.blocks.toFixed(2)} blocks per fill at 100 puts with no owned argument: the single entry's buffer should be a constant in the low tens`);

  // THE ROW'S CLAIM, ON N DISTINCT ENTRIES: a map of N entries costs N and not more. One block per
  // entry is the owned key handed to put (the language's row); what must not happen is a second block
  // per entry, or a table that grows by a fixed number of blocks per entry. Ten times the entries must
  // therefore cost about ten times the blocks and about ten times the bytes - linear, not superlinear.
  const perEntryBlocks = dis1000.blocks / 1000;
  const perEntryBytes = dis1000.bytes / 1000;
  assert.ok(perEntryBlocks <= 1.25,
    `a map of 1000 distinct entries costs ${dis1000.blocks.toFixed(2)} blocks per fill, ${perEntryBlocks.toFixed(2)} per entry: more than the one block the owned key already costs`);
  assert.ok(perEntryBytes >= 8,
    `a map of 1000 distinct entries costs ${perEntryBytes.toFixed(2)} B per entry, which is too little to hold 1000 entries: the fixture is not inserting what it claims`);
  assert.ok(perEntryBytes <= 64,
    `a map of 1000 distinct entries costs ${perEntryBytes.toFixed(2)} B per entry: a map that copies each key and value it is given would read this high`);
  assert.ok(dis1000.blocks <= dis100.blocks * 12,
    `100 entries cost ${dis100.blocks.toFixed(2)} blocks per fill and 1000 cost ${dis1000.blocks.toFixed(2)}: ten times the entries costing more than twelve times the blocks is a table that grows faster than its entries`);

  // THE WHOLE MAP: one block per owned argument (200 strings), plus the container's constant. Not two
  // per string, and not a block per entry on top of them.
  assert.ok(map.blocks <= 200 + lit100.blocks + 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks per fill for 200 owned strings against a container constant of ${lit100.blocks.toFixed(2)}: more than one block per owned argument`);
  assert.ok(map.blocks >= 200 - 12,
    `the Map costs ${map.blocks.toFixed(2)} blocks per fill for 200 owned strings: fewer than the strings it was given, so it is not keeping them`);
  assert.ok(map.bytes <= ctrl.bytes + lit1000.bytes + 16384,
    `the Map costs ${map.bytes.toFixed(2)} B per fill: more than the arguments it was given plus its own buffers`);

  // THE TWO ENTRY POINTS THAT LANDED AFTER THIS PIN, measured through the same counter. They take a
  // collections::Map - the builtin ordered map, string keys and int64 values - not map::Map<K, V>, so
  // this is a different container's per-entry cost and it is NOT the 38.9 B/entry above. What is
  // asserted is the same shape: one block per entry (the owned key handed to the call, the language's
  // row), linear in N, and no second block per entry from the container.
  for (const [label, m100, m1000] of [['colls::map_add', add100, add1000], ['colls::map_update with a named function', upd100, upd1000]]) {
    const perEntry100 = m100.blocks / 100;
    const perEntry1000 = m1000.blocks / 1000;
    assert.ok(perEntry100 <= 1.05,
      `${label} costs ${perEntry100.toFixed(4)} blocks per entry at 100 entries: more than the one block the owned key already costs`);
    assert.ok(perEntry1000 <= 1.05,
      `${label} costs ${perEntry1000.toFixed(4)} blocks per entry at 1000 entries: more than the one block the owned key already costs`);
    const bytes100 = m100.bytes / 100;
    const bytes1000 = m1000.bytes / 1000;
    assert.ok(bytes100 >= 128 && bytes100 <= 640,
      `${label} costs ${bytes100.toFixed(1)} B per entry at 100 entries, outside the 128-640 B an entry of this map occupies: the fixture is not inserting what it claims, or the container is copying each entry`);
    assert.ok(bytes1000 >= 128 && bytes1000 <= 640,
      `${label} costs ${bytes1000.toFixed(1)} B per entry at 1000 entries, outside the 128-640 B an entry of this map occupies`);
  }
  // The inline closure allocates a closure value per call, and the counter reads one extra block per
  // entry at 100 and 500 against the named-function form (2.0003 against 1.0003 at 100). Pinned as a
  // ceiling of two blocks per entry rather than as the container's one, so that difference stays
  // visible: it is the call site's cost, not the map's.
  for (const [n, m] of [[100, clo100], [1000, clo1000]]) {
    const perEntry = m.blocks / n;
    assert.ok(perEntry <= 2.05,
      `colls::map_update with an inline closure costs ${perEntry.toFixed(4)} blocks per entry at ${n} entries: more than the closure value plus the owned key`);
  }
  assert.ok(add1000.blocks <= add100.blocks * 12,
    `colls::map_add costs ${add100.blocks.toFixed(2)} blocks per fill at 100 entries and ${add1000.blocks.toFixed(2)} at 1000: ten times the entries costing more than twelve times the blocks is a container that grows faster than its entries`);
});
