// Host-side cover for tools/device-tests-camera-loop.sh, which until now was gated by nothing: the
// script's own comment pointed at this path, and the file had never been written.
//
// Two things are checked, both by extracting the function as the script defines it and driving it
// here, so a change to either is a change this test sees:
//   - round_verdict: the closing line for a round must not print a green PASS about the same numbers
//     a FAIL in that round was about. Round 14 of run 48028821324 did exactly that.
//   - program_died: the marker, then three reads one second apart, then the crash lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = join(root, 'tools/device-tests-camera-loop.sh');
const script = readFileSync(scriptPath, 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-camloop-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The function as the script defines it, so this test cannot pass on a body it does not run.
function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/device-tests-camera-loop.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  const body = script.slice(start + 1, end + 3);
  assert.ok(body.split('\n').length > 3, `${name}() extracted as an empty body`);
  return body;
}

function runShell(lines, env = {}) {
  const file = join(dir, `run-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, lines.join('\n'));
  try {
    return {
      out: execFileSync('bash', [file], { encoding: 'utf8', env: { ...process.env, ...env } }),
      code: 0,
    };
  } catch (e) {
    return { out: String(e.stdout || ''), code: e.status ?? 1 };
  }
}

// round_verdict, with the script's own say/pass/fail and a chosen number of failures already recorded.
function verdict({ fails = 0, failsBefore = 0, opened = 60, closed = 60, hOpen = 60, hClose = 60, hal = 60, lost = 0, round = 4 }) {
  const file = join(dir, `verdict-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, [
    'set -uo pipefail',
    'ITERS=60',
    'PASSES=0',
    `FAILS=${fails}`,
    'say() { echo "$*"; }',
    'pass() { PASSES=$((PASSES + 1)); echo "PASS: $*"; }',
    'fail() { FAILS=$((FAILS + 1)); echo "FAIL: $*"; }',
    extract('round_verdict'),
    `round_verdict ${round} ${opened} ${closed} ${hOpen} ${hClose} ${hal} ${lost} ${failsBefore}`,
  ].join('\n'));
  return execFileSync('bash', [file], { encoding: 'utf8' });
}

test('a clean round prints the PASS and says it compares the program counters only', () => {
  const out = verdict({});
  assert.match(out, /^PASS: round 4:/, 'a clean round must still report its PASS');
  assert.match(out, /compares the program's counters only/);
  assert.doesNotMatch(out, /^note:/m, 'a clean round must not print the failed-round note');
});

test('a round that already failed prints no PASS about the same numbers', () => {
  // The shape of round 14 of run 48028821324: the program counted 60 closes, the harness saw 59.
  const out = verdict({ fails: 2, failsBefore: 0, hClose: 59, hal: 59 });
  assert.doesNotMatch(out, /^PASS:/m, 'a failed round must not print a green line');
  assert.match(out, /^note: round 4:/);
  assert.match(out, /not the witness check/);
  assert.match(out, /already failed above/);
  assert.match(out, /HAL disconnects 59/, 'the note must still carry the witness numbers');
});

test('a round whose counters are short is a FAIL, whatever else the round recorded', () => {
  const out = verdict({ closed: 59, hClose: 59, hal: 59 });
  assert.match(out, /^FAIL: round 4:/);
  assert.doesNotMatch(out, /^PASS:/m);
  assert.match(out, /opened=60 closed=59 of 60/);
});

test('the round loop snapshots the failure count at round start and calls the function', () => {
  // Without the snapshot the check would be about the run so far, not about this round: a round
  // after an early failure would print the note even when it was clean.
  assert.match(script, /ROUNDS_RUN=\$\(\(ROUNDS_RUN \+ 1\)\)\n(?:[^\n]*\n){0,3}\s*fails_before_round=\$FAILS/);
  assert.match(script, /round_verdict "\$round" "\$\{prog_opened:-\}" "\$\{prog_closed:-\}"/);
});

// A stub adb: pidof answers from a mode file, logcat -d prints one crash line.
function stubAdb(mode) {
  const d = mkdtempSync(join(dir, 'adb-'));
  const stub = join(d, 'adb');
  writeFileSync(join(d, 'mode'), mode);
  writeFileSync(stub, [
    '#!/bin/bash',
    `mode=$(cat ${JSON.stringify(join(d, 'mode'))})`,
    'case "$*" in',
    '  *"shell pidof"*) [ "$mode" = alive ] && exit 0 || exit 1 ;;',
    '  *"logcat -d"*) echo "Fatal signal 11 (SIGSEGV), code 1, fault addr 0x0 in tid 1234 (ruu-cam)"; exit 0 ;;',
    'esac',
    'exit 0',
  ].join('\n'));
  chmodSync(stub, 0o755);
  return { stub, d };
}

function died(mode, markerLine) {
  const { stub, d } = stubAdb(mode);
  const log = join(d, 'logcat.txt');
  writeFileSync(log, markerLine ? `${markerLine}\ncamera-loop: done iters=60 opened=60 closed=60\n` : 'nothing here\n');
  const file = join(dir, `died-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${JSON.stringify(stub)}`,
    'PKG=dev.ruu.cameraloop',
    extract('app_running'),
    extract('program_died'),
    `if out=$(program_died ${JSON.stringify(log)} "camera-loop: start "); then echo "DIED:$out"; else echo "ALIVE"; fi`,
  ].join('\n'));
  return execFileSync('bash', [file], { encoding: 'utf8' }).trim();
}

test('no marker means no death, without asking adb anything', () => {
  assert.equal(died('dead', ''), 'ALIVE');
});

test('a marker and a live process is not a death', () => {
  assert.equal(died('alive', 'camera-loop: start iter=0 timing=immediate'), 'ALIVE');
});

test('a marker and a dead process is a death, and it carries the crash line', () => {
  const out = died('dead', 'camera-loop: start iter=33 timing=after-frame');
  assert.match(out, /^DIED:/);
  assert.match(out, /Fatal signal 11/);
});
