// A DEVICE ASSERTION THAT COUNTS A LOG STRING MUST NAME A PRODUCER FOR THAT STRING - AND THE STRING
// MUST HAVE BEEN SEEN TO APPEAR IN A RUN, WHICH THIS TEST CANNOT CHECK FROM THE TREE ALONE.
//
// Two assertions in tools/device-tests-kbd.sh counted 'inset dispatch' - a string no code in this
// tree writes - and so read zero on every run. A count of zero is indistinguishable from a mechanism
// that never ran, so the rotation assertion could not pass, and it did not fail loudly on the day it
// was written: it failed on 2026-12-31 by taking a main landing's certification with it (run
// 53022513607, job 164179029558). The first of the two was found by hand and did not prompt the
// sweep that would have found the second, which is why this is a test and not a habit.
//
// THE RULE, in three parts:
//   1. every log-string count in a tools/device-tests-*.sh names an emitter that exists outside
//      tools/, tests/ and docs/ - the wrapper, the engine, an example program, or (for a string a
//      device tool produces) an allowlist entry that says WHICH producer;
//   2. where no real emitter can distinguish the claim, the assertion measures a shape or a value
//      instead, and says in one sentence why the log cannot answer it;
//   3. a count carries a positive control in the same run: something the product is known to emit,
//      grepped in the same capture, which fails loudly when that is zero too. tools/device-tests-
//      bridge.sh's 'harness-logcat-ready' marker and tools/device-tests-kbd.sh's 'startup marks
//      onCreate_ms=' are the two models. Parts 1 and 2 are checked here; part 3 is a review rule
//      because a script can carry a control that this file cannot tell from any other grep.
//
// AND NOTHING IS ADDED TO THE PRODUCT TO SATISFY A TEST. A wrapper that narrates itself so an
// assertion can count its lines is instrumentation read as diagnostics by the next person. Measure
// what the product already says, or measure the shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Strings a device script counts that no file in this tree produces, each with the producer that
// does. The reason must name it: an entry that says "external" makes the next sweep re-derive what
// this one already knew.
const EXTERNAL = {
  'harness-logcat-ready':
    'produced by the harness itself: tools/device-tests-bridge.sh runs `adb shell log -t ruu harness-logcat-ready` and then greps for it, which is a positive control rather than a claim about the product',
  'add device':
    'produced by `adb shell getevent -lp` on the device, the input device list, not by this tree',
  'reverting to SIG_DFL':
    'produced by libc/art on the device when a process dies on a signal, not by this tree',
  'FAIL record_start':
    'produced by the ok() helper in examples/bridge-device/main.ruu:196-206, which prints FAIL <check> | <detail> from the check name rather than from a literal',
  'kit_bench ready':
    'produced by the device fixture the kit run installs, examples/kit-bench/main.ruu:60, which prints it once the program has loaded and the three mask externs resolved; a fixture under tests/ is a legitimate producer when it is the artifact the device run installs rather than a test asserting its own string, and this sweep does not read tests/',
  // THE PLATFORM'S OWN STRINGS. Each of these is a field name in a dumpsys or a line the platform
  // prints, so its meaning belongs to the image rather than to this tree: a rename turns the count
  // into a zero, and the script reads that zero as the negative ("the IME was never shown", "the
  // permission was not granted"). Each is named with the command that produces it and the image it
  // was last seen on, and the assertions that read one go through tools/device-dumpsys-field.sh,
  // which fails the row when the FIELD is missing instead of returning a value.
  'mInputShown':
    'produced by `adb shell dumpsys input_method` on the device: the mInputShown= field, seen on the API 34 CI image (run 46cf877e, 1 Jan)',
  'mCurrentFocus':
    'produced by `adb shell dumpsys window` on the device: the mCurrentFocus= field, seen on the API 34 CI image (run 46cf877e, 1 Jan)',
  'mResumedActivity':
    'produced by `adb shell dumpsys activity activities` on the device: the mResumedActivity: field, seen on the API 34 CI image (run 46cf877e, 1 Jan); newer images print topResumedActivity instead, which is why the assertion accepts both',
  'Active default network':
    'produced by `adb shell dumpsys connectivity` on the device: the Active default network: field, seen on the API 34 CI image (run 46cf877e, 1 Jan)',
  'ACCESS_FINE_LOCATION: granted':
    'produced by `adb shell dumpsys package <pkg>` on the device: the requested-permissions block prints ACCESS_FINE_LOCATION: granted=, seen on the API 34 CI image (run 46cf877e, 1 Jan)',
  'requested permissions':
    'produced by `adb shell dumpsys package <pkg>` on the device: the requested permissions: section header, seen on the API 34 CI image (run 46cf877e, 1 Jan). tools/device-tests-biokey.sh prints this block rather than asserting on it',
  'EV_ABS':
    'produced by `adb shell getevent -lp` on the device: the kernel ABS capability lines. MEANINGLESS RATHER THAN WRONG - the string really is the kernel\'s, and the ptouch step already treats an empty capture as a capture failure (evdev_live), so do not "fix" this by pointing the count at a tree string',
  'ime applied from read: ime':
    'produced by the wrapper on wrapper/ime-inset-on-main (MainActivity.java:3411, step("ime applied from read: ime=" ...)); main does not carry that path yet, and the branch that needs this string fails when the build publishes no IME height',
};

