#!/usr/bin/env node
// The seven pinned leak fixtures, run where a push to main cannot miss them.
//
// The gap this closes: tests/smoke.txt has 70 suites and none of them is a leak test, and no workflow
// named these seven, so every leak number re-recorded this week was checked by a hand run in a lane
// and by nothing else. That is how b743cdb6, a fix that worked, stopped being on main and nothing
// went red.
//
// TWO DIRECTIONS, treated differently on purpose:
//   - a number that got WORSE fails this run. A regression has to be loud.
//   - a number that got BETTER is announced in the summary and passes. A silent improvement nobody
//     records is how a pin becomes a lie, and a suite that reds on an improvement teaches people to
//     update the pin without reading it.
//
// AND THE LIST IS CHECKED IN BOTH DIRECTIONS, because a list that can lose an entry silently is a
// runner rather than a gate: every tests/leak_*.test.js in the tree must be in FIXTURES, and every
// name in FIXTURES must be a file. Delete one entry and this goes red by name.
//
// The fixtures' own headers carry the number and the instrument, so a failure names the pair that
// moved rather than saying "a leak test failed".
//
// A NEW FIXTURE SHOULD MEASURE THROUGH tools/leak/measured.mjs, not through its own build-and-run.
// That tool builds, runs under a freshly built mtrack_live with a named environment, and refuses to
// print a block count unless the run built, exited 0, printed its `acc <n>` line and the counter
// loaded - four refusals, each naming which. It is the rule this runner applies one level up.
//
// THE SEVEN ARE NOT ON IT, and that is deliberate rather than an omission: this runner runs TEST
// FILES, and each of those builds and runs its own program, so a tool that builds and runs a program
// cannot wrap them. Rewriting them onto it would be a second author on files whose whole value is
// their provenance, and it would buy nothing that the assertion below does not already buy. Do not
// "fix" that by converting them.
import { spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// THE LIST IS THE TREE. Every tests/leak_*.test.js runs, so a new fixture cannot be forgotten and a
// deleted one cannot leave a stale entry - the two directions the seven-name list could drift in.
// A deliberate exclusion goes in EXCLUDED with its reason, and both directions are checked: an entry
// naming a file that is not there fails, and a reason-less entry fails.
const EXCLUDED = {
  // none today. If one is added, it carries the reason here, in the same shape BUILT_ELSEWHERE uses
  // in tests/vendor_loop_coverage.test.js: a list with a two-way enumeration is a rule, without one
  // it is a memory.
};

const inTree = readdirSync(join(root, 'tests')).filter((f) => /^leak_.*\.test\.js$/.test(f)).map((f) => `tests/${f}`).sort();
const FIXTURES = inTree.filter((f) => !(f in EXCLUDED));

const problems = [];
for (const [name, why] of Object.entries(EXCLUDED)) {
  if (!inTree.includes(name)) problems.push(`EXCLUDED names ${name}, which is not in the tree`);
  if (!why || typeof why !== 'string' || why.trim().length < 20) problems.push(`EXCLUDED entry ${name} has no reason worth the name`);
}
if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}

// THE PINS CARRY THEIR ENVIRONMENT. Six bytes between 7 / 4,220 and 7 / 4,226 is
// MALLOC_PERTURB_=170 versus nothing, and a pin compared across two environments drifts by exactly
// that much - which reads as a regression to whoever meets it first, or fires the announcement rule
// on noise. The fixtures' headers record these two variables; this runner sets them.
const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...FIXTURES], {
  cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '170' },
});

// A failure is a TAP `not ok` block; node prints the assertion's expected and actual inside it. The
// direction is decided by comparing the two numbers: larger is worse for blocks and bytes per
// iteration, which is what every one of these pins measures.
const lines = r.stdout.split('\n');
const worse = [], better = [];
for (let i = 0; i < lines.length; i += 1) {
  const m = /^not ok \d+ - (.*)$/.exec(lines[i]);
  if (!m) continue;
  const name = m[1];
  let block = '';
  for (let j = i + 1; j < Math.min(i + 30, lines.length); j += 1) {
    if (/^ok \d+ - |^not ok \d+ - /.test(lines[j])) break;
    block += lines[j] + '\n';
  }
  const exp = /expected: '?(-?\d+(?:\.\d+)?)'?/.exec(block);
  const act = /actual: '?(-?\d+(?:\.\d+)?)'?/.exec(block);
  if (exp && act && Number(act[1]) < Number(exp[1])) better.push(`${name}: ${exp[1]} -> ${act[1]}`);
  else if (exp && act) worse.push(`${name}: ${exp[1]} -> ${act[1]}`);
  else worse.push(`${name} (no numeric pair in the assertion; treated as worse, because an unreadable failure is not an improvement)`);
}

// A SUITE THAT PRODUCED NO RESULT IS NOT A SUITE THAT PASSED. Both of today's wrong readings came
// from a program that never ran its body: 1 block / 288 B from a build without --cap=args, and three
// fixtures that were headers with no body at all. A fixture that fails to build, refuses a
// capability, or dies before its loop either fails a test (caught above) or produces no test at all -
// so every suite must show at least one result line, and a number is only recorded from an assertion
// that actually ran.
const suitesSeen = new Set();
for (const line of lines) {
  const m = /^(?:ok|not ok) \d+ - (.*)$/.exec(line);
  if (m) suitesSeen.add(m[1]);
}
const silent = [];
for (const f of FIXTURES) {
  const stem = f.replace(/^tests\//, '').replace(/\.test\.js$/, '');
  if (![...suitesSeen].some((n) => n.includes(stem))) silent.push(f);
}
if (silent.length) {
  console.error('NO RESULT: these suites produced no test at all, so their pins were not checked:');
  for (const f of silent) console.error(`  ${f}`);
  console.error(r.stdout.slice(-4000));
  process.exit(1);
}

if (better.length) {
  console.log('BETTER - these moved in the right direction and pass, but the pin is now stale and should be re-recorded:');
  for (const b of better) console.log(`  ${b}`);
}
if (worse.length) {
  console.error('WORSE - these moved against the pin:');
  for (const w of worse) console.error(`  ${w}`);
  process.exit(1);
}
if (r.status !== 0 && !better.length) {
  console.error(`the fixtures exited ${r.status} without a numeric failure this runner can read; the log follows`);
  console.error(r.stdout.slice(-4000));
  process.exit(1);
}
console.log(`leak fixtures: ${FIXTURES.length} suites, every pin unchanged${better.length ? `, ${better.length} improved` : ''}`);
