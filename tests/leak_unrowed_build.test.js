// EVERY FIXTURE NO ROW NAMES IS COMPILED ON EVERY PULL REQUEST.
//
// The leak gate's census (tools/leak-gate.mjs) says, for every .ruu in the leak corpus, either "a row
// measures this" or "here is what this program is, why a row would measure nothing new, and which file
// runs it". The second half of that sentence is what this file is: when it was measured, sixteen of
// the nineteen controls in examples/leak were named by their allowlist line and by nothing else in the
// tree - no row, no test, no tool, no workflow - so a fixture could stop compiling and every gate over
// it would stay green. A fixture nothing builds cannot rot visibly; it rots silently.
//
// PREDICTION, WRITTEN BEFORE THE FIRST RUN AND LEFT HERE: all 21 build on llvm on 1f1aa1c9. They were
// compiled by hand on that tree first, rc=0 for every one, 19 s for the 18 in examples/leak with a
// warm cache. What this test buys is not today's green; it is the red on the day one of them stops.
//
// THE LIST IS STATIC ON PURPOSE. The gate checks that each allowlist entry names a runner AND that the
// runner mentions the fixture, which a list computed at run time cannot satisfy - a dynamic sweep
// mentions nothing, so every entry would read as a runner that never names its file. So the files are
// written out here, and the first test holds the list to the tree in both directions: a fixture added
// with no row and no line here reds, and a line here whose file is gone, or has since got a row, reds
// too. The two lists - this one and UNROWED_OK - are held to the same tree from opposite sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from '../tools/leak/shapes.mjs';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(tmpdir(), 'ruu-unrowed-build-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// The controls in examples/leak. Each is named in tools/leak-gate.mjs's UNROWED_OK with what it is and
// why a row would measure nothing new; this list is only the claim that each one still compiles.
const CONTROLS = [
  'absence_indexed_callee.ruu',
  'absence_method_receiver.ruu',
  // Two of these have a test of their own that builds them (bytesescape in tests/leak_bytes_scope,
  // leakretain in tests/leak_zero). They are here as well because this is the sweep, and a sweep that
  // skipped the files it remembered being covered elsewhere would be the same memory this file exists
  // to stop depending on. Two extra builds is the cost.
  'bytesescape.ruu',
  'element_clone_big.ruu',
  'field_vec_empty_control.ruu',
  'fn_field_call_string_arg_direct.ruu',
  'leakretain.ruu',
  'slg_m1.ruu',
  'slg_m1b.ruu',
  'slg_m2b.ruu',
  'slg_m2p.ruu',
  'slg_m3.ruu',
  'slg_m4.ruu',
  'slg_m5.ruu',
  'struct_local_flat.ruu',
  'struct_local_global.ruu',
  'struct_local_loop.ruu',
  'struct_local_prim.ruu',
  'struct_passthrough_readback.ruu',
].map((f) => `examples/leak/${f}`);

// The two programs the three-point numbers in tools/leak/MEASUREMENTS.md were read from. They are not
// in the census's file set - no row names them - and this is what keeps them compiled.
const RECORDS = [
  'tools/leak/fixtures/three_point_escaping.ruu',
  'tools/leak/fixtures/three_point_nonescaping.ruu',
];

const UNROWED = [...CONTROLS, ...RECORDS];

test('the list is every fixture no row names', () => {
  const rowed = new Set(SHAPES.filter((s) => s.src).map((s) => s.src));
  const derived = [
    ...readdirSync(join(root, 'examples/leak')).filter((f) => f.endsWith('.ruu')).map((f) => `examples/leak/${f}`),
    ...readdirSync(join(root, 'tools/leak/fixtures')).filter((f) => f.endsWith('.ruu')).map((f) => `tools/leak/fixtures/${f}`),
  ].filter((f) => !rowed.has(f)).sort();
  assert.deepEqual([...UNROWED].sort(), derived,
    'this list and the tree have parted: a fixture with no row and no line here is never built by anything, and a line here whose file is gone or has since got a row is a claim about a file that is not there');
});

for (const f of UNROWED) {
  test(`builds ${f}`, { skip: !ZIG && 'Zig unavailable' }, () => {
    const dir = join(out, f.replace(/[^a-z0-9]+/gi, '_'));
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, f), '--backend=llvm', `--out=${dir}`], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f} did not build: ${(r.stdout + r.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  });
}