const SOURCE = /\.(java|kt|ruu|c|h|rs|js|mjs|sh|xml|py|cpp|ll|json)$/;
const SKIP_DIRS = /^(tools|tests|docs|\.git|node_modules)\//;
const BINARY = /\.(md|dex|png|jpg|jpeg|zip|bundle|patch|lock|svg|jar|so|a|wasm)$/;

function corpus() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const rel = p.slice(root.length + 1);
      if (SKIP_DIRS.test(rel)) continue;
      // A VENDORED TREE IS NOT A PRODUCER. 'window flags=' was accepted for months because
      // vendor/sdl3/src/video/SDL_video.c contains the phrase, so the guard found a producer in a
      // third-party library that has nothing to do with the wrapper and the tick went green on a
      // string the shipped build never writes.
      if (/(^|\/)vendor(\/|$)/.test(rel)) continue;
      const st = statSync(p);
      if (st.isDirectory()) { if (name !== '.git' && name !== 'node_modules') walk(p); continue; }
      if (!SOURCE.test(name) || BINARY.test(name) || st.size > 3_000_000) continue;
      out.push({ path: rel, lines: readFileSync(p, 'utf8').split('\n') });
    }
  };
  walk(root);
  return out;
}

// The greps that read a log this run produced, and the plain-text head of each pattern. A pattern
// built out of a variable, a sed expression or a regex metacharacter head is not a log string and is
// skipped: this test is about strings a product has to emit, not about shell plumbing.
// THE QUOTES ARE PAIRED IN ORDER, not matched by a regex over each quote character. A line that
// carries a quoted escape - `tr -d '\r' | grep -o 'kit_bench ready'` - has an odd number of quotes
// before the string that matters, so a global match consumes the closing quote of one pair as the
// opening of the next and the real log string is never captured. That is how tools/device-tests-kit.sh
// passed this guard while counting 'kit_bench ready', a string no code in the tree produces: the
// guard measured nothing and said so with a green tick.
function quotedSegments(line) {
  const out = [];
  let open = -1;
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (open === -1) { if (c === "'" || c === '"') { open = i; q = c; } }
    else if (c === q) { out.push(line.slice(open + 1, i)); open = -1; }
  }
  return out;
}

