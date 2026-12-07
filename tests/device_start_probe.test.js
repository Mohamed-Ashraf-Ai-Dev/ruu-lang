// start_app decides whether the app started, and every check that needs the app runs behind it. It
// used to decide from `pidof`, an absence test: run 47792304857 failed `back` and `finish` with "the
// app did not start" while the app was alive and answering its channel a second later. It now
// decides from the app answering a ping, records the process from before the force-stop so a launch
// can be told from the corpse of the last one, and names its own stage when it fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const fx = (n) => join(root, 'tests/fixtures/focus', n);
const dir = mkdtempSync(join(tmpdir(), 'ruu-startprobe-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist`);
  const end = script.indexOf('\n}\n', start);
  return script.slice(start + 1, end + 3);
}

// start_app: the start probe is the app answering its own channel, not pidof answering. Run
// 47792304857 failed `back` and `finish` with "the app did not start" while the app was alive and
// answering. Pinned both sides, with the channel protocol the script really uses (files in the app's
// directory through run-as): a live app that answers but that pidof does not report must START; a
// dead process (no answer, no pid) must FAIL and say "no process"; a process that is alive but never
// answers must FAIL and say "alive but silent".
function startApp({ answers, pid, oldPid, foreign }) {
  const d = mkdtempSync(join(dir, 'sa-'));
  const files = join(d, 'files');
  spawnSync('mkdir', ['-p', files]);
  const stub = join(d, 'adb');
  // The channel protocol the script really uses: put writes files/<name> in the app's directory
  // through run-as tee, get reads chan_resp.txt through run-as cat, and req's answer is "<id> ok ...".
  const pidAnswers = [oldPid, pid].filter((v) => v !== undefined);
  writeFileSync(stub, [
    '#!/bin/bash',
    'last=""; for a in "$@"; do last="$a"; done',
    'case "$*" in',
    `  *" tee files/"*) last=$(printf '%s' "$last" | sed 's|^files/||'); cat > ${JSON.stringify(files)}/"$last" ;;`,
    `  *" cat files/chan_resp.txt"*) ${answers ? `read -r id rest < ${JSON.stringify(join(files, 'chan_req.txt'))}; echo "$id ok start-probe"` : 'true'} ;;`,
    // pidof answers in sequence (the process before the force-stop, then the one after it) and then
    // keeps answering the last of them: a counter file, because each stub call is its own process.
    // A foreign package answers once with 777 and then either leaves (exit 1) or keeps running.
    `  *"pidof com.android."*) n=$(cat ${JSON.stringify(join(d, 'fcnt'))} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${JSON.stringify(join(d, 'fcnt'))}; if [ "$n" = 1 ]; then echo 777; exit 0; fi; ${foreign === 'stays' ? 'echo 777; exit 0' : 'exit 1'} ;;`,
    `  *pidof*) n=$(cat ${JSON.stringify(join(d, 'cnt'))} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${JSON.stringify(join(d, 'cnt'))}; case $n in ${pidAnswers.map((v, k) => `${k + 1}) ${v ? `echo ${v}; exit 0` : 'exit 1'} ;;`).join(' ')} *) ${pid ? `echo ${pid}; exit 0` : 'exit 1'} ;; esac ;;`,
    `  *"dumpsys activity activities"*) cat ${JSON.stringify(fx('ours-run47779697399-fail-01.txt'))} ;;`,
    'esac',
    'exit 0',
    '',
  ].join('\n'));
  chmodSync(stub, 0o755);
  const f = join(d, 't.sh');
  writeFileSync(f, ['set -uo pipefail', `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', 'RUU_START_PROBE_S=2', 'SLOW_LAUNCHES=0',
    `IDF=${join(d, 'id')}; REQF=${join(d, 'reqlast')}; HELDF=${join(d, 'held')}`,
    'say() { printf "%s\\n" "$*"; }',
    extract('put'), extract('get'), extract('req'), extract('app_running'), extract('top_activity'), extract('front_is_ours'), extract('start_app'),
    'start_app; rc=$?; echo "rc=$rc why=${START_WHY:-}"'].join('\n'));
  const r = spawnSync('bash', [f], { encoding: 'utf8', timeout: 90000 });
  return String(r.stdout) + String(r.stderr);
}

test('start_app: an app that answers its channel started, even when pidof reports nothing', () => {
  const o = startApp({ answers: true, pid: '' });
  assert.match(o, /rc=0 why=$/m, o);
});

test('start_app: no process and no answer is a failure that says there is no process', () => {
  const o = startApp({ answers: false, pid: '' });
  assert.match(o, /rc=1 why=no channel answer in two launches and pidof reports no process/m, o);
});

test('start_app: a live process that never answers is a failure that says up but silent', () => {
  const o = startApp({ answers: false, oldPid: '', pid: '9450' });
  assert.match(o, /rc=1 why=the app process is up \(pid 9450\) but did not answer a ping on its channel in two launches/m, o);
});

// The two halves main asked for: the predecessor that force-stop has not removed yet is not a launch,
// and a launch that lands while the predecessor is still dying is one.
test('start_app: a launch over a still-dying predecessor passes', () => {
  const o = startApp({ answers: true, oldPid: '9450', pid: '9500' });
  assert.match(o, /rc=0 why=$/m, o);
});

test('start_app: a predecessor that is still the process answering is not a launch', () => {
  const o = startApp({ answers: true, oldPid: '9450', pid: '9450' });
  assert.match(o, /rc=1 why=the process from before the force-stop \(pid 9450\) was still the one pidof answered after 5 s; the launch did not begin/m, o);
});

test('start_app: the decision is taken once, so no pidof poll runs after it', () => {
  const body = extract('start_app');
  const tail = body.slice(body.indexOf('if [ "$attempt" -ge 2 ]'));
  assert.doesNotMatch(tail, /app_running/);
  assert.match(tail, /\$\("\$ADB" shell pidof "\$PKG"/);
});

// The foreign apps start_app force-stops are what the launch's focus depends on, and a fire-and-forget
// stop is the same "returns before the effect lands" defect. One that will not leave is said out loud.
test('start_app: a foreign app that is still running after force-stop is reported', () => {
  const o = startApp({ answers: true, pid: '', foreign: 'stays' });
  assert.match(o, /note: com\.android\.documentsui \(pid 777\) was still running 5 s after force-stop/m, o);
});

test('start_app: a foreign app that leaves is not reported', () => {
  const o = startApp({ answers: true, pid: '', foreign: 'leaves' });
  assert.doesNotMatch(o, /was still running 5 s after force-stop/m, o);
  assert.match(o, /rc=0 why=$/m, o);
});

// The link stage read whatever files/link.txt held after a three-second sleep, and link.txt was never
// cleared: a value left by an earlier stage would have passed this assertion with no deep link at all.
function linkStage({ writes, stale }) {
  const d = mkdtempSync(join(dir, 'lk-'));
  const files = join(d, 'files');
  spawnSync('mkdir', ['-p', files]);
  if (stale) writeFileSync(join(files, 'link.txt'), 'https://example.com/ruu-deep-link\n');
  const stub = join(d, 'adb');
  writeFileSync(stub, [
    '#!/bin/bash',
    'last=""; for a in "$@"; do last="$a"; done',
    'case "$*" in',
    `  *" tee files/"*) last=$(printf '%s' "$last" | sed 's|^files/||'); cat > ${JSON.stringify(files)}/"$last" ;;`,
    `  *" cat files/"*) f=${JSON.stringify(files)}/"$(printf '%s' "$last" | sed 's|^files/||')"; [ -f "$f" ] && cat "$f" || true ;;`,
    `  *"am start"*"VIEW"*) ${writes ? `( sleep 1; printf '%s\\n' 'https://example.com/ruu-deep-link' > ${JSON.stringify(join(files, 'link.txt'))} ) &` : 'true'} ;;`,
    'esac',
    'exit 0',
    '',
  ].join('\n'));
  chmodSync(stub, 0o755);
  const f = join(d, 't.sh');
  writeFileSync(f, ['set -uo pipefail', `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', `OUT=${d}`, 'CHECKS=0; FAILS=0; SKIPS=0; UNPROVEN=0; VERDICTS=0; SECTION_VERDICTS=0',
    'say() { printf "%s\\n" "$*"; }', 'section() { say "-- $*"; }', 'shot_when() { :; }',
    'pass() { VERDICTS=$((VERDICTS+1)); say "PASS  $*"; }',
    'fail() { CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); say "FAIL  $*"; }',
    'fail_no_answer() { CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); say "FAIL  $*"; }',
    extract('put'), extract('get'), extract('want'), extract('link_stage'),
    'link_stage'].join('\n'));
  const r = spawnSync('bash', [f], { encoding: 'utf8', timeout: 60000 });
  return String(r.stdout) + String(r.stderr);
}

test('link: a link.txt left by an earlier stage cannot pass this stage', () => {
  const o = linkStage({ writes: false, stale: true });
  assert.match(o, /FAIL  link: the uri is in link\.txt/m, o);
  assert.doesNotMatch(o, /^PASS  link:/m, o);
});

test('link: the app writing it during the stage passes, with no fixed sleep', () => {
  const o = linkStage({ writes: true, stale: true });
  assert.match(o, /PASS  link: the uri is in link\.txt/m, o);
});

test('link: nothing written in the bound is a red that says so', () => {
  const o = linkStage({ writes: false, stale: false });
  assert.match(o, /link\.txt was still empty 10 s after the deep link/m, o);
  assert.match(o, /FAIL  link: the uri is in link\.txt/m, o);
});
