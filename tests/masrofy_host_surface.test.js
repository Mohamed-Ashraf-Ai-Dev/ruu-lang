import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { hostShim } from './_shim.js';

// The surface handover, on the host, on every test run.
//
// The regeneration assertion lived only in .github/ci/regen-summary.py, which runs when someone
// dispatches the masrofy workflow - so the check existed but nothing made it run. This puts the same
// property in the host suite: fb/shim_env.c now carries a scripted wrapper (SHIM_SURF_AT hands in a
// null surface and then a window, exactly as surfaceDestroyed and surfaceChanged do), the real
// examples/masrofy runs against it, and the app's own loop regenerates for the window it was handed.
//
// The property is the one regen-summary asserts, and it is a measurement of the wrapper's own calls:
//
//   good   one window handed over, one regeneration, and the counters say surfsets 2 surfwins 1
//          (a null surface is a surface call and not a window, which is why the two differ)
//   bad    SHIM_SURF_BAD adds a generation change with no window behind it, and the app answers that one
//          window TWICE. Two regenerations with one window behind them has to be visible here.
//
// What "bad" is NOT, and this matters more than what it is: it is not a reproduction of the egl_up bump
// (removed at fa0b12d) or of the null handover that moved the generation (fixed at 50be932). Both of
// those are now held by an `if (surf)` guard on the only two writes to the counter, and this replay
// bypasses that guard on purpose. It proves the assertion can refuse a generation with no window behind
// it; it proves nothing about the real paths, and it is not a licence for the runtime to behave this
// way. The emulator run is where the real wrapper's numbers come from.
//
// The frame-window rules around a change (three frames of baseline, consecutive frame numbers, a total
// that is the sum of its parts) stay in regen-summary.py on the emulator, because they need a drive
// that draws frames. What runs here is the counter and the regeneration count, which is the part that
// was wrong.
//
// THE LIMIT OF THIS FILE, written here rather than discovered later: the wrapper is SCRIPTED. This proves
// the app's bookkeeping against a wrapper that does exactly what this file says it does - a null surface
// and then a window, or that pair plus a bump with no surface behind it. It cannot prove what a real
// SurfaceHolder delivers, and it cannot say whether Android hands over one window or two on a resume.
// That half stays on the emulator, where the numbers come from the device's own callbacks; there it is
// the confirmation of this property rather than the only witness to it. A green here means the app's
// bookkeeping is right, never that the wrapper behaved.
const tc = getBackend('llvm').available();
const shim = tc.ok ? hostShim() : null;
const skip = tc.ok
  ? (shim ? false : 'zig is not on this runner, so the host framebuffer shim cannot be built')
  : `zig unavailable: ${tc.reason}`;