// AND A DUMPSYS IS A LOG SOURCE. This filter used to name only logcat-shaped sources, so every
// assertion reading `dumpsys ... | grep` was outside this test by construction: a green tick said
// nothing about them. Thirteen strings in this battery belong to the platform image rather than to
// this tree, and each one turns a renamed field into a zero that reads as the negative.
const LOG_SOURCE = /logcat|RLOG|LC1|LC2|ruu_log|ruu-side-logcat|work-logcat|ptouch-logcat|"\$OUT|"\$SHOTS|dumpsys/;
function countedStrings() {
  const rows = [];
  for (const name of readdirSync(join(root, 'tools')).filter((f) => /^device-tests-.*\.sh$/.test(f)).sort()) {
    const lines = readFileSync(join(root, 'tools', name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.trimStart().startsWith('#')) return;
      // A dumpsys_field CALL IS A COUNT, and its second quoted argument is the field the device has to
      // print. Without this the helper would be a way of hiding a platform string from the guard.
      const viaHelper = /\bdumpsys_field\b/.test(line) && !line.trimStart().startsWith('dumpsys_field()');
      if (!viaHelper && (!line.includes('grep') || !LOG_SOURCE.test(line))) return;
      const lits = quotedSegments(line);
      if (viaHelper) {
        const lit = lits[1];
        if (!lit || lit.includes('$')) return;
        const head = lit.match(/^[A-Za-z][A-Za-z0-9_:. -]{5,}/);
        if (!head) return;
        const prefix = head[0].replace(/[ .:-]+$/, '');
        if (prefix.length < 6) return;
        rows.push({ where: `tools/${name}:${i + 1}`, prefix });
        return;
      }
      for (const lit of lits) {
        if (lit.includes('$') || lit.startsWith('s/') || lit.startsWith('%')) continue;
        const head = lit.match(/^[A-Za-z][A-Za-z0-9_:. -]{5,}/);
        if (!head) continue;
        const prefix = head[0].replace(/[ .:-]+$/, '');
        if (prefix.length < 6) continue;
        rows.push({ where: `tools/${name}:${i + 1}`, prefix });
      }
    });
  }
  return rows;
}

// THE LINE READ WITH `tail -1` IS NOT NECESSARILY THIS RUN'S LINE. Run 53113176024 judged a reboot by a
// boot line stamped 1798792726152 - 760 ms BEFORE the alarms were set and 210 s before the fire - because
// `tail -1` handed the script a line from an earlier boot, whose rearm=0/0 was true when it was written
// and said nothing about the reboot. No check on the string's producer can catch that: the string was
// fine, the line was stale. So it is its own rule. A value read as the last of a kind must be a value
// this run added, and the way this battery already says that is to count the lines of that kind before
// the event and require one more after it (tools/alarm-run.sh's reboot step, run_mode's done line).
//
// The allowlist is for reads that are NOT freshness claims. It is deliberately not checked for staleness
// in the other direction: an entry retires by deletion on the day the script stops needing it.
const TAIL_LAST_OK = {
  'alarmdemo selftest mode':
    'the line is printed by the same launch that printed the done line run_mode waited for: run_mode counts alarmdemo done mode=selftest before and requires one more, and the mode line comes first in that launch, so a stale one cannot be reached without the done-line count failing first (tools/alarm-run.sh:141 and :148)',
  'window flags':
    'a dead print: no build in this tree writes the string, and the emitter widening deletes the line from tools/device-tests-kbd.sh. This entry retires with the line, not with a change of mind',
  'ime applied from read: ime':
    'the value kept is the MAXIMUM applied IME height over the capture (apply_max, tools/device-tests-kbd.sh), not the last line: a line from an earlier launch in the same capture can only raise that maximum, and the capture carries its own positive control (startup marks onCreate_ms=) which fails the row when the capture belongs to no launch. apply_last is printed beside it and is not asserted on',
};

// The scripts that judge a device by a line it wrote: the battery, plus the alarm stage, which is where
// this rule was earned.
function deviceScripts() {
  return readdirSync(join(root, 'tools'))
    .filter((f) => /^(device-tests-.*|alarm-run)\.sh$/.test(f))
    .sort();
}

