#!/usr/bin/env node
// Fails a lane that skipped a test for a reason nobody has allowed.
//
//   node tools/skip-gate.mjs <lane.tap> [<lane.tap> ...] --files <lane.files>
//
// A skip is a decision not to test, and a lane that quietly decides not to test still reports
// green. That is how "we forgot to install the toolchain" reads as proof. The rule here: a skip is
// only allowed when its exact reason appears in tests/skip-allowlist.txt, and that file carries one
// line per reason with the capability it stands for. Adding a new conditional skip therefore means
// editing the allowlist, deliberately, with the flag named - not slipping in a `skip:` that turns a
// whole lane into a no-op.
//
// In CI a skip that names an unset environment variable is a failure, not a skip, and the allowlist
// cannot make it a skip. The workflow exports the variables the suite reads, so "set RUU_SHIMENV"
// means the export was lost, not that the capability is absent: seven font and widget suites skipped
// that way for a week while the run read as green. Locally the same skip is still just a skip, since
// a developer without the shim should get on with the rest of the suite.
//
// The one way out in CI is to say what is really missing: a reason naming something a hosted runner
// genuinely cannot have carries `# ci-exempt: <why>` in the allowlist, and the gate prints every
// exemption it uses, so an exemption stays visible instead of becoming furniture.
//
// The same gate fails a lane whose file registered NO TESTS. A file that registers nothing still
// loads and still runs: node then reports ONE PASSING TEST, named after the file itself, with no
// skip line to read, so the lane is green over a file whose cases never executed. The signal is
// already in the TAP - node names the FILE as the test only when the file contributed no cases of
// its own - so the rule is a set lookup against the list the lane was actually handed, and it
// cannot be tripped by a real test whose NAME happens to be a path. A rule that cannot see must not
// read as a rule that passed, so lane TAP given without --files is refused rather than audited
// halfway: the alternative is the skip gate's green with the case count silently missing.
//
// Node's TAP reporter prints a skipped test as `ok 12 - name # SKIP reason`, at any indent, so the
// reason is read from there. A skip with no reason is itself an offender.
import { readFileSync, existsSync, readdirSync, accessSync, constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { delimiter } from 'node:path';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The allowlist path is overridable so tests/skip_gate_probes.test.js can hand the gate a temporary
// allowlist and pin both directions of a probe: a capability absent keeps its entry, a capability
// present makes the entry red. The tree's own file is what every CI lane reads, unchanged.
const ALLOW_FILE = process.env.RUU_SKIP_ALLOWLIST ? resolve(process.env.RUU_SKIP_ALLOWLIST) : join(ROOT, 'tests', 'skip-allowlist.txt');
// Where the hosted image keeps its SDK. Overridable for the same reason, and because a machine that
// keeps it somewhere else should still probe the right directory rather than the image's.
const SYSTEM_SDK = process.env.RUU_SYSTEM_ANDROID_SDK ?? '/usr/local/lib/android/sdk';
const IN_CI = !!process.env.CI;

// A reason that says "set X", "needs X" or "X is not set" about an upper-case name is talking about
// an environment variable. That is the class CI cannot tolerate: the workflow is where those
// variables come from, so the fix is a workflow change and never a line in the allowlist.
function namesAnEnvironmentVariable(reason) {
  return /\b(?:set|export|needs?|missing|unset|not set)\b/i.test(reason) && /\b[A-Z][A-Z0-9_]{2,}\b/.test(reason);
}

// Two kinds of line, because a skip and a todo are two different excuses and only one of them is
// about a missing capability.
//
//   <skip reason>                        a capability this environment cannot have; needs a probe
//   todo <exact test name>               a known defect; needs the item that owns it, no probe
//
// A TODO is a failing test that does not fail the lane - the same shape as a skip with an extra
// step, and the next person who needs a red out of the way will find it. So it is accounted for the
// same way, and it expires in the other direction: a skip entry dies when the capability arrives, a
// todo entry dies when the test stops being a todo. Both are lies the moment they outlive what they
// describe, and both are caught below.
function readAllowlist() {
  if (!existsSync(ALLOW_FILE)) {
    console.error(`skip-gate: ${ALLOW_FILE} is missing, so no skip can be allowed`);
    process.exit(2);
  }
  const allow = new Map();
  const todos = new Map();
  for (const raw of readFileSync(ALLOW_FILE, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [text, note] = line.split('  #').map((s) => s.trim());
    if (!text) continue;
    if (text.startsWith('todo ')) {
      const name = text.slice(5).trim();
      if (!name) continue;
      todos.set(name, { note: note ?? '' });
      continue;
    }
    allow.set(text, { note: note ?? '', ciExempt: /ci-exempt:/i.test(note ?? '') });
  }
  return { allow, todos };
}

// ---- the allowlist proves its own entries -------------------------------------------------
//
// An entry promises that a capability cannot be present here. That promise decays silently: the
// capability arrives, the skip keeps firing, and the lane keeps reading green - which is how
// "no filesystem on wasm" outlived the wasm sandbox and "no chrome on this machine" outlived Chrome
// being installed. So every entry carries a probe, and a probe is the attempt the reason says would
// fail, made for real: `d8 --version`, `javac -version`, a Chrome binary on PATH. The entry stands
// only while that attempt still fails for the stated reason, and every probe prints what it tried on
// every run, so the proof is visible instead of implied.
// Where a command would be found, and then an attempt to run it. spawnSync alone is not enough:
// on a machine with an unreadable PATH directory it answers EACCES for a command that is simply not
// there, which reads as "something is wrong" instead of "the capability is absent". So the search
// is explicit, and a directory that could not be searched is named in the proof rather than
// swallowed.
function onPath(bin) {
  const unreadable = [];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    try {
      const p = join(dir, bin);
      accessSync(p, constants.X_OK);
      return { path: p, unreadable };
    } catch (e) {
      if (e.code === 'EACCES' && !existsSync(join(dir, bin))) unreadable.push(dir);
    }
  }
  return { path: null, unreadable };
}

// The attempt the reason says would fail: run it if it is there, and say what happened either way.
function attempt(bin, args) {
  const { path, unreadable } = onPath(bin);
  const note = unreadable.length ? `, ${unreadable.length} PATH dir(s) unreadable (${unreadable.join(', ')})` : '';
  if (!path) return { ran: false, how: `${bin} not on PATH${note}` };
  const r = spawnSync(path, args, { encoding: 'utf8' });
  return { ran: true, how: `${path} ran (status ${r.status}${r.error ? `, ${r.error.code}` : ''})` };
}

const PROBES = {
  // "no Android SDK here: set ANDROID_HOME to check this": the SDK dirs and the two tools it ships.
  'android-sdk': () => {
    const tried = [];
    let present = false;
    for (const v of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
      const val = process.env[v];
      if (val && existsSync(val)) { present = true; tried.push(`${v}=${val} exists`); }
      else tried.push(`${v} ${val ? `${val} does not exist` : 'unset'}`);
    }
    const home = process.env.HOME ?? '';
    for (const dir of [SYSTEM_SDK, join(home, 'Android/Sdk'), join(home, 'Android/sdk')]) {
      if (existsSync(dir)) { present = true; tried.push(`${dir} exists`); }
      else tried.push(`${dir} absent`);
    }
    for (const bin of ['d8', 'adb']) {
      // A command that ran and exited non-zero is not absent, it is broken, and a broken SDK is not
      // a missing one: that has to be red here rather than excused as a skip.
      const r = attempt(bin, ['--version']);
      tried.push(r.how);
      if (r.ran) present = true;
    }
    return { absent: !present, how: tried.join(', ') };
  },
  // "not run, this session needs network: ...": the release build reads a Node.js distribution out of
  // .dist-cache and otherwise downloads one from nodejs.org. The probe is the cache and only the
  // cache: RUU_ALLOW_NETWORK is a permission to download, not the capability, so a lane that sets it
  // still has no distribution here and the entry still stands - the session simply runs instead of
  // skipping, and an unused entry is not a false one.
  'node-dist-cache': () => {
    const cache = join(process.cwd(), '.dist-cache');
    const hit = existsSync(cache) ? readdirSync(cache).find((f) => /^node-v.*-linux-x64\.(tar\.xz|zip)$/.test(f)) ?? null : null;
    return {
      absent: !hit,
      how: hit ? `${join(cache, hit)} exists` : `${cache} holds no Node.js distribution for linux-x64`,
    };
  },
  // "not run, this session needs dist: ...": the verification step checks the release the build above
  // writes. Absent means nothing has been built beside the checkout.
  'release-artefact': () => {
    const sums = join(process.cwd(), 'dist', 'SHA256SUMS.txt');
    return { absent: !existsSync(sums), how: `${sums} ${existsSync(sums) ? 'exists' : 'absent'}` };
  },
  // "no Java compiler, android.jar or d8 here": the three pieces the Android dex tests need together.
  'jdk-android-jar': () => {
    const tried = [];
    let present = false;
    for (const [bin, flag] of [['javac', '-version'], ['d8', '-version']]) {
      const r = attempt(bin, [flag]);
      tried.push(r.how);
      if (r.ran) present = true;
    }
    let jar = null;
    for (const base of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, SYSTEM_SDK]) {
      if (!base) continue;
      const platforms = join(base, 'platforms');
      if (!existsSync(platforms)) continue;
      for (const v of readdirSync(platforms)) {
        if (existsSync(join(platforms, v, 'android.jar'))) { jar = join(platforms, v, 'android.jar'); break; }
      }
      if (jar) break;
    }
    if (jar) { present = true; tried.push(`${jar} exists`); }
    else tried.push('no android.jar under any SDK platforms dir');
    return { absent: !present, how: tried.join(', ') };
  },
};

