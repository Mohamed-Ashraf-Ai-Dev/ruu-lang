// The skip allowlist has to prove its own entries.
//
// A skip reason in tests/skip-allowlist.txt is a promise that a capability cannot be present here.
// Two promises had already expired when this was written - "no filesystem on wasm" outlived the
// wasm sandbox, "no chrome on this machine" outlived Chrome being installed - and both kept the
// lane reading green on tests nobody ran. So every entry now carries a probe, the gate runs every
// probe on every invocation, and a probe is the attempt the reason says would fail, made for real.
//
// This file pins both sides of that. The tree's own allowlist is empty on purpose - the two entries
// it used to carry were proven false by their own probes on a hosted runner - so the two directions
// are pinned against a temporary allowlist the test writes, handed to the gate through
// RUU_SKIP_ALLOWLIST: with the capability really absent the entry stands and the gate prints what it
// tried, and with the capability present the gate goes red and names the entry to delete. The second
// half is the part that matters - an allowlist that only ever prints "allowed" is the same defect one
// level up. The environment is controlled through PATH, HOME and RUU_SYSTEM_ANDROID_SDK so the answer
// does not depend on what the machine running this happens to have installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GATE = join(ROOT, 'tools', 'skip-gate.mjs');
const ALLOW = join(ROOT, 'tests', 'skip-allowlist.txt');
const gate = (env = {}) => spawnSync(process.execPath, [GATE], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
// The lanes below are hand-written TAP for the allowlist rules, not a real run of a file, and the gate
// now refuses lane TAP with no --files: a lane whose file list is unknown is a lane the empty-file
// rule cannot audit, and a half-audited lane must not report clean. The list handed here names a file
// that is not in these TAPs, so the empty-file rule is deliberately vacuous and this file's subject
// stays the allowlist. Both directions of the empty-file rule are pinned in
// tests/empty_file_gate.test.js, against real node output.
const NOT_IN_THESE_TAPS = 'tests/not-in-this-tap.test.js';
const gateWith = (lanes, env = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-skip-gate-'));
  const files = join(dir, 'lane.files');
  writeFileSync(files, `${NOT_IN_THESE_TAPS}\n`);
  return spawnSync(process.execPath, [GATE, ...lanes, '--files', files], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
};
// One line of TAP, which is all the gate reads: a todo, a pass, or a skip.
function tap(dir, name, kind) {
  const file = join(dir, `lane-${kind}.tap`);
  const line = kind === 'todo' ? `not ok 1 - ${name} # TODO canvases have no handles yet`
    : kind === 'skip' ? `ok 1 - ${name} # SKIP some reason`
    : kind === 'skip-noreason' ? `ok 1 - ${name} # SKIP`
    : `ok 1 - ${name}`;
  writeFileSync(file, `${line}\n1..1\n`);
  return file;
}

// The two entries the tree used to carry, with their probes. They are no longer true of a hosted
// runner, which is why they are not in the real file; as a temporary allowlist they are exactly what
// proves the gate can still tell an absent capability from a present one.
const TWO_ENTRIES = [
  'no Android SDK here: set ANDROID_HOME to check this  # capability: ANDROID_HOME; probe: android-sdk',
  'no Java compiler, android.jar or d8 here  # capability: ANDROID_HOME plus a JDK; probe: jdk-android-jar',
].join('\n') + '\n';

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-skip-probe-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function withAllowlist(text, fn) {
  return withTempDir((dir) => {
    const file = join(dir, 'skip-allowlist.txt');
    writeFileSync(file, text);
    return fn(file, dir);
  });
}

test('the tree carries only the two release-procedure skip entries and no unnamed todo, and the gate says so', () => {
  const lines = readFileSync(ALLOW, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  // Two classes now: a skip entry promises a missing capability and needs a probe, a todo entry names
  // a known defect and needs the item that owns it. The skip class keeps exactly two, both release
  // procedure on INSTALL.md: a hosted runner has no network and no cache, so the build cannot run
  // there and the verification has nothing to check. Both are printed as exemptions on every run,
  // which is what keeps them visible. The todo class is allowed but has to say what owns it, and the
  // gate fails an entry that outlives its todo - the tests below pin that side.
  const skips = lines.filter((line) => !line.startsWith('todo '));
  assert.equal(skips.length, 2, `tests/skip-allowlist.txt carries ${skips.length} skip entries, and the tree keeps two: the release build and its verification`);
  for (const line of skips) {
    assert.match(line, /  # capability: .+; probe: [A-Za-z0-9-]+; ci-exempt: .+/, `an entry has to name a capability, a probe and why CI cannot have it: ${line}`);
  }
  for (const line of lines.filter((l) => l.startsWith('todo '))) {
    const note = line.split('  #')[1]?.trim() ?? '';
    assert.ok(note.length > 10, `a todo entry names the item that owns the defect: ${line}`);
  }
  const r = gate();
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /skip-gate: no TAP files given, so only the allowlist probes were checked/);
});

test('a TODO the allowlist does not name fails the gate', () => {
  withTempDir((dir) => {
    const lane = tap(dir, 'a test nobody owns', 'todo');
    const empty = join(dir, 'empty-allow.txt');
    writeFileSync(empty, '');
    const r = gateWith([lane], { RUU_SKIP_ALLOWLIST: empty });
    assert.equal(r.status, 1, 'a todo with no entry must fail the lane, not pass quietly');
    assert.match(r.stderr, /these tests are TODO/);
    assert.match(r.stderr, /a test nobody owns/);
  });
});

// A SKIP THAT GIVES NO REASON IS THE SHAPE MOST OF THE SUITE TAKES when a capability goes missing:
// `{ skip: !(zig && chrome) }` prints as `ok 12 - name # SKIP` with nothing after it. The first
// parser wrote the marker as an optional tail on the match, so the non-greedy test name ate it, the
// reason group stayed undefined, and the gate printed "every skip is accounted for" while the test
// ran nothing. Found on #475, whose canvas tests skip exactly that way on a missing zig or chrome -
// a green over an absence, in the gate that exists to prevent one.
test('a skip that gives no reason fails the gate instead of passing as an accounted skip', () => {
  withAllowlist('', (file, dir) => {
    const lane = tap(dir, 'a test that decided not to run', 'skip-noreason');
    const r = gateWith([lane], { RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 1, `a reasonless skip must fail the lane, not pass quietly: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /1 skip across 1 lane file\(s\), 0 allowed/);
    assert.match(r.stderr, /\(skip with no reason given\)/);
    assert.match(r.stderr, /a test that decided not to run/);
  });
});

test('a skip that gives a reason is still judged by the allowlist, not by the shape of the line', () => {
  withAllowlist('', (file, dir) => {
    const lane = tap(dir, 'a test with a reason', 'skip');
    const r = gateWith([lane], { RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /some reason/);
    assert.doesNotMatch(r.stderr, /\(skip with no reason given\)/);
  });
});

test('a todo the allowlist names passes the gate, and every entry in the tree names a test that exists', () => {
  // The tree carries no todo entries today, so the mechanism is proved against a temporary allowlist:
  // an entry naming the test, and the TAP for that test, and the gate lets it through. Then the
  // tree's own entries (however many) are held to naming a test that exists, which is the half that
  // catches a renamed test leaving its entry behind.
  withAllowlist('todo a known-broken thing  # the item that owns it\n', (file, dir) => {
    const lane = tap(dir, 'a known-broken thing', 'todo');
    const r = gateWith([lane], { RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /1 todo across 1 lane file\(s\), 1 named in tests\/skip-allowlist.txt/);
    assert.match(r.stdout, /every todo is named there too, and no entry outlived its todo/);
  });
  const entries = readFileSync(ALLOW, 'utf8').split('\n').map((l) => l.trim())
    .filter((l) => l.startsWith('todo ')).map((l) => l.slice(5).split('  #')[0].trim());
  const sources = readdirSync(join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js'))
    .map((f) => readFileSync(join(ROOT, 'tests', f), 'utf8')).join('\n');
  for (const entry of entries) {
    assert.ok(sources.includes(`test('${entry}'`), `the entry names a test that exists: ${entry}`);
  }
});

test('an entry that outlives its todo fails the gate', () => {
  withAllowlist('todo a defect that got fixed  # the item that owned it\n', (file, dir) => {
    const lane = tap(dir, 'a defect that got fixed', 'pass');
    const r = gateWith([lane], { RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 1, 'the defect is fixed and the entry stayed: that is a lie the gate must catch');
    assert.match(r.stderr, /outlived their todo/);
    assert.match(r.stderr, /a defect that got fixed/);
  });
});

test('with the capability really absent the entry stands, and the proof is printed', () => {
  withAllowlist(TWO_ENTRIES, (file, dir) => {
    const empty = join(dir, 'empty-path');
    const home = join(dir, 'home');
    mkdirSync(empty);
    mkdirSync(home);
    const r = gate({
      RUU_SKIP_ALLOWLIST: file,
      // Nothing on PATH, no home SDK, and an image path that does not exist: the probe must find
      // no SDK and no javac, and say what it tried.
      PATH: empty,
      HOME: home,
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      RUU_SYSTEM_ANDROID_SDK: join(dir, 'no-sdk-here'),
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /probe android-sdk: .*capability absent, entry stands/);
    assert.match(r.stdout, /probe jdk-android-jar: .*capability absent, entry stands/);
    assert.match(r.stdout, /ANDROID_HOME unset/);
    assert.match(r.stdout, /d8 not on PATH/);
  });
});

test('a capability that is present makes the entry red instead of quietly skipping', () => {
  withAllowlist(TWO_ENTRIES, (file, dir) => {
    const sdk = join(dir, 'fake-sdk');
    mkdirSync(sdk);
    // An Android SDK directory that exists is the whole of what the entry promises cannot happen:
    // the probe must notice, name the entry, and fail. Nothing about the tree changes.
    const r = gate({ RUU_SKIP_ALLOWLIST: file, ANDROID_HOME: sdk });
    assert.equal(r.status, 1, 'a present capability must fail the gate, not be excused');
    assert.match(r.stdout, /probe android-sdk: .*CAPABILITY PRESENT/, 'the proof of presence is printed');
    assert.match(r.stderr, /name a capability that is present/);
    assert.match(r.stderr, /no Android SDK here: set ANDROID_HOME to check this/);
  });
});

test('an entry that carries no probe is a failure, not an entry', () => {
  withAllowlist('no Android SDK here: set ANDROID_HOME to check this  # capability: ANDROID_HOME\n', (file) => {
    const r = gate({ RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 1, 'an entry that cannot prove its own absence must not be allowed');
    assert.match(r.stderr, /cannot prove that the capability is absent/);
    assert.match(r.stderr, /no `probe: <id>` in its note/);
  });
});
