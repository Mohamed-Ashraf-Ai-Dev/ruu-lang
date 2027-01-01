// The device gate decides whether a device run lets a release through, and it has five answers:
// GREEN measured and passed, INVALID the emulator refused and we make no claim, RED measured and the
// product failed, PRECONDITION our own wiring was wrong so nothing was measured, and UNPROVEN
// measured with at least one row that could not be proven and is not on the expected-unproven
// ledger. Only the first two may pass, and INVALID must never be reported as if it were a green.
//
// UNPROVEN exists because the gate reads ONE WORD: a run with unproven rows and no failures wrote
// GREEN and passed, so the counts beside the word were readable by a person and invisible to the
// machine. The word is the row-level word for the same meaning, so a reader does not have to learn
// that two names mean one thing.
//
// Two things are under test, and neither is a copy of the thing it tests:
//  - the mapping in .github/workflows/ci.yml, run from the exact text between its BEGIN and END
//    markers, so a change to the shipped mapping is a change to this test;
//  - the verdict writer in tools/ci-device-run.sh, driven through its real early exits, so "every
//    exit point writes a verdict" is a fact and not a comment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The gate's shell, exactly as ci.yml ships it.
function gateScript() {
  const yml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const begin = yml.indexOf('# DEVICE GATE BEGIN');
  assert.ok(begin >= 0, 'ci.yml must carry a # DEVICE GATE BEGIN marker');
  const end = yml.indexOf('# DEVICE GATE END', begin);
  assert.ok(end > begin, 'ci.yml must carry a # DEVICE GATE END marker');
  const body = yml.slice(begin, end)
    .split('\n')
    .slice(1)
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
  assert.ok(body.includes('GREEN'), 'the gate block must name the GREEN state');
  return body;
}

function runGate(verdict, { noOut = false } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-gate-'));
  // The emulator step's OUT is runner.temp/device, and the gate step does not inherit that env:
  // noOut reproduces exactly that, which is the case run 47703100706 failed on.
  const out = join(d, 'device');
  mkdirSync(out);
  if (verdict !== null) writeFileSync(join(out, 'verdict.txt'), verdict + '\n');
  const summary = join(d, 'summary.md');
  const env = { ...process.env, RUNNER_TEMP: d, GITHUB_STEP_SUMMARY: summary };
  if (noOut) delete env.OUT; else env.OUT = out;
  const r = spawnSync('bash', ['-c', gateScript()], { env, encoding: 'utf8' });
  const text = existsSync(summary) ? readFileSync(summary, 'utf8') : '';
  rmSync(d, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), summary: text };
}

test('GREEN passes the gate and says it measured', () => {
  const r = runGate('GREEN 2 device script(s) ran, and every one passed');
  assert.equal(r.code, 0);
  assert.match(r.summary, /Device gate: GREEN/);
  assert.match(r.summary, /Measured, and the product passed/);
});

test('INVALID passes the gate, and says in words that it measured nothing', () => {
  const r = runGate('INVALID a not-responding dialog is on screen');
  assert.equal(r.code, 0);
  assert.match(r.summary, /Device gate: INVALID/);
  assert.match(r.summary, /makes no claim about the product/);
  assert.match(r.summary, /not a green measurement/);
});

test('UNPROVEN fails the gate, because a hole with no owner is not a pass', () => {
  const r = runGate('UNPROVEN 2 device script(s) ran; checks=9 pass=8 fail=0 skip=0 unproven=1 unproven_rows:sound:no-summary-line');
  assert.equal(r.code, 1, `UNPROVEN must fail the gate; it exited ${r.code}`);
  assert.match(r.summary, /Device gate: UNPROVEN/);
  assert.match(r.summary, /not on the expected-unproven ledger/);
});

test('RED fails the gate', () => {
  const r = runGate('RED 4 device script(s) failed');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Device gate: RED/);
  assert.match(r.summary, /Measured, and the product failed/);
});

test('PRECONDITION fails the gate and is named as our wiring, not the product', () => {
  const r = runGate('PRECONDITION DEVICE_APK and DEVICE_PKG must both be set');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Device gate: PRECONDITION/);
  assert.match(r.summary, /defect in our wiring, not a product failure/);
});

