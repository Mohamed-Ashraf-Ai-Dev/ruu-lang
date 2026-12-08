// Host-side cover for tools/device-tests-camera-loop.sh, which until now was gated by nothing: the
// script's own comment pointed at this path, and the file had never been written.
//
// Three things are checked, all by extracting the function as the script defines it and driving it
// here, so a change to either is a change this test sees:
//   - round_verdict: the closing line for a round must not print a green PASS about the same numbers
//     a FAIL in that round was about. Round 14 of run 48028821324 did exactly that.
//   - program_died: the marker, then three reads one second apart, then the crash lines.
//   - the two CameraService parsers: the client list that a missing close line may now pass on, and
//     the service's own event log. A log line can be lost (round 14 lost the program's close line and
//     the HAL's disconnect line in the same instant); a client list cannot, so the instrument that
//     reads it has to fail closed when it cannot see.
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
const app = readFileSync(join(root, 'examples', 'camera-loop', 'main.ruu'), 'utf8');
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

// The shape `dumpsys media.camera` prints on android14-release: CameraClientManager::toString()
// inside "Active Camera Clients:", then the service's own event log.
function dump({ clients = [], events = [], staleClientPid = null, truncated = false } = {}) {
  const lines = [
    'Service:',
    '  Camera module API version: 0x20000',
    'Active Camera Clients:',
    // The service prints "[" / entries / "]" when clients are open and the single line "[]" when
    // none are. Run 48036396873 showed what the single-line form does to a parser that only ends the
    // section on a line that is exactly "]": it ran to the end of the dump.
    ...(clients.length ? ['[', ...clients, ']'] : ['[]']),
    'Allowed user IDs: 0',
    '',
    '== Camera service events log (most recent at top): ==',
    ...events.map((e) => `  ${e}`),
  ];
  if (truncated) lines.push('  ...');
  if (staleClientPid) {
    // What sits below the event log in a real dump: a cached dump of the previous open session, which
    // names the client that has already been disconnected.
    lines.push(
      '',
      '**********Dumpsys from previous open session**********',
      '== Camera device 10 dynamic info: ==',
      '  12-08 10:14:40 : Device 10 is open. Client instance dump:',
      '    Client priority score: 0 state: 2',
      `    Client PID: ${staleClientPid}`,
      '    Client package: dev.ruu.cameraloop',
    );
  }
  return lines.join('\n');
}

const client = (pid, pkg = 'dev.ruu.cameraloop') =>
  `(Camera ID: 10, Cost: 100, PID: ${pid}, Score: 0, State: 0User Id: 0, Client Package Name: ${pkg}, Conflicting Client Devices: {})`;

