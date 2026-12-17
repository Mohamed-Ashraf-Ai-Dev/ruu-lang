import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// std webaudio and std gamepad (compiler/stdruu/webaudio.ruu, gamepad.ruu): both are written on
// the `js` library, so they run only on the js backend in a page. These tests run the built js
// program in node with the real js host and STUB browser objects (tests/game/jshost_harness.mjs).
// They check what the library asks the browser to do and what it refuses. They do not check sound,
// timing, real controllers or any real browser.
const AUDIO = "available true\n  new AudioContext\n  createGain\n  connect gain2 -> destination1\nstate suspended now 10.0\n  resume\nresume ok\nstate running\n  set gain2.gain.value 0.5\nmaster 0.5 ok\nmaster 2 err webaudio::bad_arg: volume must be in [0, 1]\nmaster nan err webaudio::bad_arg: volume must be in [0, 1]\n  createOscillator\n  createGain\n  set osc3.type square\n  set osc3.frequency.value 220\n  gain4.gain.setValueAtTime 0 10.25\n  gain4.gain.linearRamp 1 10.255\n  gain4.gain.linearRamp 0 11.25\n  connect osc3 -> gain4\n  connect gain4 -> gain2\n  osc3.start 10.25\n  osc3.stop 11.25\nsquare ok\n  createOscillator\n  createGain\n  set osc5.type triangle\n  set osc5.frequency.value 1000\n  gain6.gain.setValueAtTime 0 10\n  gain6.gain.linearRamp 0.1 10.002\n  gain6.gain.linearRamp 0 10.004\n  connect osc5 -> gain6\n  connect gain6 -> gain2\n  osc5.start 10\n  osc5.stop 10.004\nshort ok\n-- bad arguments below must not create any node\nfreq 0 err webaudio::bad_arg: frequency must be in (0, 24000] Hz\nfreq 25000 err webaudio::bad_arg: frequency must be in (0, 24000] Hz\nfreq nan err webaudio::bad_arg: frequency must be in (0, 24000] Hz\ndur 0 err webaudio::bad_arg: duration must be in (0, 60] seconds\ndur 61 err webaudio::bad_arg: duration must be in (0, 60] seconds\ndur inf err webaudio::bad_arg: duration must be in (0, 60] seconds\nvol 1.5 err webaudio::bad_arg: volume must be in [0, 1]\ndelay -1 err webaudio::bad_arg: delay must be in [0, 60] seconds\nwave noise err webaudio::bad_arg: wave must be sine, square, sawtooth or triangle\n-- end of bad arguments\n  close\nclose ok\nstate closed\n  osc3.ended\n  disconnect osc3\n  disconnect gain4\n  osc5.ended\n  disconnect osc5\n  disconnect gain6\n";
const AUDIO_NONE = "available false\ncreate err webaudio::unavailable: this page has no AudioContext\n";
const PADS = "[{\"id\": \"Stub Pad (Vendor: 1234)\", \"index\": 0, \"connected\": true, \"mapping\": \"standard\", \"axes\": [0.1, -1.0, \"NaN\", 0.5, -0.6, \"Infinity\", \"-Infinity\"], \"buttons\": [{\"pressed\": true, \"value\": 1}, {\"pressed\": false, \"value\": 0.4}, {\"pressed\": false, \"value\": 7}, {\"pressed\": true, \"value\": -3}, {\"pressed\": false, \"value\": \"NaN\"}]}, null, {\"id\": \"gone\", \"connected\": false, \"axes\": [], \"buttons\": [], \"mapping\": \"\"}, {\"id\": \"Big\", \"connected\": true, \"mapping\": \"\", \"axes\": [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], \"buttons\": [{\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}, {\"pressed\": false, \"value\": 0.5}]}]";
const PAD_OUT = "available true count 2\npad 0 id Stub Pad (Vendor: 1234) mapping standard axes 7 buttons 5\naxes 0.1 -1.0 0.0 0.5 bad 0.0 0.0\ndeadzone 0.0 -1.0 -0.19999999999999996 -0.6 -1.0\nbuttons true 1.0 false 0.4 1.0 0.0 bad false 0.0\nread 1 err gamepad::not_connected: no pad in slot 1\nread 2 err gamepad::not_connected: pad in slot 2 is not connected\nread 64 err gamepad::bad_index: index must be 0 to 63\nread -1 err gamepad::bad_index: index must be 0 to 63\nbig pad axes 16 buttons 64 last axis 0.5 beyond 0.0\n";
const PAD_NONE = "available false count 0\nread 0 err gamepad::unavailable: this page has no navigator.getGamepads\nread 1 err gamepad::unavailable: this page has no navigator.getGamepads\nread 2 err gamepad::unavailable: this page has no navigator.getGamepads\nread 64 err gamepad::bad_index: index must be 0 to 63\nread -1 err gamepad::bad_index: index must be 0 to 63\nread 3 err this page has no navigator.getGamepads\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, cwd: ROOT, ...opts });
const buildJs = (name) => {
  const out = join(dir, name);
  const b = sh(process.execPath, [RUU, 'build', '--backend=js', `--out=${out}`, P(name + '.ruu')]);
  assert.equal(b.status, 0, b.stderr);
  return out;
};
const harness = (out, stub, env = {}) => sh(process.execPath, [P('jshost_harness.mjs'), out, stub], { env: { ...process.env, ...env } });

test('webaudio against a stub AudioContext: calls, envelope, refusals, cleanup', () => {
  const r = harness(buildJs('webaudio_test'), 'audio');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, AUDIO);
  // nothing was created between the two markers: only the refusals
  const mid = r.stdout.split('-- bad arguments below must not create any node\n')[1].split('-- end of bad arguments')[0];
  assert.doesNotMatch(mid, /createOscillator|createGain|connect/);
});