function checkAllowlistProbes(allow) {
  const expired = [];
  const unproven = [];
  for (const [reason, entry] of allow) {
    const id = /probe:\s*([A-Za-z0-9-]+)/.exec(entry.note ?? '')?.[1];
    if (!id) { unproven.push({ reason, why: 'no `probe: <id>` in its note, so it cannot prove its own absence' }); continue; }
    const probe = PROBES[id];
    if (!probe) { unproven.push({ reason, why: `probe "${id}" is not one this gate knows (${Object.keys(PROBES).join(', ')})` }); continue; }
    const { absent, how } = probe();
    console.log(`skip-gate: probe ${id}: ${how} -> ${absent ? 'capability absent, entry stands' : 'CAPABILITY PRESENT'}`);
    if (!absent) expired.push({ reason, id });
  }
  if (expired.length) {
    console.error('skip-gate: these allowlist entries name a capability that is present in this environment.');
    console.error('The skip they excuse can run here now, so the entry is a lie: delete the line and run');
    console.error('the test on the backend it was skipping. Do not reword it - a reworded reason that is');
    console.error('still false is the same lie with better grammar.');
    for (const { reason, id } of expired) console.error(`  - ${reason}   (probe ${id} found the capability)`);
  }
  if (unproven.length) {
    console.error('skip-gate: these allowlist entries cannot prove that the capability is absent.');
    console.error('Every entry carries a probe, so the day the capability arrives the entry goes red instead of');
    console.error('quietly continuing to skip.');
    for (const { reason, why } of unproven) console.error(`  - ${reason}   (${why})`);
  }
  return expired.length + unproven.length;
}

