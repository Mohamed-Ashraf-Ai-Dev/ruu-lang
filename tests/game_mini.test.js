import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// The headless mini game (examples/game/mini_game_headless.ruu, logic in mini_core.ruu): scene,
// collide, physics, particles and tween driven by a fake clock and scripted input. The
// interpreter is the oracle. The checks below are facts worked out by hand, plus byte equality
// of the js, llvm and wasm builds with the interpreter. The full log is not hand-verified.
const dir = tmp();
test.after(() => clean(dir));
const F = join(ROOT, 'examples', 'game', 'mini_game_headless.ruu');

function parse(out) {
  return out.trim().split('\n').filter((l) => l.startsWith('frame ')).map((l) => {
    const m = l.match(/^frame (\d+) player (\S+),(\S+) coins (\d+) score (\d+) particles (\d+) pulse (\S+)$/);
    assert.ok(m, l);
    return { frame: +m[1], x: +m[2], y: +m[3], coins: +m[4], score: +m[5], particles: +m[6], pulse: +m[7] };
  });
}

test('mini game headless: hand-checked facts (interpreter)', () => {
  const r = interp(F);
  assert.equal(r.status, 0, r.err);
  const rows = parse(r.out);
  assert.equal(rows.length, 16);
  // 30 frames at stick 0.8 is 0.5 s at 96 px/s from x = 160: 208, standing on the floor (y = 180).
  assert.ok(Math.abs(rows[0].x - 208) < 1e-9);
  assert.equal(rows[0].y, 180);
  // The walls stop the player, and the allowance is the solver's own SLOP read out of physics.ruu
  // rather than typed here. This used to assert that the player rests at exactly 310.005, on the
  // theory that the position solver leaves SLOP = 0.005 m of overlap in a resting contact. Measured
  // with a body pinned in a corner for 480 frames, that theory is wrong in both directions: a resting
  // contact converges to NO penetration (x 310.0 against a face at 320, y 170.0 on a floor top at
  // 180), and the 0.005 shows up while a contact is being made or while the body moves along it. The
  // old assertion therefore pinned a transient as if it were the resting state, and would fail on any
  // tree that made the contact better. What must hold instead is the invariant, in three clauses:
  // the last frame rests within the allowance, EVERY frame is within it, and no frame is past a face.
  // The middle clause is the one a resting-state assertion cannot see, and the penetration lives
  // exactly there, so a real regression shows up as that number moving.
  const SLOP = (() => {
    const src = readFileSync(join(ROOT, 'compiler', 'stdruu', 'physics.ruu'), 'utf8');
    const m = src.match(/pub const SLOP: float64 = ([0-9.eE+-]+);/);
    assert.ok(m, 'physics.ruu must declare SLOP; the allowance is read from it, not typed here');
    return +m[1];
  })();
  const maxX = Math.max(...rows.map((w) => w.x));
  const maxY = Math.max(...rows.map((w) => w.y));
  const maxPen = Math.max(0, maxX - 310, maxY - 180);
  // The last row is the end of the scripted walk, not a resting pose: the player is at rest vertically
  // and free horizontally there. So the three names below each match the frame they read - final for the
  // last row, wall stop for the maximum x, max penetration for the worst frame - and none of them claims
  // the player comes to rest against the wall, which it does not.
  const last = rows[rows.length - 1];
  // FEPS is a RELATIVE float tolerance, not a physics number: it absorbs accumulated double error
  // (2e-14 measured against a 5e-3 allowance) and it must never be read as permission to penetrate
  // further. Written as a factor so the allowance itself stays the only quantity with units.
  const FEPS = 1e-9;
  for (const w of rows) { assert.ok(w.x >= 10 * (1 - FEPS), `x ${w.x} left of the left wall`); }
  assert.ok(last.x <= 310 * (1 + FEPS) && last.y <= 180 * (1 + FEPS), `final x ${last.x} y ${last.y}`);
  // This clause sits EXACTLY on its bar with zero headroom: the measured maximum penetration over the
  // run is the allowance itself (0.00500000000000002 against 0.005), because the solver achieves its
  // own SLOP and no more. So it does not measure degradation, it measures the contract, and any change
  // in either direction reddens it. A red here therefore means one of two things, and the printed line
  // is what tells them apart: the penetration grew past the contract, or the contract moved and the
  // number is now a different physics. Read the numbers before assuming a regression.
  assert.ok(maxPen <= SLOP * (1 + FEPS), `max penetration ${maxPen} over the run exceeds the solver's allowance ${SLOP}`);
  assert.ok(rows.every((w) => w.x <= 320 * (1 + FEPS) && w.y <= 190 * (1 + FEPS)), 'no frame past a face');
  console.log(`mini walls: final x ${last.x} final y ${last.y} wall stop ${maxX} max penetration ${maxPen} allowance ${SLOP}`);
  // at most 12 coins at a time; the score never goes down; the pulse is within its tween range 1.0 to 1.6
  for (let i = 0; i < rows.length; i++) {
    assert.ok(rows[i].coins <= 12);
    assert.ok(rows[i].pulse >= 1 && rows[i].pulse <= 1.6);
    if (i) assert.ok(rows[i].score >= rows[i - 1].score);
  }
  // the player stops at the right wall and at 70 after the walk back left (frame 300). The wall stop
  // is asserted above against the solver's allowance; this one is the fact that it got there at all.
  assert.ok(rows.some((w) => Math.abs(w.x - 310) <= SLOP), 'the player must reach the right wall');
  assert.match(r.out, /\nscene: hit (\d+) player node \1 consistent true\n/);
  // The final score is deliberately NOT pinned to a number. It was pinned from an interpreter run,
  // never derived by hand, and it has moved with every physics change that touches contacts:
  //   12 -> 6   when the player lost its friction,
  //   7         at 95e4039b (the 2D rigid-body engine),
  //   6 -> 8    at d6057ecb (adaptive velocity iterations per island).
  // A number that is re-pinned whenever it moves records the last thing the engine did, it does not
  // check the game. What must hold for any working run is asserted instead: something is collected,
  // the score never goes down (the loop above), and it cannot exceed the number of coins the game
  // ever spawns: one at each frame with frame % 20 == 1 while fewer than 12 exist (mini_core.ruu),
  // which is at most 24 over 480 frames. The js, llvm and wasm builds are checked below to print
  // exactly what the interpreter prints, final line included.
  const finalLine = r.out.match(/\nfinal score (\d+) frames (\d+)\n$/);
  assert.ok(finalLine, 'the run must end with a "final score N frames M" line');
  assert.equal(+finalLine[2], 480);
  assert.equal(+finalLine[1], rows[rows.length - 1].score, 'the final line agrees with the last frame row');
  assert.ok(+finalLine[1] <= 24, `score ${finalLine[1]} is more than the game ever spawns (24)`);
  assert.ok(rows[rows.length - 1].score > 0, 'something was collected');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`mini game headless on ${backend} matches the interpreter byte for byte`, { skip: backend !== 'js' && skipWithoutZig() }, () => {
    const want = interp(F);
    assert.equal(want.status, 0, want.err);
    const got = built(F, backend, dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}

// mini_game.ruu (canvas and gamepad) on the js backend in node: real ui, canvas and js hosts, a
// FAKE canvas that records calls, a fake clock (frame f at f * 1000/60 ms) and a scripted pad
// (tests/game/mini_harness.mjs). It checks that the frame loop re-requests itself, that input
// reaches the game, and that what is drawn follows the headless run. It checks no pixels.
const outDir = () => {
  const out = join(dir, 'mini_game');
  if (!existsSync(join(out, 'program.mjs'))) {
    const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', `--out=${out}`, join(ROOT, 'examples', 'game', 'mini_game.ruu')], { encoding: 'utf8', timeout: 120000, cwd: ROOT });
    assert.equal(b.status, 0, b.stderr);
  }
  return out;
};
test('mini_game.ruu in node with a fake canvas, clock and gamepad follows the headless run', () => {
  const want = parse(interp(F).out);
  const out = outDir();
  const r = spawnSync(process.execPath, [join(ROOT, 'tests', 'game', 'mini_harness.mjs'), out], { encoding: 'utf8', timeout: 120000, cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/ERR|no frame callback/.test(r.stdout), r.stdout);
  const lines = r.stdout.trim().split('\n');
  const tail = lines[lines.length - 1].match(/^frames 480 draws (\d+) pending yes canvases 1$/);
  assert.ok(tail, lines[lines.length - 1]);
  assert.ok(+tail[1] > 480 * 4, 'every frame draws the background, floor, player and score, plus coins');
  const got = lines.filter((l) => l.startsWith('frame ')).map((l) => l.match(/^frame (\d+) rect (\S+) (\S+) score (\d+)$/).slice(1).map(Number));
  assert.equal(got.length, want.length);
  assert.ok(want.some((w) => w.score > 0), 'the reference run scores');
  got.forEach(([f, rx, ry, sc], i) => {
    assert.equal(f, want[i].frame);
    // the rect is the player's top left corner (centre minus 10); the printed value has 3 decimals
    assert.ok(Math.abs(rx + 10 - want[i].x) < 0.01, `x at ${f}: ${rx + 10} vs ${want[i].x}`);
    assert.ok(Math.abs(ry + 10 - want[i].y) < 0.01, `y at ${f}: ${ry + 10} vs ${want[i].y}`);
    assert.equal(sc, want[i].score, `score at ${f}`);
  });
});

// A stalled frame (the tab was in the background for 5 s): the frame time is clamped to 0.05 s, so
// the player moves at most 0.05 s worth at that frame instead of hitting the wall.
test('mini_game.ruu: a 5 s clock jump at frame 31 is clamped to 0.05 s', () => {
  const run = (env) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'tests', 'game', 'mini_harness.mjs'), outDir()], { encoding: 'utf8', timeout: 120000, cwd: ROOT, env: { ...process.env, ...env } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n').filter((l) => l.startsWith('frame ')).map((l) => l.match(/^frame (\d+) rect (\S+) (\S+) score (\d+)$/).slice(1).map(Number));
  };
  const base = run({});
  const stalled = run({ STALL_AT: '31', STALL_MS: '5000' });
  const at = (rows, f) => rows.find((r) => r[0] === f);
  // frame 60: 29 normal frames at 0.8 * 120 px/s; the stalled one adds (0.05 - 1/60) * 96 = 3.2 px
  const d = at(stalled, 60)[1] - at(base, 60)[1];
  assert.ok(d > 2.5 && d < 4, `moved ${d} px more`);
  assert.ok(at(stalled, 60)[1] < 290, 'not thrown against the wall');
});
