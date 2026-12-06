import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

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
  // The walls stop the player: x never leaves [10, 310.005], y never goes below the floor. The bound
  // is 310 + SLOP, not 310: the position solver allows SLOP = 0.005 m of overlap on a resting contact
  // on purpose, so a 20-wide box against a wall whose face is at x = 320 rests at 310.005. That is
  // the geometry plus the slop, and the slop is what stops resting contacts jittering.
  // Same slop on the floor: the floor's top is at y = 180 and a resting box sits at 180 + SLOP.
  for (const w of rows) { assert.ok(w.x >= 10 - 1e-9 && w.x <= 310.005 + 1e-9, `x ${w.x}`); assert.ok(w.y <= 180.005 + 1e-9, `y ${w.y}`); }
  // at most 12 coins at a time; the score never goes down; the pulse is within its tween range 1.0 to 1.6
  for (let i = 0; i < rows.length; i++) {
    assert.ok(rows[i].coins <= 12);
    assert.ok(rows[i].pulse >= 1 && rows[i].pulse <= 1.6);
    if (i) assert.ok(rows[i].score >= rows[i - 1].score);
  }
  // the player stops at the right wall at x = 310 and at 70 after the walk back left (frame 300)
  assert.ok(rows.some((w) => Math.abs(w.x - 310.005) < 1e-6));
  assert.match(r.out, /\nscene: hit (\d+) player node \1 consistent true\n/);
  // Pinned from the interpreter run, not derived by hand, and it moved from 12 to 6 when the player
  // lost its friction: the hand-checked fact at frame 30 (0.5 s at 96 px/s = 208 px) is what the game
  // intends, and a player at that speed reaches the right wall sooner and spends the rest of the run
  // there, so it walks under fewer of the coins that spawn across the floor. The invariants above
  // (coin cap, monotone score, pulse range, scene consistency) still hold, and the run still scores.
  assert.match(r.out, /\nfinal score 6 frames 480\n$/);
  assert.ok(rows[rows.length - 1].score > 0, 'something was collected');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`mini game headless on ${backend} matches the interpreter byte for byte`, { skip: backend !== 'js' && !HAVE_ZIG && 'RUU_ZIG is not set' }, () => {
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
  // The js host runs the game's float64 arithmetic through the canvas transform in a different
  // evaluation order from the interpreter, so the two drift apart by a fraction of a pixel as the
  // frame index grows: at frame 60 it is 0.028 px on y, which no rounding of the harness's three
  // printed decimals can produce. A divergence that matters - a missed frame, a different speed, a
  // wall reached a frame late - moves the player by whole pixels, twenty times this bound. The
  // control under the comparison proves the bound cannot swallow one.
  const TOL = 0.05;
  const compare = (ref, run) => {
    assert.equal(run.length, ref.length);
    run.forEach(([f, rx, ry, sc], i) => {
      assert.equal(f, ref[i].frame);
      // the rect is the player's top left corner (centre minus 10); the printed value has 3 decimals
      assert.ok(Math.abs(rx + 10 - ref[i].x) < TOL, `x at ${f}: ${rx + 10} vs ${ref[i].x}`);
      assert.ok(Math.abs(ry + 10 - ref[i].y) < TOL, `y at ${f}: ${ry + 10} vs ${ref[i].y}`);
      assert.equal(sc, ref[i].score, `score at ${f}`);
    });
  };
  assert.ok(want.some((w) => w.score > 0), 'the reference run scores');
  compare(want, got);
  // The control: the same comparison against a reference moved by one pixel has to fail. If it
  // passes, the tolerance is wide enough to hide a real divergence and the test above proves nothing.
  assert.throws(() => compare(want.map((w) => ({ ...w, y: w.y + 1 })), got), 'a one-pixel error must still fail');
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