// ---- what this lane was asked to run -------------------------------------------------------
//
// The empty-file rule is matched against the list the runner was given, never against a list
// written here: a gate that computes its own idea of the pool audits a lane nobody ran.
const argv = process.argv.slice(2);
const filesAt = argv.indexOf('--files');
const dropped = new Set(filesAt === -1 ? [] : [filesAt, filesAt + 1]);
const lanes = argv.filter((_, i) => !dropped.has(i));
const filesList = filesAt === -1 ? null : argv[filesAt + 1];

const { allow, todos } = readAllowlist();
const probeFailures = checkAllowlistProbes(allow);
if (!lanes.length) {
  if (probeFailures) process.exit(1);
  console.log('skip-gate: no TAP files given, so only the allowlist probes were checked');
  process.exit(0);
}
if (!filesList || filesList.startsWith('--')) {
  console.error('skip-gate: a lane TAP was given without --files, so this gate cannot tell a file that');
  console.error('registered no tests from one that did, and it will not report a half-audited lane as a');
  console.error('clean one. Pass the list the runner was given, e.g.');
  console.error('  node tools/skip-gate.mjs lane.tap --files "$RUNNER_TEMP/lane.files"');
  process.exit(2);
}
if (!existsSync(filesList)) {
  console.error(`skip-gate: ${filesList} does not exist, so the files this lane ran cannot be known`);
  process.exit(2);
}
const asked = new Set();
for (const raw of readFileSync(filesList, 'utf8').split('\n')) {
  const f = raw.trim();
  if (f) asked.add(f);
}
// One file named two ways is one file. node prints the path it was handed, and a job may hand it an
// absolute one while the list holds the relative form.
const normalise = (name) => {
  let n = name.trim().replace(/^file:\/\//, '');
  if (n.startsWith(`${ROOT}/`)) n = n.slice(ROOT.length + 1);
  if (n.startsWith('./')) n = n.slice(2);
  return n;
};
const askedByNormal = new Set([...asked].map(normalise));
const offenders = new Map();
const envOffenders = new Map();
const exempted = new Set();
// A TODO is a red the lane does not report, so it is held to the same standard as a skip: named in
// the allowlist by its exact test name, or the gate is red. And an entry that outlives its todo - the
// test passes now - is the same lie as a skip whose capability arrived.
const todoOffenders = new Map();
const todoStale = new Map();
// A file this lane was asked to run that node reported as the test itself. `failed` separates the
// two ways that happens: a clean `ok` means nothing inside the file registered, a `not ok` means the
// file never got as far as registering.
const emptyFiles = new Map();
let total = 0;
let allowed = 0;
let todosSeen = 0;
let todosNamed = 0;
let topLevel = 0;

for (const lane of lanes) {
  if (!existsSync(lane)) {
    console.error(`skip-gate: ${lane} does not exist, so that lane cannot be audited`);
    process.exit(2);
  }
  const text = readFileSync(lane, 'utf8');
  for (const line of text.split('\n')) {
    // A top-level entry - no indent - is where node puts a file that WAS the test, which it does
    // only when the file registered nothing of its own. A nested entry naming a file is a case
    // inside it and says nothing about whether the file registered.
    const top = /^(ok|not ok) \d+ - (.+?)\s*$/.exec(line);
    if (top) {
      topLevel++;
      const named = normalise(top[2]);
      if (askedByNormal.has(named)) {
        if (!emptyFiles.has(named)) emptyFiles.set(named, []);
        emptyFiles.get(named).push({ lane: basename(lane), failed: top[1] === 'not ok' });
      }
    }
    // A TODO, before the skip branch: `not ok 1 - name # TODO reason`. The marker is required, so a
    // plain failure is not mistaken for one.
    const td = /^\s*not ok \d+ - (.*?) # TODO(?: (.*))?\s*$/.exec(line);
    if (td) {
      const name = td[1].trim();
      todosSeen++;
      if (todos.has(name)) { todosNamed++; continue; }
      if (!todoOffenders.has(name)) todoOffenders.set(name, []);
      todoOffenders.get(name).push(`${basename(lane)}: ${name}`);
      continue;
    }
    // A test that used to be a todo and now passes: the entry outlived its defect. Only a bare `ok`
    // counts - a skip is not a pass, and a TODO is handled above.
    const pass = /^\s*ok \d+ - ([^#]+?)\s*$/.exec(line);
    if (pass && todos.has(pass[1].trim())) {
      const name = pass[1].trim();
      if (!todoStale.has(name)) todoStale.set(name, []);
      todoStale.get(name).push(`${basename(lane)}: ${name}`);
    }
    // A SKIP IS FOUND BY ITS MARKER, NOT BY AN OPTIONAL GROUP INSIDE THE MATCH. The first version
    // wrote the marker as an optional tail, `(.*?)(?: # SKIP(?: (.*))?)?`, and with a skip that gives
    // no reason the non-greedy test name ate the marker instead: the reason group stayed undefined,
    // the line hit the `continue` below, and a test that had decided not to run was invisible to the
    // gate whose whole job is to catch that. Node prints a reasonless skip as `ok 12 - name # SKIP`
    // with no trailing space, so this was not a corner case: it was every `{ skip: true }` in the
    // suite. Found on #475, whose canvas tests skip on a missing zig or chrome and reported green
    // through this gate while they ran nothing.
    const skipAt = line.indexOf(' # SKIP');
    if (skipAt === -1) continue;
    const head = /^\s*ok \d+ - /.exec(line);
    if (!head) continue;
    total++;
    const name = line.slice(head[0].length, skipAt).trim();
    const reason = line.slice(skipAt + ' # SKIP'.length).trim();
    // A test can be skipped for more than one missing thing at once, and a chain of `||` in a skip
    // condition reports only the first it reaches - which hides the others, and a hidden reason is
    // how a skip stops being true (the sqlite cross-target test reported "run build.sh first" on a
    // runner that also had no Android SDK). So a reason may be several parts separated by "; ",
    // each judged on its own: the skip is allowed only when every part is allowed, and every part
    // that is not gets printed under its own heading.
    const parts = reason ? reason.split('; ').map((s) => s.trim()).filter(Boolean) : [];
    if (!parts.length) {
      const key = '(skip with no reason given)';
      if (!offenders.has(key)) offenders.set(key, []);
      offenders.get(key).push(`${basename(lane)}: ${name}`);
      continue;
    }
    let clean = true;
    for (const part of parts) {
      const entry = allow.get(part);
      if (IN_CI && namesAnEnvironmentVariable(part) && !(entry && entry.ciExempt)) {
        if (!envOffenders.has(part)) envOffenders.set(part, []);
        envOffenders.get(part).push(`${basename(lane)}: ${name}`);
        clean = false;
        continue;
      }
      if (entry) {
        if (entry.ciExempt) exempted.add(part);
        continue;
      }
      if (!offenders.has(part)) offenders.set(part, []);
      offenders.get(part).push(`${basename(lane)}: ${name}`);
      clean = false;
    }
    if (clean) allowed++;
  }
}

console.log(
  `skip-gate: read ${topLevel} top-level entr${topLevel === 1 ? 'y' : 'ies'} across ${lanes.length} lane file(s), against ${asked.size} file(s) this lane was asked to run`,
);
if (emptyFiles.size) {
  console.error('skip-gate: these files registered NO TESTS. node named the file itself as the test,');
  console.error('which it does only when nothing inside the file registered, so the run is green and');
  console.error("none of the file's cases ran. Fix the registration - a condition that is never true, a");
  console.error('describe that throws, an await that never settles - and do not delete the file to quiet');
  console.error('this: a file removed to make a gate green is the coverage gone with a cleaner log.');
  for (const [file, where] of emptyFiles) {
    const how = where.map((w) => (w.failed ? `${w.lane}, as a failure` : w.lane)).join(', ');
    console.error(`  - ${file} (${how})`);
  }
}
if (total) {
  console.log(`skip-gate: ${total} skip${total === 1 ? '' : 's'} across ${lanes.length} lane file(s), ${allowed} allowed`);
}
if (todosSeen) {
  console.log(`skip-gate: ${todosSeen} todo${todosSeen === 1 ? '' : 's'} across ${lanes.length} lane file(s), ${todosNamed} named in tests/skip-allowlist.txt`);
}
if (todoOffenders.size) {
  console.error('skip-gate: these tests are TODO, so they fail without failing the lane, and the allowlist');
  console.error('does not name them. A TODO is a skip with an extra step: name it in tests/skip-allowlist.txt');
  console.error('as `todo <exact test name>  # <the item that owns the defect>`, or fix the defect.');
  for (const [name, where] of todoOffenders) {
    console.error(`  - ${name}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
    if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
  }
}
if (todoStale.size) {
  console.error('skip-gate: these allowlist todo entries outlived their todo - the test passes now, so the');
  console.error('entry is a lie and the defect it described is fixed. Delete the line.');
  for (const [name, where] of todoStale) {
    console.error(`  - ${name}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
  }
}
if (exempted.size) {
  console.log(`skip-gate: ${exempted.size} reason(s) exempt in CI by tests/skip-allowlist.txt: ${[...exempted].map((r) => `"${r}"`).join(', ')}`);
}
if (envOffenders.size) {
  console.error('skip-gate: in CI a skip that names an unset environment variable is a failure, not a skip.');
  console.error('The workflow exports the variables the suite reads, so a skip like this means the');
  console.error('export was lost, or this lane is running without the capability it is meant to have.');
  console.error('Fix the workflow. This reason cannot be allowed in tests/skip-allowlist.txt; if what is');
  console.error('really missing is something a hosted runner cannot have, say that instead, and mark the');
  console.error('line `# ci-exempt: <why>` so the exemption is printed on every run that uses it.');
  for (const [reason, where] of envOffenders) {
    console.error(`  - ${reason}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
    if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
  }
}
if (offenders.size) {
  console.error('skip-gate: these tests skipped for a reason tests/skip-allowlist.txt does not carry.');
  console.error('A lane that skips is not a lane that passed: install the missing capability, or add');
  console.error('the reason to the allowlist with the flag it stands for, in the same change.');
  for (const [reason, where] of offenders) {
    console.error(`  - ${reason}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
    if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
  }
}
if (!offenders.size && !envOffenders.size && !probeFailures && !todoOffenders.size && !todoStale.size && !emptyFiles.size) {
  console.log('skip-gate: every skip is accounted for in tests/skip-allowlist.txt, and every entry there proves its own absence');
  if (todosSeen) console.log('skip-gate: every todo is named there too, and no entry outlived its todo');
  process.exit(0);
}
process.exit(1);