const dir = mkdtempSync(join(tmpdir(), 'ruu-masrofy-surf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const OUT = join(dir, 'masrofy');

let built = null;
function build() {
  if (built) return built;
  const b = spawnSync(process.execPath, ['--no-warnings', RUU, 'build', 'examples/masrofy/main.ruu',
    '--backend=llvm', '--module-root=engine/gpu', `--link=${shim}`, '--fs-root=.', '--cap=env',
    `--out=${OUT}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  built = b;
  // A BUILD FAILURE IS NOT A FAILED CHECK, and it must not arrive as five of them. On 2026-12-12 all five
  // tests in this file failed with "the C symbol 'ruu_gfx_surface_win_w' is not defined" because
  // fb/shim_env.c did not define a symbol main.ruu prints: the program under test never linked, so nothing
  // here ran, and five reds about nothing read exactly like five real reds. This asserts the build itself,
  // once, with the compiler's own line about the missing symbol, and it also asserts the binary exists, so
  // a link that "succeeded" without producing a program cannot pass either.
  const out = `${b.stdout || ''}${b.stderr || ''}`;
  if (b.status !== 0) {
    const missing = (out.match(/the C symbol '([^']+)' is not defined/) || [])[1];
    throw new Error('the host build of examples/masrofy/main.ruu FAILED, so no check in this file ran'
      + (missing ? `: the host shim does not define the C symbol '${missing}' (fb/shim_env.c)` : '')
      + `\n${out.split('\n').filter((l) => l.trim()).slice(-6).join('\n')}`);
  }
  if (!existsSync(join(OUT, 'program'))) {
    throw new Error('the host build of examples/masrofy/main.ruu reported success but produced no program at ' + join(OUT, 'program'));
  }
  return b;
}

// The app loops until the scripted wrapper has had its frames; SHIM_FRAMES makes it exit whole, and
// stdbuf keeps the lines, because a killed process loses a buffered pipe.
function run(env) {
  const e = { ...process.env, SHIM_W: '1080', SHIM_H: '2400', ...env };
  const r = spawnSync('bash', ['-c', `timeout 60 stdbuf -oL ${join(OUT, 'program')} 2>&1`], { env: e, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.stdout || '';
}

const regens = (log) => log.split('\n').filter((l) => l.includes('masrofy surface_regen')).length;
const lastFrame = (log) => {
  const lines = log.split('\n').filter((l) => l.includes('masrofy perf '));
  return lines.length ? lines[lines.length - 1] : '';
};
const counter = (line, name) => {
  const m = new RegExp(`${name} (\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
};
const frames = (log) => log.split('\n').filter((l) => l.includes('masrofy perf ')).length;
// The frame that actually drew. After a same-size handover the app presents the frame already in the
// framebuffer first, and that frame paints nothing - so a test about the work breakdown has to look
// at a frame that painted, or it reads a present and calls it a paint.
const lastPainted = (log) => {
  const lines = log.split('\n').filter((l) => l.includes('masrofy perf ') && !/ paint 0 /.test(l));
  return lines.length ? lines[lines.length - 1] : '';
};

test('one window handed over is one regeneration, on the host', { skip }, () => {
  const b = build();
  assert.equal(b.status, 0, b.stderr);
  const log = run({ SHIM_SURF_AT: '1', SHIM_FRAMES: '2' });
  const last = lastFrame(log);
  assert.ok(last, 'the app drew no frame at all, so nothing here is a measurement');
  assert.equal(counter(last, 'surfsets'), 2, `the scripted handover is two surface calls and the frame line does not say so: ${last}`);
  assert.equal(counter(last, 'surfwins'), 1, `one of the two calls carried a window and the frame line does not say so: ${last}`);
  assert.equal(regens(log), 1, `one window has to be one regeneration, and the log has ${regens(log)}`);
  assert.ok(frames(log) >= 2, `the regeneration has to be followed by a repaint, and the log has ${frames(log)} frame(s)`);
});

test('the defect it exists for is visible: one window, two regenerations', { skip }, () => {
  const b = build();
  assert.equal(b.status, 0, b.stderr);
  const log = run({ SHIM_SURF_AT: '1', SHIM_FRAMES: '4', SHIM_SURF_BAD: '1' });
  const last = lastFrame(log);
  assert.ok(last, 'the app drew no frame at all, so nothing here is a measurement');
  // The replayed bump moves the generation and no surface with it: this is exactly the reading that
  // regen-summary.py refuses, and the numbers that make it refuse have to be visible here.
  assert.equal(counter(last, 'surfwins'), 1, `the replayed defect is one window, and the frame line says ${counter(last, 'surfwins')}: ${last}`);
  assert.equal(regens(log), 2, `the replayed defect is a second regeneration with no window behind it, and the log has ${regens(log)}`);
  assert.ok(regens(log) > counter(last, 'surfwins'), 'the regeneration count has to exceed the windows handed over, or the assertion has nothing to catch');
});

test('the drawing work is counted per frame, by class, on the frame line', { skip }, () => {
  const b = build();
  assert.equal(b.status, 0, b.stderr);
  const last = lastPainted(run({ SHIM_SURF_AT: '1', SHIM_FRAMES: '3' }));
  assert.ok(last, 'the app drew no frame at all, so nothing here is a measurement');
  // The clear covers the whole canvas, so its pixel count is the canvas and not a guess: 1080x2400.
  assert.match(last, /work clear 1\/2592000\/\d+ rects \d+\/\d+ spans \d+\/\d+ brects \d+\/\d+ pxset \d+ pxget \d+/, `the frame line carries no work breakdown: ${last}`);
  assert.match(last, /egl surf \d+\/\d+ ctx \d+ blitsplit builds \d+\/\d+ setup \d+ texspec \d+ upload \d+ draw \d+ swap \d+/, `the frame line carries no blit split: ${last}`);
  // The host has no GL program to build, so the count must read exactly 0 here. A non-zero on the host
  // would mean the field is being fed from something other than the compile it is meant to report.
  const builds = Number(/blitsplit builds (\d+)\/\d+/.exec(last)[1]);
  assert.equal(builds, 0, `the host built a blit program it does not have: ${last}`);
  const pxset = /pxset (\d+)/.exec(last);
  assert.ok(pxset && Number(pxset[1]) > 0, `nothing was drawn per pixel, so the text pass did not run: ${last}`);
});

test('the counters are on the frame line before mk, so the tail readers keep working', { skip }, () => {
  const b = build();
  assert.equal(b.status, 0, b.stderr);
  const last = lastFrame(run({ SHIM_SURF_AT: '1', SHIM_FRAMES: '2' }));
  assert.ok(last, 'the app drew no frame at all, so nothing here is a measurement');
  const iSurf = last.indexOf('surfsets ');
  const iMk = last.indexOf(' mk ');
  assert.ok(iSurf > 0 && iMk > iSurf, `surfsets is missing from the frame line or sits after mk: ${last}`);
});

// The property the fix is for: a surface that comes back at the size the canvas already has is
// presented from the buffer, not painted again. Three things have to be visible in the log or the
// claim is a reading rather than a measurement: the change line says the canvas was kept and costs no
// canvas call, the frame right after it paints nothing and asks the canvas to do nothing, and a frame
// that does paint follows it, so a change made while the app was away is drawn and no stale screen
// survives the resume.
test('a same-size handover keeps the canvas and presents the frame it already has', { skip }, () => {
  const b = build();
  assert.equal(b.status, 0, b.stderr);
  const log = run({ SHIM_SURF_AT: '1', SHIM_FRAMES: '4' });
  const change = log.split('\n').filter((l) => l.includes('masrofy surface_regen'));
  assert.equal(change.length, 1, `one window has to be one change line, and the log has ${change.length}`);
  assert.match(change[0], /canvas_call_ms 0 canvas kept$/, `a handover at the size the canvas already has must keep it: ${change[0]}`);
  const lines = log.split('\n').filter((l) => l.includes('masrofy perf '));
  const present = lines.find((l) => / paint 0 /.test(l));
  assert.ok(present, `no frame after the change painted nothing, so the frame in the buffer was painted again: ${lines.join(' | ')}`);
  assert.match(present, /work clear 0\/0\/0 rects 0\/0 spans 0\/0 brects 0\/0 pxset 0 pxget 0/, `the present frame asked the canvas to draw something: ${present}`);
  const painted = lastPainted(log);
  assert.ok(painted, 'no frame painted after the change, so a state change made while the app was away would never be drawn');
  assert.ok(lines.indexOf(painted) > lines.indexOf(present), 'the repaint has to come after the present, not before it');
});