// One parser call against one dump, with the script's own functions.
function onDump(text, command, pid = '22924') {
  const file = join(dir, `dump-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(file, text);
  return runShell([
    'set -uo pipefail',
    extract('camera_service_clients_for_pid'),
    extract('camera_service_event_log_truncated'),
    extract('camera_service_events_for_pid'),
    command(JSON.stringify(file), JSON.stringify(pid)),
  ]);
}

const countClients = (text, pid = '22924') =>
  onDump(text, (f, p) => `camera_service_clients_for_pid ${f} ${p}`, pid);
const countEvents = (text, kind, pid = '22924') =>
  onDump(text, (f, p) => `camera_service_events_for_pid ${f} ${p} ${kind}`, pid);

test('a client left open is counted', () => {
  const r = countClients(dump({ clients: [client(22924)] }));
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '1');
});

test('an empty list is zero clients, not an unreadable dump', () => {
  const r = countClients(dump({ clients: [] }));
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '0');
});

test("another process's client is not this process's client", () => {
  const r = countClients(dump({ clients: [client(111), client(229240)] }));
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '0', 'a PID that merely starts with the one asked about must not count');
});

test('adb shell CRLF line endings do not hide the section or the client', () => {
  const r = countClients(dump({ clients: [client(22924)] }).replace(/\n/g, '\r\n'));
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '1');
});

test('an empty list is the single line "[]", and the stale session dump below it is not a client', () => {
  // Run 48036396873: the empty-list terminator was missed, the section ran 680 lines to the end of the
  // dump and matched "Client PID: 11511" in a cached previous open session. Every round accused a
  // client that the dump's own client list said was not there.
  const r = countClients(dump({ staleClientPid: '22924' }));
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '0');
});

test('an event line carries the emulator timestamp and is still counted', () => {
  // "  12-08 10:14:40 : CONNECT device 10 client for package ... (PID 22924)". Anchoring at the start
  // of the line matched nothing, which is how a PID that ran 60 sessions reported 0 connects.
  const d = dump({ events: [
    '12-08 10:14:40 : CONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)',
    '12-08 10:14:40 : DISCONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)',
    '12-08 10:14:39 : CONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)',
  ] });
  assert.equal(countEvents(d, 'CONNECT').out.trim(), '2');
  assert.equal(countEvents(d, 'DISCONNECT').out.trim(), '1');
});

test('a full 150-entry event log is reported as truncated, and its counts are never asserted on', () => {
  const truncated = dump({ events: ['12-08 10:14:40 : CONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)'], truncated: true });
  const full = dump({ events: ['12-08 10:14:40 : CONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)'] });
  assert.equal(onDump(truncated, (f) => `camera_service_event_log_truncated ${f}`).code, 0, 'a full ring must be reported');
  assert.equal(onDump(full, (f) => `camera_service_event_log_truncated ${f}`).code, 1, 'a log that is not full must not be');
  // The count assertion has to be gated on that, or a round with more than 75 iterations fails on the
  // ring's size alone: 150 retained events cannot hold 60 opens and 60 closes.
  assert.match(script, /elif \[ "\$\{cs_log_full:-1\}" -eq 0 \] && \[ "\$\{cs_connects:-0\}" -ge "\$ITERS" \]/);
});

test('a dump with no client list is unreadable, never zero', () => {
  const r = countClients('Service:\n  Camera module API version: 0x20000\n');
  assert.equal(r.code, 2, 'a blind instrument must exit 2 so the round can fail instead of pass');
  assert.equal(r.out.trim(), '');
});

test("a disconnect is not counted as a connect, and another PID's events are not this PID's", () => {
  const events = [];
  for (let i = 0; i < 60; i++) {
    events.push('CONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)');
    events.push('DISCONNECT device 10 client for package dev.ruu.cameraloop (PID 22924)');
  }
  events.push('CONNECT device 10 client for package dev.other (PID 229240)');
  const d = dump({ events });
  assert.equal(countEvents(d, 'CONNECT').out.trim(), '60', '"DISCONNECT" must not be read as "CONNECT"');
  assert.equal(countEvents(d, 'DISCONNECT').out.trim(), '60');
  assert.equal(countEvents(d, 'CONNECT').code, 0);
  assert.equal(countEvents('no event log here\n', 'CONNECT').code, 2, 'a blind event log must exit 2');
});

test('a round that leaves a client behind fails, and says it is the leak and not a lost line', () => {
  assert.match(script, /cs_active=\$\(camera_service_clients_for_pid "\$CSVC" "\$cs_pid"/);
  assert.match(script, /CameraService still lists \$cs_active camera client\(s\) for PID \$cs_pid: the camera was not released, which is the leak and not a lost log line/);
});

test('a round whose client list could not be read fails instead of passing', () => {
  assert.match(script, /the CameraService's own client list could not be read \(\$CSVC\)/);
});

test('the service event log is a second witness for the same round', () => {
  assert.match(script, /camera_service_events_for_pid "\$CSVC" "\$cs_pid" CONNECT/);
  assert.match(script, /camera_service_events_for_pid "\$CSVC" "\$cs_pid" DISCONNECT/);
  assert.match(script, /never released \(dumpsys in \$CSVC\)/);
});

test('the program holds itself open after its done line so the state can be read', () => {
  // Without this the process exits on its last line, the service drops its clients, and every round
  // would read an empty list - the instrument would be blind while looking healthy.
  const done = app.indexOf('camera-loop: done iters=');
  assert.ok(done >= 0, 'examples/camera-loop/main.ruu must print its done line');
  assert.match(app.slice(done), /android::sleep_ms\(/, 'the loop must hold the process open after the done line');
});
