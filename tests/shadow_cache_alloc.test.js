// A shadow rebuild allocates nothing: the site table at two iteration counts, on the shadow probe.
//
// gfx::shadow_round_rect caches a few shadows, keyed on the five numbers that decide their pixels. Six
// cards of different sizes are one more than the cache holds, so the cache alternates and every card
// rebuilds on every frame. That is a deliberate time cost and it must not be a memory cost: the
// silhouette, the horizontal scratch and the blurred result are module buffers that grow once and are
// refilled in place. The probe's card count must stay one greater than the cache's slot count, or it
// stops rebuilding and this test stops measuring anything.
//
// Before the fix each rebuild allocated all three (plus the kernel tables) and the process grew by
// about 4.9 MB a frame: tests/kit/text_default/shadow_repro.ruu at 200 frames was 20,008 KB with one
// card and 1,006,836 KB with two. This test is the assertion behind "refilled in place": it counts
// allocations at 6 and at 12 frames and requires the per-frame rate to be zero, so a rebuild that
// allocates again - by any route, including a returned buffer - fails it by name and by number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-shadow-alloc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}

const ZIG = zig();
const N = 6;

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

// build <iters>: the same probe with the frame count baked, so the two runs differ in one constant
// and in nothing else.
function build(iters, out) {
  const src = join(dir, `shadow${iters}.ruu`);
  const text = readFileSync(join(root, 'tests/kit/text_default/shadow_repro.ruu'), 'utf8');
  assert.match(text, /var ITERS: int64 = 1;/, 'the iteration count line is in the probe, once');
  assert.match(text, /var NCARDS: int64 = 6;/, 'the probe draws six cards, one more than the cache holds: the case that rebuilds every frame');
  writeFileSync(src, text.replace('var ITERS: int64 = 1;', `var ITERS: int64 = ${iters};`));
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    '--cap=env', `--link=${shim()}`, `--out=${out}`], {
    encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG, RUU_SITE_INSTR: '1' },
  });
  assert.equal(r.status, 0, `the ${iters}-frame build:\n${r.stdout}\n${r.stderr}`);
  return join(out, 'program');
}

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
  const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 300000, cwd: dir, env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' } });
  assert.equal(r.status, 0, `the program ran:\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
}

test('a shadow rebuild allocates nothing: the site table at two frame counts', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const bin1 = build(N, join(dir, 'a'));
  const bin2 = build(N * 2, join(dir, 'b'));
  const out1 = run(bin1);
  const out2 = run(bin2);

  // It drew, on both runs, with all six cards: zero allocations would otherwise be the zero of a probe
  // that drew nothing.
  assert.match(out1, new RegExp(`^frames ${N} cards 6$`, 'm'), out1);
  assert.match(out2, new RegExp(`^frames ${N * 2} cards 6$`, 'm'), out2);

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
    if (d > 0) perFrame.push([id, d]);
  }
  // The shadow path contributes none of these. The draw loop keeps two of its own, sites 5 and 16 at
  // two a frame, which are there with one card as well and are not this patch's subject; the bound is
  // what is left when the shadow's 1,876,516 a frame are gone. A rebuild that allocates anything
  // again - by any route, including a buffer returned from a function - breaks the bound by six
  // orders of magnitude, so it does not need a tight threshold to be caught.
  const totalPerFrame = perFrame.reduce((a, p) => a + p[1], 0);
  const detail = perFrame.map((p) => `site ${p[0]} ${p[1].toFixed(3)} a frame`).join('\n');
  assert.ok(totalPerFrame <= 4, `a shadow rebuild allocates nothing (per frame: ${totalPerFrame}):\n${detail}`);
  for (const p of perFrame) assert.ok(p[1] <= 2, `site ${p[0]} is not the shadow path, so it cannot exceed the draw loop's two a frame (${p[1]}):\n${detail}`);
});
