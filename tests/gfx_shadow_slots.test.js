// The shadow cache: what it costs on a screen with more than one card size, and what it must not get wrong.
//
// gfx::shadow_round_rect caches a blurred mask per shadow. It held ONE geometry, so a screen drawing ten
// cards in three sizes rebuilt the gaussian for every card whose geometry differed from the card drawn
// before it - and the app's own five-layer stack was cheaper than the primitive meant to replace it.
//
// Two kinds of assertion, and they are not the same kind:
//
//   the cost    bench/draw/shadowslots.ruu draws the same ten cards twice on one canvas: once as the
//               app's translucent stack, once as ten shadow_round_rect calls, min of five frames each.
//               The primitive must not be the slower of the two. This is the case that was red on main
//               before the cache held more than one key: 149 ms against the stack's 21.
//
//   the pixels  tests/gfx/shadow_slots/main.ruu draws shapes in two orders and compares checksums.
//               Nothing overlaps, so order cannot matter, and a cache that keeps the wrong key - a
//               colour dropped, a slot's stored width left over from its previous tenant - changes the
//               pixels and fails here. These were green before the change too: they are guards on the
//               wider cache, not the proof it was needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-shadow-slots-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const ZIG = zig();

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

function build(entry, out, caps) {
  const args = [ruu, 'build', join(root, entry), '--backend=llvm',
    `--module-root=${join(root, 'engine/gpu')}`, ...caps.map((c) => `--cap=${c}`),
    `--link=${shim()}`, `--out=${out}`];
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, `the ${entry} build:\n${r.stdout}\n${r.stderr}`);
  return join(out, 'program');
}

function run(bin, env) {
  const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 300000, cwd: dir, env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400', ...env } });
  assert.equal(r.status, 0, `the program ran:\n${r.stdout}\n${r.stderr}`);
  return (r.stdout ?? '') + (r.stderr ?? '');
}

function field(out, name) {
  const m = new RegExp(`${name}=(-?\\d+)`).exec(out);
  assert.ok(m, `the program printed ${name}: ${out}`);
  return Number(m[1]);
}

test('ten cards in three sizes: the primitive is not slower than the stack it replaces', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const bin = build('bench/draw/shadowslots.ruu', join(dir, 'slots'), ['args', 'env']);
  const out = run(bin, { ORDER: 'grid' });
  const stack = field(out, 'stack_ms');
  const prim = field(out, 'prim_ms');
  // The margin is not tight because it does not need to be: on the tree this was written for the two
  // numbers were 149 and 21, and on the tree after it they are 2 and 21. A threshold anywhere between
  // fails the first and passes the second, and the printed pair is the measurement either way.
  assert.ok(prim <= stack,
    `ten cards, three sizes, min of five frames: the primitive is ${prim} ms against the stack's ${stack} ms\n${out}`);
});

test('the cache keeps the right key: order does not change the pixels, and colour is part of the key', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const bin = build('tests/gfx/shadow_slots/main.ruu', join(dir, 'key'), ['args']);
  const out = run(bin, {});
  assert.equal(field(out, 'ten_fwd'), field(out, 'ten_rev'), `ten cards, three sizes, forward against backward:\n${out}`);
  assert.equal(field(out, 'five_fwd'), field(out, 'five_rev'), `five distinct geometries through four slots, forward against backward:\n${out}`);
  assert.equal(field(out, 'col_fwd'), field(out, 'col_rev'), `five colours, forward against backward:\n${out}`);
  // The edge case is a PIN, not a pair, and that is on purpose: five shapes running off the four edges of
  // the canvas have no order-free twin to compare against. 2886495795 is what this canvas printed on the
  // one-slot tree before the draw loop was rewritten, so a change to the clip shows up as a different
  // number. A change to the MASK legitimately moves it; when that happens the pin moves with it, after
  // the crops have been looked at - the number is not the standard, it is the tripwire.
  assert.equal(field(out, 'edge'), 2886495795, `five shadows running off the edges of the canvas:\n${out}`);
  assert.notEqual(field(out, 'col_fwd'), field(out, 'col_same'), `five colours against five cards in one colour: the same checksum would mean colour is not in the key:\n${out}`);
});