test('an unknown state fails the gate rather than passing it', () => {
  const r = runGate('OK-ish something new');
  assert.equal(r.code, 1);
  assert.match(r.summary, /Unknown verdict state/);
});

test('the gate finds the verdict with no OUT in its env, as the gate step really runs', () => {
  // Run 47703100706: the script wrote "RED 1 device script(s) failed" to runner.temp/device/verdict.txt
  // and this step, which does not inherit the emulator step's OUT, reported "no verdict was written".
  const r = runGate('RED 1 device script(s) failed', { noOut: true });
  assert.equal(r.code, 1);
  assert.match(r.summary, /Device gate: RED/);
  assert.doesNotMatch(r.summary, /NO VERDICT/);
});

test('no verdict at all fails the gate: the script died before it decided', () => {
  const r = runGate(null);
  assert.equal(r.code, 1);
  assert.match(r.summary, /NO VERDICT/);
  assert.match(r.summary, /died before it decided/);
});

// The other half: the script must write a verdict at every exit point, including the ones that
// happen before any device command runs. These drive the real early exits.
function runScript(env) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-run-'));
  const r = spawnSync('bash', [join(root, 'tools/ci-device-run.sh')], {
    env: { ...process.env, RUNNER_TEMP: d, ...env },
    encoding: 'utf8',
    timeout: 60000,
  });
  const inOut = env.OUT ? join(env.OUT, 'verdict.txt') : null;
  const fallback = join(d, 'device-verdict.txt');
  const verdict = inOut && existsSync(inOut) ? readFileSync(inOut, 'utf8')
    : existsSync(fallback) ? readFileSync(fallback, 'utf8') : null;
  rmSync(d, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), verdict };
}

