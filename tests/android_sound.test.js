// Host test of compiler/stdruu/sound.ruu against a stand-in for the wrapper's sfx channel service.
// The stand-in (tests/android_sound/fake_sfx.js) decodes the test wav for real, so durations and
// playback positions are checked against true decoded values. The real Java wrapper (MediaPlayer)
// must be run on a device; ogg/mp3 decode is platform-side only and not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;

// 300 ms of 440 Hz sine, mono 16-bit PCM at 22050 Hz.
function wavBytes(ms = 300, hz = 440, sr = 22050) {
  const n = Math.floor((sr * ms) / 1000);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, Math.min(i, n - i) / 441);
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / sr) * 12000 * env), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test('sound module over the channel bridge', { skip: !ZIG && 'needs RUU_ZIG' }, async () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-sound-'));
  writeFileSync(join(d, 'sleep.c'), '#include <time.h>\nvoid ruu_gfx_sleep(long long ms){struct timespec t={ms/1000,(ms%1000)*1000000L};nanosleep(&t,0);}\n');
  const cc = spawnSync(ZIG, ['cc', '-c', join(d, 'sleep.c'), '-o', join(d, 'sleep.o')]);
  assert.equal(cc.status, 0, String(cc.stderr));
  writeFileSync(join(d, 'test.wav'), wavBytes(2000));
  writeFileSync(join(d, 'bad.bin'), Buffer.from('this is not audio data at all.........'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./android_sound/sound_check.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${join(d, 'sleep.o')}`, '--fs-open', '--cap=env'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const fw = spawn('node', [new URL('./android_sound/fake_sfx.js', import.meta.url).pathname, d]);
  try {
    await new Promise((r) => setTimeout(r, 300));
    const out = await new Promise((res) => {
      const p = spawn(join(d, 'p', 'program'), [], {
        env: { ...process.env, GFX_DIR: d, TEST_WAV: join(d, 'test.wav'), TEST_BAD: join(d, 'bad.bin'), TEST_MISSING: join(d, 'missing.wav') },
      });
      let o = ''; p.stdout.on('data', (x) => { o += x; }); p.on('close', () => res(o));
      setTimeout(() => { p.kill(); res(o); }, 30000);
    });

    // argument validation happens in Ruu, no wrapper round-trip needed
    assert.match(out, /vol-neg ERR sound::bad_arg/);
    assert.match(out, /vol-over ERR sound::bad_arg/);
    assert.match(out, /seek-neg ERR sound::bad_arg/);
    assert.match(out, /load-empty ERR sound::bad_arg/);
    assert.match(out, /once-vol ERR sound::bad_arg/);

    // wrapper-side load errors are decoded and re-coded
    assert.match(out, /load-missing ERR sound::no_file/);
    assert.match(out, /load-bad ERR sound::decode/);

    // a good wav loads with its true decoded duration (2000 ms)
    assert.match(out, /load ok dur=2000/);

    // playback: position advances while playing, freezes while paused
    assert.match(out, /play ok/);
    const pm = out.match(/pos-playing (\d+)/);
    assert.ok(pm, `no pos-playing line in:\n${out}`);
    assert.ok(Number(pm[1]) >= 40 && Number(pm[1]) < 2000, `position while playing was ${pm[1]}`);
    assert.match(out, /playing=true/);
    const sm = out.match(/paused-stable (\d+) (\d+)/);
    assert.ok(sm, `no paused-stable line in:\n${out}`);
    assert.equal(sm[1], sm[2], 'position must not move while paused');
    assert.match(out, /seek ok/);
    assert.match(out, /pos-after-seek 100/);
    // retrigger: one wrapper call restarts a sound that is already playing, from 0, still playing
    const rb = out.match(/pos-before-retrigger (\d+)/);
    assert.ok(rb, `no pos-before-retrigger line in:\n${out}`);
    // The control for the assertion below. The sound is played and then read 600 ms later, and the
    // read itself costs a channel round trip (~40 ms on a loaded runner), so a correct implementation
    // must report at least 500. If this ever fails, the discriminator has lost its room and the
    // retrigger assertion is measuring the round trip rather than the retrigger.
    assert.ok(Number(rb[1]) >= 500, `the sound should be ~600 ms in before the retrigger, was ${rb[1]}`);
    assert.match(out, /retrigger ok/);
    const ra = out.match(/pos-after-retrigger (\d+)/);
    assert.ok(ra, `no pos-after-retrigger line in:\n${out}`);
    // THE BOUND IS MEASURED IN THIS RUN, not chosen on a quiet machine. A position read is a channel
    // round trip, so the first read after the retrigger reports the round trip itself: under 300 was
    // still a claim about the runner, and on 14 Dec a lane failed it with "position was 385" - a
    // 385 ms round trip, with the retrigger having done exactly what it promises. The fixture now
    // reads the position a second time immediately afterwards, so the gap between the two reads is
    // one round trip measured here, and the first read must be within that gap plus a slack for
    // jitter. A retrigger that did NOT reset the sound reports the position it had reached (the 600
    // ms of playback plus a round trip), which is hundreds of milliseconds past this bound.
    const rb2 = out.match(/pos-after-retrigger-again (\d+)/);
    assert.ok(rb2, `no pos-after-retrigger-again line in:\n${out}`);
    const roundTrip = Number(rb2[1]) - Number(ra[1]);
    assert.ok(Number(ra[1]) <= roundTrip + 250,
      `retrigger must restart near 0: position after it was ${ra[1]} ms, and the round trip measured ` +
      `in this same run was ${roundTrip} ms (the second read was ${rb2[1]}), so the retriggered ` +
      `position should be within one round trip of zero`);
    assert.ok(Number(ra[1]) < Number(rb[1]), `the retrigger must move the position back: before ${rb[1]}, after ${ra[1]}`);
    assert.match(out, /playing-after-retrigger=true/);

    assert.match(out, /vol ok/);
    assert.match(out, /loop ok/);
    assert.match(out, /stop ok/);
    assert.match(out, /pos-after-stop 0/);
    assert.match(out, /playing-after-stop=false/);

    // completion: a 2000 ms non-looping sound has finished after its duration + 250 ms
    assert.match(out, /replay ok/);
    assert.match(out, /finished-playing=false/);
    assert.match(out, /pos-finished 2000/);

    // freed handles are rejected
    assert.match(out, /free ok/);
    assert.match(out, /play-freed ERR sound::bad_handle/);
    assert.match(out, /pos-freed ERR sound::bad_handle/);

    // fire-and-forget overlaps; each loaded sound is an independent voice
    assert.match(out, /once1 ok dur=2000/);
    assert.match(out, /once2 ok dur=2000/);
    assert.match(out, /both-playing=true-true/);
    assert.match(out, /handles-differ=true/);

    // the pool: three voices decoded once, five triggers queued without waiting
    assert.match(out, /pool-voices 3/);
    assert.match(out, /pool-triggered 5/);
    const tm = out.match(/pool-5-triggers-ms (\d+)/);
    assert.ok(tm, `no pool-5-triggers-ms line in:\n${out}`);
    // THE BOUND IS THE GAP BETWEEN TRIGGERS, NOT THE TOTAL, and it is measured in this run. Five
    // queued triggers is five channel round trips, so a total is a measurement of queue depth wearing
    // a timing's clothes: at 100 it allowed 20 ms per trigger, half a round trip on a loaded runner,
    // and at 500 it was only a bigger guess at the same wrong quantity. Each trigger now prints its
    // own offset, the round trip is the one the retrigger section measured in this same run
    // (rb2 - ra), and the assertion is that no trigger comes more than one round trip plus a slack
    // for jitter after the one before it. A trigger that WAITED for playback would show a gap near
    // the 2000 ms sound duration instead, which is the defect this test exists to catch.
    const ticks = [...out.matchAll(/pool-trigger-ms (\d+) (\d+)/g)].map((m) => ({ n: Number(m[1]), ms: Number(m[2]) }));
    assert.equal(ticks.length, 5, `expected five per-trigger timestamps, got ${ticks.length}:\n${out}`);
    let prev = 0;
    for (const t of ticks) {
      const gap = t.ms - prev;
      assert.ok(gap <= roundTrip + 250,
        `trigger ${t.n} came ${gap} ms after the previous one, and the round trip measured in this ` +
        `same run was ${roundTrip} ms - a queued trigger should not take longer than one round trip ` +
        `plus slack, and a trigger that waited for playback would show a gap near the 2000 ms duration`);
      prev = t.ms;
    }
    assert.ok(Number(tm[1]) < 5 * (roundTrip + 250),
      `five queued triggers took ${tm[1]} ms against a measured round trip of ${roundTrip} ms: the ` +
      `total should be within five of those, not the seconds it would take if they waited`);
    // every trigger reached the wrapper: one file each, none overwritten. The log is the wrapper
    // stand-in's own record of what it ran, not the app's opinion.
    const log = readFileSync(join(d, 'sfx_q_log.txt'), 'utf8').trim().split('\n');
    assert.equal(log.length, 5, `the wrapper ran ${log.length} queued triggers, expected 5:\n${log.join('\n')}`);
    assert.ok(log.every((l) => /^retrigger \d+$/.test(l)), `queued lines were not retrigger commands:\n${log.join('\n')}`);
    assert.match(out, /pool-playing true-true-true/);
    assert.match(out, /pool-free ok/);
    assert.match(out, /pool-voices-after-free 0/);
  } finally { fw.kill(); }
});
