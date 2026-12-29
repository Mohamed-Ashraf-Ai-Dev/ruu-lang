// The startup instrument, tested where it can be tested without a device: the same file, built
// under the same capability policy an APK is built with (androidEmitPolicy), run as a host binary.
//
// What this can prove and what it cannot, stated up front. It proves the fixture compiles, prints
// a complete measurement line, and that the printed cold start IS the difference of the two
// instants the same line prints - and it proves the parser against its own known answers, which is
// the half that fails silently. It cannot prove the number itself: a host process is not an
// Android process, and on this machine the two readings usually fall inside one 10 ms tick. The
// number comes from the emulator run (tools/emu-startup.sh, android-startup.yml); this test is what
// stops a broken instrument from reaching it.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { androidEmitPolicy } from '../compiler/backend/apk/build_android.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-startup-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const skip = zig && shim && existsSync(shim) ? false : 'no zig, or no host shim, to build the fixture with';

// The fields the driver parses. A line missing one of them is a run the driver must fail, so the
// test fails on it first rather than leaving that to the emulator.
const FIELDS = [
  'cold_start_ms', 'start_ms', 'now_ms', 'enter_ms', 'pre_main_ms', 'app_ms', 'lang_ms',
  'draw_ms', 'blit_ms', 'swap_ms', 'ticks_hz', 'resolution_ms', 'start_ticks', 'pid',
  'surface', 'ready', 'fb', 'blit', 'swap',
];

function fieldsOf(line) {
  return Object.fromEntries([...line.matchAll(/([a-z_]+)=(\S+)/g)].map((m) => [m[1], m[2]]));
}

test('the startup fixture prints a whole measurement line and its parser passes its own known answers', { skip }, () => {
  const pol = androidEmitPolicy([]);
  const out = join(dir, 'host');
  const b = spawnSync('node', [
    'bin/ruu.js', 'build', join(root, 'examples/android-startup/main.ruu'),
    '--backend=llvm', '--android-gfx', `--link=${shim}`,
    `--cap=${pol.caps.join(',')}`, '--fs-open', `--out=${out}`,
  ], { encoding: 'utf8', cwd: root, env: process.env });
  assert.equal(b.status, 0, `the fixture did not build: ${b.stderr}`);

  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    cwd: root,
    timeout: 30000,
    env: { ...process.env, STARTUP_ONCE: '1', SHIM_W: '1080', SHIM_H: '2400' },
  });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, `the fixture exited ${r.status}: ${text}`);

  const line = text.split('\n').find((l) => l.startsWith('startup cold_start_ms='));
  assert.ok(line, `no measurement line was printed: ${text}`);
  const f = fieldsOf(line);
  for (const k of FIELDS) assert.ok(k in f, `the measurement line has no ${k}: ${line}`);

  assert.equal(f.ticks_hz, '100', 'USER_HZ is 100: the parse and the reported resolution must agree');
  assert.equal(f.resolution_ms, '10');
  assert.equal(f.ready, '1', 'the surface was not ready when main() ran, so the frame measured nothing');
  assert.equal(f.fb, '1', 'the software framebuffer was never allocated, so the frame was drawn into nothing');
  assert.equal(f.blit, '1', 'the frame was not uploaded');
  assert.equal(f.swap, '1', 'the frame was not presented, so cold_start_ms would time the wrong thing');
  assert.match(f.surface, /^[1-9][0-9]*x[1-9][0-9]*$/, `surface is not a size: ${f.surface}`);

  const start = Number(f.start_ticks);
  assert.ok(start > 0, `the process start was not read from /proc/self/stat: start_ticks=${f.start_ticks}`);
  assert.ok(Number(f.now_ms) >= Number(f.start_ms), 'the frame was timed before the process started');
  // The USER_HZ witness: the clock at entry is after the process start, so the difference is the
  // time this process spent before main(). A wrong ticks-per-second scale makes it negative.
  assert.ok(Number(f.pre_main_ms) >= 0, `the clock at entry is before the process start: pre_main_ms=${f.pre_main_ms}, so the ticks scale is wrong`);
  assert.equal(Number(f.app_ms), Number(f.now_ms) - Number(f.enter_ms), 'app_ms is not the difference of the instants it prints');
  // lang_ms is the language's own share, and it is judged by its own bar. It is defined as
  // pre_main_ms + draw_ms, so the line's arithmetic has to hold or the bar judges a number nobody
  // can derive.
  assert.equal(Number(f.lang_ms), Number(f.pre_main_ms) + Number(f.draw_ms),
    'lang_ms is not pre_main_ms + draw_ms, so the language bar would judge a number the line does not support');
  assert.equal(Number(f.cold_start_ms), Number(f.now_ms) - Number(f.start_ms),
    'the printed cold start is not the difference of the two instants the line prints');

  const st = text.split('\n').find((l) => l.startsWith('startup selftest '));
  assert.ok(st, `the parser's known answers were not printed: ${text}`);
  // The count is pinned on purpose: a known answer that silently disappears is a parser check that
  // stops checking. It is the one number that has to be updated in two places when a case is added,
  // so the fixture says so beside its selftest too. This line was left at 7 when the pid cases took
  // the fixture to 10, and #264's lane 1 went red on it while the same test skipped locally for
  // want of RUU_ZIG - which is why the count is checked on every lane that has a zig.
  assert.match(st, /pass=10 fail=0/, `the parser failed its own known answers: ${st}`);
});

// The parse is the part that can be wrong while still returning a number, so the known answers are
// also pinned here, on the same lines the fixture uses. If the fixture's cases change, this test
// and the fixture disagree and one of them is red - which is the point.
test('the known answers are the ones a whitespace split would get wrong', { skip }, () => {
  // Field 22 of this line is 28222. Its command name is "(foo) bar)", which holds a space and a
  // closing parenthesis of its own: a split on whitespace reads field 22 as 0.
  const line = '1307 (foo) bar) S 1 1307 1307 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 1 0 28222 1234567 100 18446744073709551615';
  const fields = line.slice(line.lastIndexOf(')') + 1).trim().split(/\s+/);
  assert.equal(fields[19], '28222', 'the 20th field after the last ) is starttime, field 22');
  const naive = line.split(/\s+/);
  assert.equal(naive[21], '0', 'a whitespace split reads a different field on this line');
});