test('an emulator that never comes up is an INVALID run, not a product failure', () => {
  // Run e69d1c94 could not install an emulator at all and the gate still printed "RED: the product
  // was measured and failed", over a screenshot byte-identical to the app's own screen because the
  // reference came from the same dead display. The wait is bounded now and a device that never
  // appears marks the run invalid: nothing was measured, so nothing may be blamed on the product.
  const d = mkdtempSync(join(tmpdir(), 'ruu-dead-'));
  const bin = join(d, 'bin');
  mkdirSync(bin, { recursive: true });
  // An adb that answers nothing and exits 0: the shape of a dead emulator.
  writeFileSync(join(bin, 'adb'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const apk = join(d, 'app.apk');
  writeFileSync(apk, 'not really an apk\n');
  const r = spawnSync('bash', [join(root, 'tools/ci-device-run.sh')], {
    env: { ...process.env, RUNNER_TEMP: d, PATH: `${bin}:${process.env.PATH}`, ADB_WAIT_S: '1',
      DEVICE_APK: apk, DEVICE_PKG: 'dev.ruu.x', OUT: join(d, 'device') },
    encoding: 'utf8', timeout: 60000,
  });
  const vf = join(d, 'device', 'verdict.txt');
  const verdict = existsSync(vf) ? readFileSync(vf, 'utf8') : '';
  rmSync(d, { recursive: true, force: true });
  assert.equal(r.status, 3, `a run with no device must exit 3 (INVALID), got ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(verdict, /^INVALID .*no emulator device appeared/, `the verdict must name the missing device: ${verdict}`);
  assert.doesNotMatch(verdict, /^RED/, 'nothing was measured, so nothing may be called a product failure');
});

test('a missing DEVICE_APK exits 2 as a PRECONDITION and still writes a verdict', () => {
  const r = runScript({ DEVICE_APK: '', DEVICE_PKG: '' });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION DEVICE_APK and DEVICE_PKG must both be set/);
  assert.match(r.out, /VERDICT: PRECONDITION/);
});

test('an APK path that does not exist exits 2 as a PRECONDITION and still writes a verdict', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const r = runScript({ DEVICE_APK: join(d, 'nope.apk'), DEVICE_PKG: 'dev.ruu.x', OUT: join(d, 'device') });
  rmSync(d, { recursive: true, force: true });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION the APK .* does not exist/);
});

test('an evidence directory that cannot be created exits 2 as a PRECONDITION with a verdict', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-out-'));
  const blocker = join(d, 'blocker');
  writeFileSync(blocker, 'a regular file where the evidence directory should be\n');
  const apk = join(d, 'app.apk');
  writeFileSync(apk, 'not really an apk\n');
  const r = runScript({ DEVICE_APK: apk, DEVICE_PKG: 'dev.ruu.x', OUT: join(blocker, 'device') });
  rmSync(d, { recursive: true, force: true });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION cannot create the evidence directory/);
});

// The other end of the script: the paths that only run once every device check has been made. These
// take finish() out of tools/ci-device-run.sh itself, the way tests/device_front_guard.test.js takes
// the front guard out of the bridge script, so the text under test is the text that ships.
function finishSource() {
  const script = readFileSync(join(root, 'tools/ci-device-run.sh'), 'utf8');
  const parts = [];
  // counts_line is extracted too, and that is not tidiness: the verdict text carries the counts, and a
  // harness that left it out would compare against a sentence with a hole in it - which is how the
  // GREEN-over-fail shape survived the tests that already existed here.
  for (const name of ['write_verdict', 'counts_line', 'finish']) {
    const start = script.indexOf(`\n${name}() {`);
    assert.ok(start >= 0, `${name}() must exist in tools/ci-device-run.sh`);
    const end = script.indexOf('\n}\n', start);
    assert.ok(end > start, `${name}() must be a complete function`);
    parts.push(script.slice(start + 1, end + 3));
  }
  return parts.join('\n');
}

function runFinish(state) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-finish-'));
  const out = join(d, 'device');
  mkdirSync(out);
  const body = `out=${JSON.stringify(out)}\nverdict_fallback=${JSON.stringify(join(d, 'device-verdict.txt'))}\n`
    + `invalid=${JSON.stringify(state.invalid || '')}\nfailed=${state.failed}\nran=${state.ran}\n`
    // finish() now refuses a run that reported no checks at all: a green whose total is zero is how
    // "checks=155" covered one script of eight for months. The fixture states a real total, and the
    // zero case has its own test below.
    + `agg_checks=${state.checks === undefined ? 40 : state.checks}\n`
    + `nosummary=${JSON.stringify(state.nosummary || '')}\n`
    // A script that skipped instead of running: zero assertions beside a skip, named by the runner.
    // The keyboard suite did exactly this inside a dispatch that named it, and the run went green.
    + `norun=${JSON.stringify(state.norun || '')}\n`
    // agg_fail is a parameter now, because the verdict has to be tested against a run whose
    // scripts all exited 0 while their assertions failed: that is the shape run 52901135588
    // printed, "checks=6 pass=4 fail=2", in a line that ended with the word GREEN.
    + `agg_fail=${state.aggFail === undefined ? 0 : state.aggFail}\nagg_skip=0\nagg_unproven=0\nagg_unproven_names=""\n`
    + `${finishSource()}\nfinish\n`;
  const r = spawnSync('bash', ['-c', body], { encoding: 'utf8' });
  const vf = join(out, 'verdict.txt');
  const verdict = existsSync(vf) ? readFileSync(vf, 'utf8') : null;
  rmSync(d, { recursive: true, force: true });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), verdict };
}

// THE GATE READ THE SCRIPT'S EXIT CODE AND NOT ITS ASSERTIONS, and this is the shape it missed:
// every script exits 0, so `failed` is 0, and the run prints "pass=4 fail=2" and writes GREEN. Run
// 52901135588 did exactly that at 04:30:20, and 52906108653 did it again at 05:12:06. A script that
// prints FAIL and returns 0 is one line of a shell script away, so the verdict cannot be left to it.
test('a run whose assertions failed while every script exited 0 is RED, not GREEN', () => {
  const r = runFinish({ failed: 0, ran: 1, checks: 6, aggFail: 2 });
  assert.equal(r.code, 1, `the run exited ${r.code}; a green over failed assertions is the defect this test exists for: ${r.out}`);
  assert.match(String(r.verdict), /^RED /, 'the verdict file must say RED');
  assert.match(String(r.verdict), /fail=2/, 'the verdict must carry the count that made it red');
  assert.match(r.out, /VERDICT: RED/);
});

test('a run with no failed assertion and no failed script is still GREEN', () => {
  const r = runFinish({ failed: 0, ran: 1, checks: 6, aggFail: 0 });
  assert.equal(r.code, 0, r.out);
  assert.match(String(r.verdict), /^GREEN /);
});

test('a failed stage writes RED to the file and exits 1', () => {
  const r = runFinish({ failed: 1, ran: 2 });
  assert.equal(r.code, 1);
  assert.match(String(r.verdict), /^RED 1 device script\(s\) failed/);
  assert.match(r.out, /VERDICT: RED/);
});

test('an invalid run writes INVALID to the file and exits 3, even with a failed stage', () => {
  const r = runFinish({ failed: 1, ran: 2, invalid: 'a not-responding dialog is on screen' });
  assert.equal(r.code, 3);
  assert.match(String(r.verdict), /^INVALID a not-responding dialog is on screen/);
});

test('a clean run writes GREEN and exits 0', () => {
  const r = runFinish({ failed: 0, ran: 2 });
  assert.equal(r.code, 0);
  assert.match(String(r.verdict), /^GREEN 2 device script\(s\) ran/);
});

test('a script that ran and reported no summary line is a precondition naming it', () => {
  // device-tests-splash.sh closed with "N passed, M failed, K skipped" and no "== ", so the parser
  // scored it as a script with no summary line: one unproven row and no checks, inside a healthy
  // battery total. The run now fails and names it.
  const r = runFinish({ failed: 0, ran: 8, nosummary: ' device-tests-splash' });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION no summary line from: device-tests-splash/);
});

// A SKIP IS NOT A PASS, IN A DISPATCH MOST OF ALL. The keyboard suite skips in one line when the
// installed package is not dev.ruu.todoapp, which is what a dispatch that names the script and leaves
// the example at the bridge demo produces: "== 0 assertions, 0 failed, 1 skipped" read as a green run
// with no COMPARE line anywhere in it. Zero assertions beside a skip means the suite said "this is
// not my app" and measured nothing, so the run is a precondition that names the script.
test('a script that skipped instead of running is a precondition, not a green', () => {
  const r = runFinish({ failed: 0, ran: 1, checks: 1, norun: ' device-tests-kbd.sh (this run is pointed at dev.ruu.bridgedevice, not dev.ruu.todoapp)' });
  assert.equal(r.code, 2, `the run exited ${r.code}; a skip read as a pass is the defect this test exists for: ${r.out}`);
  assert.match(String(r.verdict), /^PRECONDITION a script skipped instead of running/);
  assert.match(String(r.verdict), /device-tests-kbd\.sh/);
});

test('a run that ran scripts and reported no checks is a precondition, not a green', () => {
  const r = runFinish({ failed: 0, ran: 2, checks: 0 });
  assert.equal(r.code, 2);
  assert.match(String(r.verdict), /^PRECONDITION 2 device script\(s\) ran and reported no checks/);
});

// The runner's list of scripts is the only thing that makes a device script run, and it is a
// hardcoded list in tools/ci-device-run.sh. A script in the tree that is not in it is a suite that
// exists, passes on a machine where someone runs it by hand, and never runs in CI - while the run
// that installed its example still reports GREEN. That is what happened when the zip and regex
// suites landed: both were written, both were dispatched, and neither would have executed.
//
// So both directions are asserted: every tools/device-tests-*.sh in the tree is named in the
// runner's loop, and every name in that loop is a file in the tree. A script that is deliberately
// not in CI belongs on a list of exceptions with the reason, not on no list at all.
test('every device script in the tree is one the runner actually runs', () => {
  const runner = readFileSync(join(root, 'tools/ci-device-run.sh'), 'utf8');
  // The list is either the loop's own words or the `battery=` default the loop iterates, because a
  // restricted run (DEVICE_TEST_SCRIPTS) has to be able to narrow it without editing the battery.
  const loop = runner.match(/\nfor s in ([^;]+); do/);
  assert.ok(loop, 'tools/ci-device-run.sh must still have the `for s in ...; do` list this test reads');
  let listed = loop[1].trim().split(/\s+/);
  if (listed.length === 1 && listed[0].startsWith('$')) {
    const name = listed[0].replace(/^\$\{?/, '').replace(/\}?$/, '');
    // The last non-empty assignment: a restricted run starts from `battery=""` and builds it from
    // DEVICE_TEST_SCRIPTS, and the default the battery runs on is the literal at the end of the
    // if/else. Reading the first match would read the empty initialiser and call every script missing.
    const defs = [...runner.matchAll(new RegExp(`\\n\\s*${name}="([^"]*)"`, 'g'))]
      .map((m) => m[1].trim())
      .filter((v) => v.length > 0);
    assert.ok(defs.length > 0, `the loop iterates $${name}, so a ${name}="..." default must exist for this test to read`);
    listed = defs[defs.length - 1].split(/\s+/);
  }
  const inTree = readdirSync(join(root, 'tools'))
    .filter((f) => /^device-tests-.+\.sh$/.test(f))
    .map((f) => `tools/${f}`)
    .sort();
  // A SCRIPT CAN BE REACHABLE WITHOUT BEING IN THE BATTERY, and until now nothing said so: the only
  // way to satisfy this test was to put a script in the battery, which runs on every push to main.
  // The keyboard probe is the case that needs the difference - it is dispatched by name while its
  // subject is being fixed, and it joins the battery when it is green. Naming it here keeps the
  // guard rather than removing it: a script in NEITHER list still fails this test, a script in both
  // fails the assertion below, and a name here that is no longer in the tree fails the ghosts check.
  // EMPTY, AND THE MECHANISM STAYS. The keyboard probe was the one entry: dispatched by name while
  // the IME fix was being measured, and it joins the battery when it is green. It is green - run
  // 52907680540 closed with "5 assertions, 0 failed, 0 skipped, 1 unproven" and a COMPARE line
  // h_down=2209 h_up=1326 h_back=2209 - so it is in the battery now, and an entry here would make
  // the assertion below fail. A future script that must be dispatched before it is trusted goes
  // back in this map with the reason, and this test keeps both directions honest.
  const DISPATCH_ONLY = {
    // The biometric row and its enrolled twin: dispatched by name, alongside the bridge script, in an
    // emulator run that was already happening for something else. They are not in the battery because
    // their subject is a keystore that needs a fingerprint enrolled first, and a row that cannot be
    // measured on every push belongs in a dispatch rather than in a battery that then reds for it.
    'tools/device-tests-kit.sh': 'the kit bench: installs its own bench APK and reads five timing lines off it, so it is dispatched by name (DEVICE_TEST_SCRIPTS=device-tests-kit.sh) rather than run on every push, where a shared runner would be the thing measured rather than the code',
    'tools/device-tests-biokey.sh': 'the biometric key row: needs an enrolled fingerprint, dispatched by name next to the bridge script',
    'tools/device-tests-biokey-enrolled.sh': 'the same row with RUU_BIOMETRIC_ENROLL=1, the twin that exercises enrolment',
  };
  const missing = inTree.filter((f) => !listed.includes(f) && !DISPATCH_ONLY[f]);
  assert.deepEqual(missing, [], `device scripts in the tree that the runner never runs: ${missing.join(', ')}`);
  const inBoth = listed.filter((f) => DISPATCH_ONLY[f]);
  assert.deepEqual(inBoth, [], `scripts named as dispatch-only that are also in the battery, so the note is stale: ${inBoth.join(', ')}`);
  const ghosts = listed.filter((f) => !inTree.includes(f));
  assert.deepEqual(ghosts, [], `scripts the runner names that are not in the tree: ${ghosts.join(', ')}`);
  // Each one also needs a case entry, or the loop hands it the package the job installed rather than
  // its own example's - which is how the lifecycle suite once reported "0 passed, 0 failed, 0
  // unproven (skipped)" and was read as a pass.
  for (const f of inTree) {
    const label = f.replace(/^tools\//, '').replace(/\./g, '\\.');
    assert.match(runner, new RegExp(`\\n\\s+${label}\\) script_example="examples/`),
      `${f} is in the runner's list but has no case entry naming the example it drives`);
  }
});