const LOG_ACCUM = /logcat|RLOG|LC1|LC2|ruu_log|ruu-side-logcat|work-logcat|ptouch-logcat|"\$OUT|"\$SHOTS/;

function tailLastReads() {
  const rows = [];
  for (const name of deviceScripts()) {
    const lines = readFileSync(join(root, 'tools', name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (line.trimStart().startsWith('#')) return;
      // app_log is the app's own log read through run-as, and it is a log source for this rule even
      // though it is a shell function rather than a path: the boot line that started this came through
      // it, and a rule that could not see that line would have been written for nothing.
      // A LOG IS A HISTORY AND A DUMPSYS IS A READING. This rule is about histories: a line that
      // accumulates across launches can be stale, while `dumpsys` is asked at the moment of the
      // question and cannot. So the sources here are the logcat-shaped ones plus app_log, the app's own
      // log read through run-as - which is the one the boot line came through, and a rule that could
      // not see that line would have been written for nothing.
      if (!line.includes('grep') || !(LOG_ACCUM.test(line) || /\bapp_log\b/.test(line))) return;
      if (!/\|\s*tail\s+-1\b/.test(line)) return;
      for (const lit of quotedSegments(line)) {
        if (lit.includes('$')) continue;
        const head = lit.match(/^[A-Za-z][A-Za-z0-9_:. -]{5,}/);
        if (!head) continue;
        const prefix = head[0].replace(/[ .:-]+$/, '');
        if (prefix.length < 6) continue;
        rows.push({ where: `tools/${name}:${i + 1}`, file: `tools/${name}`, prefix });
      }
    });
  }
  return rows;
}

const tree = corpus();

test('every log string a device script counts has a producer, or an allowlist entry naming one', () => {
  const missing = [];
  for (const { where, prefix } of countedStrings()) {
    if (EXTERNAL[prefix]) continue;
    const hit = tree.find((f) => f.lines.some((l) => l.includes(prefix)));
    if (!hit) missing.push(`${where} counts '${prefix}'`);
  }
  assert.deepEqual(missing, [],
    `device assertions counting a string no code produces: ${missing.join('; ')}. A count of zero is indistinguishable from a mechanism that never ran. Count the line the product really writes (with the file and line in a comment), or measure a shape or a value instead, or add an allowlist entry naming the producer`);
});

test('the allowlist names a producer for every entry and carries nothing stale', () => {
  for (const [prefix, reason] of Object.entries(EXTERNAL)) {
    assert.ok(/\S{8,}/.test(reason), `${prefix}: the allowlist entry has no reason`);
    assert.ok(/([A-Za-z0-9_.-]+\.[A-Za-z]+:[0-9]+)|adb shell|libc|helper|harness/.test(reason),
      `${prefix}: the allowlist entry must say WHICH producer, by path:line, command or mechanism - "${reason}" names none`);
  }
  const used = new Set(countedStrings().map((r) => r.prefix));
  const stale = Object.keys(EXTERNAL).filter((p) => !used.has(p));
  assert.deepEqual(stale, [], `allowlist entries no script uses any more: ${stale.join(', ')}. Delete them rather than leave a reason for a string nothing greps`);
});

test('a line read with tail -1 has a count beside it, so a stale line cannot pass as a fresh one', () => {
  const missing = [];
  for (const { where, file, prefix } of tailLastReads()) {
    if (TAIL_LAST_OK[prefix]) continue;
    const body = readFileSync(join(root, file), 'utf8');
    const counted = body.split('\n').some((l) => /grep\s+-[a-zA-Z]*c[a-zA-Z]*\b/.test(l) && l.includes(prefix));
    if (!counted) missing.push(`${where} takes the last '${prefix}' line with no count of that kind before it`);
  }
  assert.deepEqual(missing, [],
    `device assertions that would accept a line from an earlier run: ${missing.join('; ')}. Count the lines of that kind before the event and require one more after it, or read a value this run wrote rather than the last of a kind. If the read is not a freshness claim at all, add it to TAIL_LAST_OK with the reason`);
});
