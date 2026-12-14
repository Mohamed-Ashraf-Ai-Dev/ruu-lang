// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// no_shot() in tools/device-tests-bridge.sh asserts that a stage which does not draw left the screen
// alone. Run 48251688482 failed that assertion on main's own push at c8d608d4, while dispatch
// 48246577310 passed it at dddefe52 - two answers on similar trees, from a check that is supposed to
// be evidence. The cause is that a single capture compares whatever moment it caught: a screen still
// settling after the previous stage looks like a screen this stage changed.
//
// These tests take the functions as the script writes them - not a copy - and drive them with a fake
// adb that answers with a scripted sequence of frames, so every case below is a frame sequence and
// nothing about a real device:
//   - a still screen passes, and the message says how many polls it took;
//   - the flake itself (one moving frame, then still, and still equal to the previous stage's
//     picture) PASSES, because the comparison settles first;
//   - the control - a stage that really does draw, settling to a frame that differs - still TRIPS,
//     and both frames are kept in OUT so the red can be read;
//   - a screen that never settles is a red that names the bound, not a skip and not a pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-noshot-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/device-tests-bridge.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

// The constants as the script sets them, so a change to the bound is a change to this test.
function constant(name) {
  const m = new RegExp(`^${name}=(\\d+)$`, 'm').exec(script);
  assert.ok(m, `${name} must be a plain number in tools/device-tests-bridge.sh`);
  return Number(m[1]);
}

// frames: the byte content of each capture in order; the last one repeats forever, so a still screen
// is a single entry and a moving one is several.
function harness(frames, { previous = 'frame-0', body }) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(out);
  if (previous !== null) writeFileSync(join(out, '10-stage.png'), previous);
  const seq = join(d, 'seq');
  mkdirSync(seq);
  frames.forEach((f, i) => writeFileSync(join(seq, `${String(i).padStart(3, '0')}.png`), f));
  const counter = join(d, 'n');
  writeFileSync(counter, '0');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"screencap -p"*)
    i=$(cat ${JSON.stringify(counter)})
    last=$(ls ${JSON.stringify(seq)} | tail -1)
    f=$(ls ${JSON.stringify(seq)} | sed -n "$((i + 1))p")
    [ -z "$f" ] && f="$last"
    cat ${JSON.stringify(seq)}/"$f"
    echo $((i + 1)) > ${JSON.stringify(counter)}
    ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${stub}`,
    `OUT=${out}`,
    `NO_SHOT_POLLS=${constant('NO_SHOT_POLLS')}`,
    'NO_SHOT_POLL_SECONDS=0',
    'CHECKS=3; SECTION_CHECKS=1',
    'say() { printf "%s\\n" "$*"; }',
    'pass() { printf "PASS  %s\\n" "$*"; }',
    'fail() { printf "FAIL  %s\\n" "$*"; FAILS=$((FAILS+1)); }',
    'FAILS=0',
    extract('settle_screen'),
    extract('no_shot'),
    body,
    'echo "FAILS=$FAILS"',
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return { out: String(r.stdout) + String(r.stderr), status: r.status, dir: d, outDir: out };
}

test('a still screen passes, and the message says how many polls the settle took', () => {
  const r = harness(['frame-0'], { body: 'no_shot "work" "the work stage answers over the channel"' });
  assert.match(r.out, /^PASS {2}shot work: no screenshot, because the work stage answers over the channel - the screen settled in 1 poll\(s\)/m);
  assert.match(r.out, /FAILS=0/);
});

test('the flake itself passes: one moving frame, then still, and still equal to the previous stage', () => {
  // This is run 48251688482's shape: the first capture catches the screen still moving, and a single
  // capture would have called that "this stage drew something".
  const r = harness(['moving', 'frame-0'], { body: 'no_shot "work" "the work stage answers over the channel"' });
  assert.match(r.out, /^PASS {2}shot work/m);
  assert.match(r.out, /settled in 2 poll\(s\)/);
  assert.match(r.out, /FAILS=0/);
});

test('the control: a stage that really draws still trips, and both frames are kept', () => {
  const r = harness(['frame-0', 'drawn'], { body: 'no_shot "work" "the work stage answers over the channel"' });
  assert.match(r.out, /^FAIL {2}shot work: the screen changed during a stage that does not draw/m);
  assert.match(r.out, /settled in \d+ poll\(s\)/);
  assert.match(r.out, /FAILS=1/);
  assert.ok(existsSync(join(r.outDir, 'settle-work.png')), 'the settled frame is kept as an artifact');
  assert.ok(existsSync(join(r.outDir, 'settle-work-previous.png')), 'the previous stage picture is kept too');
  assert.equal(readFileSync(join(r.outDir, 'settle-work.png'), 'utf8'), 'drawn');
  assert.equal(readFileSync(join(r.outDir, 'settle-work-previous.png'), 'utf8'), 'frame-0');
});

test('a screen that never settles is a red naming the bound, not a skip', () => {
  const frames = [];
  for (let i = 0; i < constant('NO_SHOT_POLLS') + 2; i++) frames.push(`spin-${i}`);
  const r = harness(frames, { body: 'no_shot "work" "the work stage answers over the channel"' });
  assert.match(r.out, new RegExp(`^FAIL {2}shot work: the screen did not settle in ${constant('NO_SHOT_POLLS')} poll`, 'm'));
  assert.match(r.out, /FAILS=1/);
  assert.ok(!/^PASS/m.test(r.out), 'a screen that never settled is never a pass');
});

test('the gate still comes first: a stage with no verdict yet fails before any capture', () => {
  const r = harness(['frame-0'], {
    body: 'CHECKS=1; SECTION_CHECKS=1; no_shot "work" "the work stage answers over the channel"',
  });
  assert.match(r.out, /^FAIL {2}shot work: this stage has not recorded a verdict yet/m);
  assert.match(r.out, /FAILS=1/);
});