test('webaudio without Web Audio: create gives an error, nothing else runs', () => {
  const r = harness(buildJs('webaudio_test'), 'none');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, AUDIO_NONE);
});

test('gamepad against a stub navigator: copy, clamp, deadzone, bad slots', () => {
  const r = harness(buildJs('gamepad_test'), 'gamepad', { STUB_PADS: PADS });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, PAD_OUT);
});

test('gamepad without navigator.getGamepads: unavailable, count 0', () => {
  const r = harness(buildJs('gamepad_test'), 'none', { STUB_PADS: '[]' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, PAD_NONE);
});

for (const prog of ['webaudio_test.ruu', 'gamepad_test.ruu']) {
  test(`${prog}: the interpreter stops with a located host error`, () => {
    const r = interp(P(prog));
    assert.notEqual(r.status, 0);
    assert.match(r.err, /js\.ruu:\d+:\d+: runtime error \[extern\] extern JS functions require the JS backend/);
  });
  test(`${prog}: the js build run without a page host stops with a located host error`, () => {
    const out = buildJs(prog.replace('.ruu', ''));
    const r = sh(process.execPath, [join(out, 'program.mjs')]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /js\.ruu:\d+:\d+: runtime error \[host\] missing host function/);
  });
  test(`${prog}: llvm refuses to build`, { skip: skipWithoutZig() }, () => {
    const b = sh(process.execPath, [RUU, 'build', '--backend=llvm', `--out=${join(dir, 'llvm-' + prog)}`, P(prog)]);
    assert.notEqual(b.status, 0);
    assert.match(b.stderr, /error\[E-BACKEND\]: llvm cannot compile Fn at \d+:\d+: extern JS functions need a host/);
  });
  test(`${prog}: a wasm build run in node stops with a located host error`, { skip: skipWithoutZig() }, () => {
    const out = join(dir, 'wasm-' + prog);
    const b = sh(process.execPath, [RUU, 'build', '--backend=wasm', `--out=${out}`, P(prog)]);
    assert.equal(b.status, 0, b.stderr);
    const r = sh(process.execPath, [join(out, 'program.mjs')]);
    assert.notEqual(r.status, 0);
    // This used to match the raw JavaScript error the wasm host threw, which had no file, line or
    // column. It is a located trap now, in the same shape the js build gives, so the assertion is
    // the shape a reader gets rather than the shape the defect had.
    assert.match(r.stderr, /js\.ruu:\d+:\d+: runtime error \[host\] missing host function 'js_\w+' in globalThis\.ruuHost/);
  });
}

test('the demo builds for js (it is not run: it needs a page)', () => {
  const b = sh(process.execPath, [RUU, 'build', '--backend=js', `--out=${join(dir, 'demo')}`, join(ROOT, 'examples', 'game', 'audio_demo.ruu')]);
  assert.equal(b.status, 0, b.stderr);
});

// ---- handle leaks (verifier findings): live_count must return to its starting value ----
// Before the fix: 200 tones left 201 pinned handles, and 300 gamepad rounds left 300 (2100 when
// the page's getGamepads throws).
const LEAK_AUDIO = "tones ok 200\nlive while playing is above the start: true\nlive after all ended, delta 0\n";
const LEAK_PADS = JSON.stringify([{ connected: true, id: 'a', mapping: 'standard', axes: [0.5], buttons: [{ pressed: true, value: 1 }] }, null, { connected: true, id: 'nobtn', mapping: '' }]);
const LEAK_THROW = JSON.stringify([{ connected: true, id: 'a', mapping: '', axes: [0.5], buttons: [null] }]);

test('webaudio: 200 tones, after every ended event the live handle count is back at its start', () => {
  const r = harness(buildJs('webaudio_leak'), 'audio');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split('\n').filter((l) => l && !l.startsWith('  ')).join('\n') + '\n', LEAK_AUDIO);
  assert.equal((r.stdout.match(/\.ended/g) || []).length, 200);
  assert.equal((r.stdout.match(/disconnect osc/g) || []).length, 200);
});

for (const [name, pads, stub, want] of [
  ['mixed slots (one ok, one empty, one pad with no buttons array)', LEAK_PADS, 'gamepad', 'ok 600 err 600 available 300\nlive delta 0\n'],
  ['no pads', '[]', 'gamepad', 'ok 0 err 1200 available 300\nlive delta 0\n'],
  ['getGamepads throws', LEAK_THROW, 'gamepad', 'ok 0 err 1200 available 300\nlive delta 0\n'],
  ['no navigator', '[]', 'none', 'ok 0 err 1200 available 0\nlive delta 0\n'],
]) {
  test('gamepad: 300 rounds leave the live handle count unchanged: ' + name, () => {
    const r = harness(buildJs('gamepad_leak'), stub, { STUB_PADS: pads });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want);
  });
}

test('webaudio: tone() before resume() on a suspended context (stub keeps currentTime at 0 until resume)', () => {
  const r = harness(buildJs('webaudio_early'), 'audio', { STUB_FROZEN: '1' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.ok(lines.includes('state suspended now 0.0'));
  assert.ok(lines.includes('  osc3.start 0.5'), 'early tone is scheduled at the frozen time 0 + delay');
  assert.ok(lines.includes('  osc3.stop 1.5'));
  assert.ok(lines.includes('state running now 10.0'));
  assert.ok(lines.includes('  osc5.start 10.5'), 'a tone after resume uses the running clock');
  assert.ok(lines.includes('early tone ok') && lines.includes('late tone ok'));
});
