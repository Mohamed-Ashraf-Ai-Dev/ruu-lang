// The frame loop allocates nothing: the site table, at two iteration counts, on one binary.
//
// This is the test for the milestone the frame-loop work was done for, and it is written the way
// that milestone is defined rather than as a proxy for it. The instrument counts every allocation
// the runtime makes, per site, and prints the table at exit. Two runs of the same program at two
// iteration counts differ by exactly the allocations the loop made in between, so the per-iteration
// number is (total at 2N - total at N) / N and it has no opinion in it: either the loop allocated
// or it did not.
//
// Why this program and not the app: examples/masrofy/memprobe.ruu draws a whole screen, so its
// table mixes the language's allocations with the app's own label formatting. This one draws the
// same four things and nothing else (tests/frame_alloc/main.ruu), so a site here is a site in the
// language. The app's own per-frame allocations are a separate, named item.
//
// What the test refuses to accept as a pass:
//   - a build that printed no table, or a table with lost > 0: an instrument that dropped inserts
//     would report a small number for a large one, which is the defect this file exists to catch.
//   - a run whose memo counters show no hits: a loop that does no work also allocates nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-frame-alloc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// zig is the assembler and linker of the llvm backend. Without it this test cannot run, and it says
// so rather than passing: a green tick from a test that never built anything is worse than a skip.
function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}

const ZIG = zig();
const N = 60;

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

// build <iters> <outdir>: the same program with ITERS baked, so the two runs differ in one constant
// and in nothing else - no environment, no arguments, no second binary shape.
function build(iters, out) {
  const src = join(dir, `main${iters}.ruu`);
  const text = readFileSync(join(root, 'tests/frame_alloc/main.ruu'), 'utf8');
  assert.match(text, /var ITERS: int64 = 100;/, 'the iteration count line is in the program, once');
  writeFileSync(src, text.replace('var ITERS: int64 = 100;', `var ITERS: int64 = ${iters};`));
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'tests/fonts')}`,
    `--module-root=${join(root, 'engine/gpu')}`,
    '--cap=env', `--link=${shim()}`, `--out=${out}`], {
    encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG, RUU_SITE_INSTR: '1' },
  });
  assert.equal(r.status, 0, `the ${iters}-iteration build:\n${r.stdout}\n${r.stderr}`);
  return join(out, 'program');
}

// The table, from the first dump only: the probe asks for one, and the instrument's destructor
// prints a second at exit with the same numbers. Counting both would double every site.
function table(out) {
  const sites = new Map();
  let info = null;
  for (const raw of out.split('\n')) {
    const line = raw.trim();
    const m = /^SITELIVE (\d+) total=(\d+) live=(\d+)$/.exec(line);
    if (m && !info) { sites.set(Number(m[1]), Number(m[2])); continue; }
    const s = /^SITEINSTR (lost=.*)$/.exec(line);
    if (s && !info) info = Object.fromEntries(s[1].split(' ').filter((t) => t.includes('=')).map((t) => t.split('=')));
  }
  return { sites, info };
}

function run(bin) {
  const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 300000, cwd: dir });
  assert.equal(r.status, 0, `the program ran:\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
}

test('a frame that draws text allocates nothing: the site table at two iteration counts', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const bin1 = build(N, join(dir, 'a'));
  const bin2 = build(N * 2, join(dir, 'b'));
  const out1 = run(bin1);
  const out2 = run(bin2);

  // It did the work, on both runs, and the caches answered: otherwise zero allocations would be
  // the zero of a loop that measured and drew nothing.
  assert.match(out1, new RegExp(`^frames ${N} acc \\d+$`, 'm'), out1);
  assert.match(out2, new RegExp(`^frames ${N * 2} acc \\d+$`, 'm'), out2);
  const memo1 = /memo (.*)$/m.exec(out1)[1];
  const wHits = Number(/w_hits=(\d+)/.exec(memo1)[1]);
  const rtlHits = Number(/hits=(\d+)/.exec(memo1)[1]);
  assert.ok(wHits >= N - 1, `the Latin width memo answered every iteration after the first (w_hits=${wHits}, frames=${N})`);
  assert.ok(rtlHits >= N - 1, `the RTL layout memo answered every iteration after the first (hits=${rtlHits}, frames=${N})`);

  const t1 = table(out1);
  const t2 = table(out2);
  assert.ok(t1.info, 'the first run printed a site table (a build without the instrument prints none)');
  assert.ok(t2.info, 'the second run printed a site table');
  assert.equal(t1.info.lost, '0', `the first table dropped no insert (lost=${t1.info.lost})`);
  assert.equal(t2.info.lost, '0', `the second table dropped no insert (lost=${t2.info.lost})`);
  assert.ok(t1.sites.size > 0 && t2.sites.size > 0, 'both tables have sites in them');

  const perFrame = [];
  for (const [id, total] of t2.sites) {
    const before = t1.sites.get(id);
    assert.notEqual(before, undefined, `site ${id} existed in the shorter run too, so the difference is a rate and not a first allocation`);
    const d = (total - before) / N;
    if (d > 0) perFrame.push(`site ${id} ${d.toFixed(3)} a frame`);
  }
  assert.deepEqual(perFrame, [], `the frame loop allocates nothing:\n${perFrame.join('\n')}`);
});
