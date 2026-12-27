#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// NO SCHEDULED LANE MAY GO QUIET, and until this file existed nothing in the tree noticed when one did.
//
// The incident this is written from: android-emulator-arm64 has carried a weekly cron since
// 2026-12-05 and has never run a single job. Its runner label, macos-14, is not a label GitHub
// supports any more, so every fire is recorded as `cancelled` with no runner assigned and no
// annotation on the job but one line - "The configuration 'macos-14-arm64-us-default' is not
// supported". GitHub does not treat a job it could not place as a failure, so the lane has produced
// no red, no mail and no record for three weeks. It was found on 2026-12-27 by reading the run
// history of a workflow the docs said was running.
//
// Every existing guard misses this shape:
//   - tools/ci/schedule-verdict.mjs judges ci.yml's schedule only, and only its recency;
//   - tests/device_gate.test.js and the other workflow tests read the tree, not the runs;
//   - every pull-request gate runs the workflows a PR touches, and a lane that never starts is
//     touched by nothing.
//
// The second shape, added the same morning: a job that runs past its own declared `timeout-minutes`
// and is not killed. A job is supposed to be killed by the runner at that number; when it is not,
// the run list shows an ordinary in-progress row and nothing is red, so a two-hour job against a
// declared sixty reads exactly like a job that is going well. This guard reads the declared number
// out of the workflow file and compares it with the elapsed time of each recent job, because the
// declared number is the contract the job made with itself.
//
// What it judges. For every workflow file with a `schedule:` trigger there must be a completed run
// of that schedule inside the lane's own window. A lane whose red is its own output (a reporter,
// declared in its file with `# scheduled-lane: reporter`) is held to "it ran and completed", because
// for a reporter a red run is the verdict it exists to produce, and requiring green from it would
// make the guard noise. Every other lane is held to "it ran and succeeded", because a lane that has
// not succeeded in a week is either silent or broken and both need a name.
//
// The window comes from the lane's own crons and not from one number for everybody: the longest gap
// between two consecutive fires, doubled, floored at 7 days. A daily lane therefore gets 7 days and
// the weekly arm64 lane gets 14. The doubling is not slack, it is measured: this repository's own
// workflow comments record GitHub firing the suite-walk cron 17h33m, 19h59m and 10h43m late, and a
// window of exactly one period would report the scheduler's delay as a dead lane. A lane that has
// never succeeded has no success in any window, so widening cannot hide the case this exists for.
//
// A cancelled run is not a success and it is not a red: it is time spent to learn nothing. A run
// still in progress does not clear a finding either, because the lane this was written for was in
// progress every week and cancelled every time.
//
// A lane younger than its own window is not a finding. nightly-verdict.yml landed on 2026-12-26 and
// its first fire is due at 06:30 UTC on the 27th; reporting it as silent before its first fire would
// be the same class of error as reporting the arm64 lane as green.
//
// TWO DEFECTS THIS FILE HAD ON THE WAY IN, kept here because the next person to write a checker in
// this tree will have them too, and both were found by the guard's own cases rather than by review:
//   1. Matching a job to its declared timeout by key prefix attributed the matrix lanes of ci.yml's
//      `test-lanes` job (180 minutes) to the `test` job (20 minutes) and reported fourteen jobs as
//      overruns that were inside their contract. A key is not a name: the declared name is a
//      template and has to be matched as one, with the more specific job winning.
//   2. Dating a lane by its file's last edit exempted ci.yml, edited the day before, from a nightly
//      that had produced no success since 19 December. What matters is when the schedule first
//      existed, not when somebody last touched the file.
// Both are the same shape as the lane this file was written for: a record that describes something
// other than the thing it is attached to.
//
// Usage:
//   node tools/ci/lane-silence.mjs --self-test          prove the detector on recorded cases only
//   node tools/ci/lane-silence.mjs --live               self-test, then the live query
//   node tools/ci/lane-silence.mjs --fixtures FILE      judge a recorded manifest (offline)
//   node tools/ci/lane-silence.mjs --live --now ISO     pin the clock, for a replayed judgement
//
// Exit codes are distinct on purpose, because a check whose failure mode is "I could not measure"
// must not report the same word as one that measured and passed:
//   0  every lane inside its window (findings, if any, were none)
//   1  findings: the lanes named above have not produced what they claim to produce
//   2  PRECONDITION: the guard could not measure (no token, unreadable cron, unreadable manifest)

import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const API = 'https://api.github.com';
const REPO = process.env.GITHUB_REPOSITORY || 'Mohamed-Ashraf-Ai-Dev/ruu-lang';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const ROOT = process.env.GITHUB_WORKSPACE || process.cwd();
const WORKFLOW_DIR = '.github/workflows';
const FLOOR_DAYS = 7;
const HORIZON_DAYS = 62;
const RUN_PAGE = 30;

// ---------------------------------------------------------------- workflow files

// The cron lines and the lane's own declared contract, read out of the file rather than from a
// list in this script: a lane added tomorrow is judged without anybody remembering to add it here.
export function laneFromWorkflowText(text) {
  const scheduled = /^\s*schedule:\s*$/m.test(text);
  const crons = [];
  const re = /^\s*-\s*cron:\s*['"]?([^'"\n#]+?)['"]?\s*(?:#.*)?$/gm;
  let m;
  while ((m = re.exec(text)) !== null) crons.push(m[1].trim());
  const reporter = /^#\s*scheduled-lane:\s*reporter\b/m.test(text);
  return { scheduled, crons, reporter };
}

// The declared contract of each job: its key, the `name:` it publishes, and its `timeout-minutes`.
// Read with the file's own indentation rather than a YAML parser, which is what every other
// workflow reader in this tree does; a job that declares no timeout is not judged, because GitHub's
// default is six hours and this guard is about a lane contradicting a number it wrote down itself.
export function jobTimeouts(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start === -1) return [];
  const out = [];
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) { cur = { key: key[1], name: null, timeout: null }; out.push(cur); continue; }
    if (!cur) continue;
    const name = /^ {4}name:\s*(.+?)\s*$/.exec(line);
    if (name) { cur.name = name[1].replace(/^['"]|['"]$/g, ''); continue; }
    const t = /^ {4}timeout-minutes:\s*(\d+)\s*$/.exec(line);
    if (t) cur.timeout = Number(t[1]);
  }
  return out.filter((j) => j.timeout !== null);
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The API names a job by its `name:` with the matrix values substituted, so a declared name is a
// template: "test lane ${{ matrix.lane }} of 6 (node ${{ matrix.node }})" is the job that reports as
// "test lane 0 of 6 (node 22)". Matching on the key alone is not enough and is actively wrong here:
// `test` is a prefix of "test lane 0 of 6 (node 22)", and ci.yml has both a `test` job (20 minutes)
// and a `test-lanes` job (180 minutes), so a prefix match reported a correct 32-minute job as a
// 20-minute overrun. The template is matched first, then an exact key, then the longest key that is
// a prefix, so a more specific job always wins.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function namePattern(name) {
  const parts = String(name).split(/\$\{\{[^}]*\}\}/).map(norm);
  return new RegExp(`^${parts.map(esc).join('.+')}$`);
}
export function declaredFor(jobName, declared) {
  const n = norm(jobName);
  const tpl = declared.filter((d) => d.name && namePattern(d.name).test(n));
  if (tpl.length > 0) return tpl.sort((a, b) => b.key.length - a.key.length)[0];
  const exact = declared.find((d) => norm(d.key) === n);
  if (exact) return exact;
  const pref = declared.filter((d) => n.startsWith(norm(d.key))).sort((a, b) => norm(b.key).length - norm(a.key).length);
  return pref[0] || null;
}

// ---------------------------------------------------------------- cron

function parseField(field, lo, hi) {
  const set = new Set();
  for (const part of field.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return null;
    let start;
    let end;
    if (range === '*') {
      start = lo;
      end = hi;
    } else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number);
      start = a;
      end = b;
    } else {
      const a = Number(range);
      start = a;
      end = stepText === undefined ? a : hi;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    if (start < lo || end > hi || start > end) return null;
    for (let v = start; v <= end; v += step) set.add(v);
  }
  return set;
}

export function parseCron(expr) {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const minutes = parseField(f[0], 0, 59);
  const hours = parseField(f[1], 0, 23);
  const doms = parseField(f[2], 1, 31);
  const months = parseField(f[3], 1, 12);
  const dows = parseField(f[4], 0, 7);
  if (!minutes || !hours || !doms || !months || !dows) return null;
  if (dows.has(7)) dows.add(0);
  return { minutes, hours, doms, months, dows, domStar: f[2] === '*', dowStar: f[4] === '*' };
}

// Every fire in the horizon, in minutes. Small enough to enumerate: 62 days is 89,280 minutes per
// lane and a cron that fires inside that horizon always has its maximum gap inside it too.
function fires(parsed, fromMs, days) {
  const out = [];
  const start = new Date(fromMs);
  start.setUTCSeconds(0, 0);
  for (let i = 0; i < days * 1440; i++) {
    const t = start.getTime() + i * 60000;
    const d = new Date(t);
    if (!parsed.months.has(d.getUTCMonth() + 1)) continue;
    if (!parsed.minutes.has(d.getUTCMinutes())) continue;
    if (!parsed.hours.has(d.getUTCHours())) continue;
    const domHit = parsed.doms.has(d.getUTCDate());
    const dowHit = parsed.dows.has(d.getUTCDay());
    // Standard cron: when both day fields are restricted a day matches either of them.
    const dayHit = parsed.domStar && parsed.dowStar ? true : parsed.domStar ? dowHit : parsed.dowStar ? domHit : domHit || dowHit;
    if (dayHit) out.push(t);
  }
  return out;
}

// The lane's own period: the longest gap between two consecutive fires, in days, rounded up. A lane
// with two crons is judged by the union, so adding a second cron cannot narrow the window.
export function periodDays(crons, fromMs) {
  const all = [];
  for (const c of crons) {
    const p = parseCron(c);
    if (!p) return { ok: false, cron: c };
    all.push(...fires(p, fromMs, HORIZON_DAYS));
  }
  if (all.length < 2) return { ok: false, cron: crons.join(' ') };
  all.sort((a, b) => a - b);
  let worst = 0;
  for (let i = 1; i < all.length; i++) worst = Math.max(worst, all[i] - all[i - 1]);
  return { ok: true, days: Math.ceil(worst / 864e5) };
}

export function windowDays(crons, fromMs) {
  const p = periodDays(crons, fromMs);
  if (!p.ok) return { ok: false, cron: p.cron };
  return { ok: true, days: Math.max(FLOOR_DAYS, 2 * p.days), period: p.days };
}

// ---------------------------------------------------------------- the judgement

const when = (r) => new Date(r.updated_at ?? r.created_at ?? 0).getTime();
const completed = (r) => r.status === 'completed';

// One lane, one verdict. `lane` carries what the file says; `runs` is the API's own answer for
// `?event=schedule`; `fileDate` is when the file last landed, which is how a new lane is exempted.
export function judgeLane(lane, nowMs) {
  const w = windowDays(lane.crons, nowMs);
  if (!w.ok) return { verdict: 'unmeasurable', lane, reason: `cron ${w.cron} could not be parsed, so the window is unknown` };
  const from = nowMs - w.days * 864e5;
  const sched = (lane.runs || []).filter((r) => r.event === undefined || r.event === 'schedule');
  const done = sched.filter(completed);
  const successes = done.filter((r) => r.conclusion === 'success').filter((r) => when(r) >= from);
  const lastDone = done.slice().sort((a, b) => when(b) - when(a))[0];
  const lastAny = sched.slice().sort((a, b) => when(b) - when(a))[0];

  const cancelledInWindow = done.filter((r) => r.conclusion === 'cancelled').filter((r) => when(r) >= from)
    .sort((a, b) => when(b) - when(a));
  const base = { lane, windowDays: w.days, periodDays: w.period, lastDone, lastAny, from, cancelledInWindow };

  if (lane.fileDate && nowMs - lane.fileDate < w.days * 864e5) {
    return { ...base, verdict: 'new', reason: `the file landed ${new Date(lane.fileDate).toISOString()}, less than its ${w.days}-day window ago; its first fire has not had time to fail` };
  }
  if (successes.length > 0) return { ...base, verdict: 'ok', reason: `succeeded ${successes.length} time(s) inside the window, most recently ${new Date(when(successes[0])).toISOString()}` };
  if (lane.reporter) {
    const inWindow = done.filter((r) => when(r) >= from);
    if (inWindow.length > 0) return { ...base, verdict: 'ok', reason: `a reporter: it completed ${inWindow.length} time(s) inside the window, most recently ${inWindow[0].conclusion}` };
    return { ...base, verdict: 'no-run', reason: `a reporter, and it has no completed run inside its ${w.days}-day window` };
  }
  if (done.length === 0) return { ...base, verdict: 'no-run', reason: `no completed run of this schedule exists${sched.length ? ` (${sched.length} started, none completed)` : ' at all'}` };
  return { ...base, verdict: 'no-success', reason: `no successful run inside its ${w.days}-day window` };
}

const hms = (ms) => `${Math.floor(ms / 3600000)}h${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}m${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}s`;
const runWords = (r) => (r ? `run ${r.id} ended ${r.conclusion} at ${new Date(when(r)).toISOString()}` : 'no scheduled run exists');

// How often the lane is supposed to run, in the words a reader can act on: a cancelled night costs a
// day on a daily lane and a week on a weekly one, and the two are not the same finding.
const periodWord = (days) => (days === 1 ? 'daily' : days === 7 ? 'weekly' : `every ${days} days`);

// The cancellations inside the window, named by run id and instant. "No success in seven days" is a
// symptom; "seven scheduled runs cancelled, 19 to 25 Dec, then one red on 26 Dec" is a diagnosis, and
// the difference decides whether the reader goes looking for a canceller.
function cancelledWords(runs) {
  if (!runs || runs.length === 0) return '';
  const shown = runs.slice(0, 5).map((r) => `${r.id} at ${new Date(when(r)).toISOString()}`);
  const more = runs.length > shown.length ? ` and ${runs.length - shown.length} more` : '';
  return `; ${runs.length} scheduled run(s) cancelled inside the window: ${shown.join(', ')}${more}`;
}

function findingLine(j, annotations) {
  const notes = (annotations || []).filter(Boolean).slice(0, 3);
  const tail = notes.length ? `; annotation: ${notes.join(' | ')}` : '';
  return `${j.lane.name} (${j.lane.path}, ${periodWord(j.periodDays)}): ${j.reason}. Last scheduled ${runWords(j.lastDone ?? j.lastAny)}${cancelledWords(j.cancelledInWindow)}${tail}`;
}

// One job, one contract. `lane.jobs` are the job records the API returned for the lane's recent
// scheduled runs; `lane.timeouts` are the declared numbers from the file.
export function judgeTimeouts(lane, nowMs) {
  const findings = [];
  const notes = [];
  const declared = lane.timeouts || [];
  if (declared.length === 0) return { findings, notes };
  for (const job of lane.jobs || []) {
    const d = declaredFor(job.name, declared);
    if (!d) { notes.push(`${lane.name}: job "${job.name}" in run ${job.run_id} matches no declared job, so its timeout is unjudged`); continue; }
    if (!job.started_at) continue;
    const start = T(job.started_at);
    const end = job.completed_at ? T(job.completed_at) : nowMs;
    const ms = end - start;
    const minutes = ms / 60000;
    // A job somebody cancelled is a job already dealt with by a person; the finding is the job that
    // nobody stopped and that the runner did not stop either.
    if (job.conclusion === 'cancelled') continue;
    if (minutes <= d.timeout) continue;
    findings.push({
      lane,
      verdict: 'timeout',
      // Both ends are printed in UTC and the elapsed time is derived from them, so the arithmetic in
      // the finding can be checked without knowing the reader's clock or mine. A duration quoted
      // against a timestamp read in the wrong zone is how a 25-minute job was reported as 2h07m.
      line: `${lane.name} (${lane.path}): job "${job.name}" in run ${job.run_id} started ${new Date(start).toISOString()}${job.completed_at ? ` and completed ${new Date(end).toISOString()}` : ` and is still going at ${new Date(nowMs).toISOString()}`}, elapsed ${hms(ms)}, against a declared timeout-minutes of ${d.timeout}: the runner did not kill it`,
    });
  }
  return { findings, notes };
}

// A cancelled scheduled run is its own finding, not a gap. Before this, a cancelled night was
// silently not-a-success and the lane only spoke once it had missed a whole window, which is how
// seven cancelled nights in a row went unmentioned. The window is 36 hours: it covers a daily lane's
// most recent fire and reaches back over the previous night, and it is short enough that the finding
// arrives the morning after rather than a week later.
const CANCELLED_RECENT_HOURS = 36;

export function judgeCancelled(lane, nowMs) {
  const findings = [];
  const from = nowMs - CANCELLED_RECENT_HOURS * 3600e3;
  const recent = (lane.runs || [])
    .filter((r) => r.conclusion === 'cancelled' && completed(r) && when(r) >= from)
    .sort((a, b) => when(b) - when(a));
  for (const r of recent.slice(0, 3)) {
    findings.push({
      lane,
      verdict: 'cancelled-run',
      line: `${lane.name} (${lane.path}, ${periodWord(periodDays(lane.crons, nowMs).days || 1)}): scheduled run ${r.id} was CANCELLED at ${new Date(when(r)).toISOString()}${r.created_at ? ` (created ${new Date(r.created_at).toISOString()})` : ''}. A cancelled run is not a zero and not a red: it is time spent to learn nothing, and nothing in this repository can cancel a schedule run, so the canceller is a token outside the tree or a person`,
    });
  }
  return findings;
}

export function judgeAll(lanes, nowMs) {
  const findings = [];
  const notes = [];
  const preconditions = [];
  for (const lane of lanes) {
    const t = judgeTimeouts(lane, nowMs);
    findings.push(...t.findings);
    findings.push(...judgeCancelled(lane, nowMs));
    notes.push(...t.notes.map((line) => ({ line })));
    const j = judgeLane(lane, nowMs);
    if (j.verdict === 'unmeasurable') preconditions.push({ ...j, line: `${lane.name} (${lane.path}): PRECONDITION - ${j.reason}` });
    else if (j.verdict === 'ok' || j.verdict === 'new') notes.push({ ...j, line: `${lane.name}: ${j.verdict.toUpperCase()} - ${j.reason}` });
    else findings.push({ ...j, line: findingLine(j, lane.annotations) });
  }
  return { findings, notes, preconditions };
}

// ---------------------------------------------------------------- self-test

// The cases are the incidents, by id and by time, not illustrations of them. A detector nobody has
// watched go red is a detector whose green means nothing.
const T = (s) => new Date(s).getTime();
const SELFTEST_NOW = T('2026-12-27T09:30:00Z');

const SELFTEST_CASES = [
  {
    name: 'the arm64 lane, exactly as the API reported it',
    lane: {
      name: 'android-emulator-arm64',
      path: '.github/workflows/android-emulator-arm64.yml',
      crons: ['30 2 * * 0'],
      runs: [
        { id: 52085812840, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-27T09:07:49Z', updated_at: '2026-12-27T09:07:50Z' },
        { id: 50602241064, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-20T08:31:26Z', updated_at: '2026-12-20T08:33:46Z' },
        { id: 49133624063, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-13T16:22:34Z', updated_at: '2026-12-13T16:24:00Z' },
        { id: 47639687042, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-06T10:40:20Z', updated_at: '2026-12-06T10:41:00Z' },
      ],
      annotations: ["The configuration 'macos-14-arm64-us-default' is not supported"],
    },
    expect: 'finding',
    must: ['android-emulator-arm64', '52085812840', 'cancelled', 'macos-14-arm64-us-default'],
  },
  {
    name: 'the nightly suite, red since the 26th and cancelled for a week before that',
    lane: {
      name: 'CI',
      path: '.github/workflows/ci.yml',
      crons: ['0 3 * * *'],
      runs: [
        { id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'failure', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T11:20:00Z' },
        { id: 51764033666, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-25T09:36:03Z', updated_at: '2026-12-25T10:13:47Z' },
      ],
      annotations: ['conformance (node 22) / Lane gate: process completed with exit code 1'],
    },
    expect: 'finding',
    must: ['CI', '51926269139', 'failure', 'Lane gate'],
  },
  {
    name: 'a daily lane that succeeded yesterday',
    lane: {
      name: 'android-emulator',
      path: '.github/workflows/android-emulator.yml',
      crons: ['30 2 * * *'],
      runs: [
        { id: 52085379149, event: 'schedule', status: 'in_progress', conclusion: null, created_at: '2026-12-27T09:04:06Z', updated_at: '2026-12-27T09:04:06Z' },
        { id: 51924226315, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T08:50:54Z', updated_at: '2026-12-26T09:30:00Z' },
      ],
    },
    expect: 'note',
    must: ['android-emulator: OK'],
  },
  {
    name: 'a reporter whose last run was red: that red is its output, not silence',
    lane: {
      name: 'pr watchdog',
      path: '.github/workflows/pr-watchdog.yml',
      crons: ['47 4 * * *'],
      reporter: true,
      runs: [{ id: 51940004016, event: 'schedule', status: 'completed', conclusion: 'failure', created_at: '2026-12-26T11:17:25Z', updated_at: '2026-12-26T11:18:00Z' }],
    },
    expect: 'note',
    must: ['pr watchdog: OK', 'most recently failure'],
  },
  {
    name: 'a reporter that has stopped running altogether',
    lane: {
      name: 'pr watchdog',
      path: '.github/workflows/pr-watchdog.yml',
      crons: ['47 4 * * *'],
      reporter: true,
      runs: [{ id: 51940004016, event: 'schedule', status: 'completed', conclusion: 'failure', created_at: '2026-12-01T11:17:25Z', updated_at: '2026-12-01T11:18:00Z' }],
    },
    expect: 'finding',
    must: ['no completed run inside'],
  },
  {
    name: 'a lane that landed inside its window: exempt, and said so rather than passing quietly',
    lane: {
      name: 'nightly verdict',
      path: '.github/workflows/nightly-verdict.yml',
      crons: ['30 6 * * *'],
      runs: [],
      fileDate: T('2026-12-26T12:00:00Z'),
    },
    expect: 'note',
    must: ['NEW', 'first fire has not had time to fail'],
  },
  {
    name: 'a weekly lane whose success is ten days old: inside its doubled window',
    lane: {
      name: 'weekly',
      path: '.github/workflows/weekly.yml',
      crons: ['30 2 * * 0'],
      runs: [{ id: 1, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-17T10:00:00Z' }],
    },
    expect: 'note',
    must: ['weekly: OK'],
  },
  {
    name: 'a daily lane whose success is ten days old: outside its window',
    lane: {
      name: 'daily',
      path: '.github/workflows/daily.yml',
      crons: ['30 2 * * *'],
      runs: [{ id: 2, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-17T09:00:00Z', updated_at: '2026-12-17T10:00:00Z' }],
    },
    expect: 'finding',
    must: ['no successful run inside its 7-day window'],
  },
  {
    name: 'a job still running past its own declared timeout-minutes',
    lane: {
      name: 'nightly device',
      path: '.github/workflows/nightly-device.yml',
      crons: ['30 2 * * *'],
      runs: [{ id: 52085379149, event: 'schedule', status: 'in_progress', conclusion: null, created_at: '2026-12-27T09:04:06Z', updated_at: '2026-12-27T09:04:06Z' }],
      timeouts: [{ key: 'emulator', name: null, timeout: 60 }],
      jobs: [{ run_id: 52085379149, name: 'emulator', status: 'in_progress', conclusion: null, started_at: '2026-12-27T06:00:00Z', completed_at: null }],
    },
    expect: 'finding',
    must: ['job "emulator" in run 52085379149', 'started 2026-12-27T06:00:00.000Z', 'still going at 2026-12-27T09:30:00.000Z', 'elapsed 3h30m00s', 'declared timeout-minutes of 60', 'did not kill it'],
  },
  {
    name: 'a job that finished well inside its declared timeout: no finding',
    lane: {
      name: 'nightly device',
      path: '.github/workflows/nightly-device.yml',
      crons: ['30 2 * * *'],
      runs: [{ id: 51924226315, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T08:50:54Z', updated_at: '2026-12-26T09:14:29Z' }],
      timeouts: [{ key: 'emulator', name: null, timeout: 60 }],
      jobs: [{ run_id: 51924226315, name: 'emulator', status: 'completed', conclusion: 'success', started_at: '2026-12-26T08:51:02Z', completed_at: '2026-12-26T09:14:29Z' }],
    },
    expect: 'note',
    must: ['nightly device: OK'],
  },
  {
    name: 'a job a person cancelled after it ran long: dealt with, not a finding',
    lane: {
      name: 'nightly device',
      path: '.github/workflows/nightly-device.yml',
      crons: ['30 2 * * *'],
      runs: [{ id: 52085379149, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-27T09:04:06Z', updated_at: '2026-12-27T09:12:29Z' }],
      timeouts: [{ key: 'emulator', name: null, timeout: 5 }],
      jobs: [{ run_id: 52085379149, name: 'emulator', status: 'completed', conclusion: 'cancelled', started_at: '2026-12-27T09:04:12Z', completed_at: '2026-12-27T09:12:29Z' }],
    },
    expect: 'finding',
    must: ['no successful run inside its 7-day window'],
    mustNot: ['declared timeout-minutes'],
  },
  {
    name: 'a job whose name matches no declared job is said to be unjudged, not passed',
    lane: {
      name: 'nightly device',
      path: '.github/workflows/nightly-device.yml',
      crons: ['30 2 * * *'],
      runs: [{ id: 51924226315, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T08:50:54Z', updated_at: '2026-12-26T09:14:29Z' }],
      timeouts: [{ key: 'emulator', name: null, timeout: 60 }],
      jobs: [{ run_id: 51924226315, name: 'something else entirely', status: 'completed', conclusion: 'success', started_at: '2026-12-26T08:51:02Z', completed_at: '2026-12-26T12:14:29Z' }],
    },
    expect: 'note',
    must: ['matches no declared job'],
  },
  {
    name: 'a matrix lane is judged by its own job, not by the shorter job whose key is its prefix',
    lane: {
      name: 'CI',
      path: '.github/workflows/ci.yml',
      crons: ['0 3 * * *'],
      runs: [{ id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T09:52:24Z' }],
      timeouts: [
        { key: 'test', name: 'test (node ${{ matrix.node }})', timeout: 20 },
        { key: 'test-lanes', name: 'test lane ${{ matrix.lane }} of 6 (node ${{ matrix.node }})', timeout: 180 },
      ],
      jobs: [{ run_id: 51926269139, name: 'test lane 1 of 6 (node 22)', status: 'completed', conclusion: 'success', started_at: '2026-12-26T09:10:34Z', completed_at: '2026-12-26T09:52:24Z' }],
    },
    expect: 'note',
    must: ['CI: OK'],
    mustNot: ['declared timeout-minutes of 20'],
  },
  {
    name: 'a scheduled run cancelled in the last 36 hours is its own finding, even when the lane succeeded inside its window',
    lane: {
      name: 'CI',
      path: '.github/workflows/ci.yml',
      crons: ['0 3 * * *'],
      runs: [
        { id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T09:52:24Z' },
        { id: 52085812840, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-26T23:10:00Z', updated_at: '2026-12-26T23:47:00Z' },
      ],
    },
    expect: 'finding',
    must: ['CI (.github/workflows/ci.yml, daily)', 'run 52085812840 was CANCELLED at 2026-12-26T23:47:00.000Z', 'created 2026-12-26T23:10:00.000Z', 'token outside the tree or a person'],
  },
  {
    name: 'a cancellation older than 36 hours is not a fresh finding, and the window still reports it as a diagnosis',
    lane: {
      name: 'CI',
      path: '.github/workflows/ci.yml',
      crons: ['0 3 * * *'],
      runs: [
        { id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'failure', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T09:52:24Z' },
        { id: 51764033666, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-25T09:36:03Z', updated_at: '2026-12-25T10:13:47Z' },
      ],
    },
    expect: 'finding',
    must: ['no successful run inside its 7-day window', '1 scheduled run(s) cancelled inside the window: 51764033666 at 2026-12-25T10:13:47.000Z'],
    mustNot: ['was CANCELLED at'],
  },
  {
    name: 'a cron this guard cannot read is a precondition, not a pass',
    lane: { name: 'broken', path: '.github/workflows/broken.yml', crons: ['every so often'], runs: [] },
    expect: 'precondition',
    must: ['could not be parsed'],
  },
];

function selfTest() {
  let failed = 0;
  for (const c of SELFTEST_CASES) {
    const { findings, notes, preconditions } = judgeAll([c.lane], SELFTEST_NOW);
    const lines = [...preconditions, ...findings, ...notes].map((f) => f.line).join('\n');
    const got = preconditions.length > 0 ? 'precondition' : findings.length === 0 ? (notes.length ? 'note' : 'clean') : 'finding';
    const ok = got === c.expect
      && (c.must || []).every((s) => lines.includes(s))
      && (c.mustNot || []).every((s) => !lines.includes(s));
    if (!ok) {
      failed++;
      console.log(`SELFTEST FAIL - ${c.name}: expected ${c.expect}${c.must ? ` naming ${c.must.join(', ')}` : ''}${c.mustNot ? ` and never saying ${c.mustNot.join(', ')}` : ''}, got ${got}: ${lines}`);
    }
  }
  console.log(`selftest: ${SELFTEST_CASES.length - failed}/${SELFTEST_CASES.length} cases`);
  return failed;
}

// ---------------------------------------------------------------- live

async function call(path) {
  const res = await fetch(`${API}${path}`, {
    headers: { authorization: `token ${TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'ruu-lane-silence' },
  });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// When this lane's schedule first existed, not when the file was last edited: ci.yml was edited
// yesterday to fix an input type, and dating the lane from that edit would exempt a nightly that has
// produced no success since 19 Dec. -S counts the string, --reverse takes the first commit that
// changed it, so an edit that leaves `schedule:` alone does not move the date.
function fileDate(path) {
  try {
    const out = execFileSync('git', ['log', '--reverse', '--format=%cI', '-S', 'schedule:', '--', path], { cwd: ROOT, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean);
    if (out.length === 0) return null;
    return new Date(out[0]).getTime();
  } catch {
    return null;
  }
}

async function liveLanes() {
  const dir = join(ROOT, WORKFLOW_DIR);
  if (!existsSync(dir)) throw new Error(`${dir} is not in the checkout, so no lane can be read`);
  const list = await call(`/repos/${REPO}/actions/workflows?per_page=100`);
  const lanes = [];
  for (const wf of list.workflows || []) {
    if (!wf.path.startsWith(`${WORKFLOW_DIR}/`)) continue;
    const file = join(ROOT, wf.path);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    const { scheduled, crons, reporter } = laneFromWorkflowText(text);
    if (!scheduled || crons.length === 0) continue;
    const runs = await call(`/repos/${REPO}/actions/workflows/${wf.id}/runs?event=schedule&per_page=${RUN_PAGE}`);
    lanes.push({
      name: wf.name,
      path: wf.path,
      crons,
      reporter,
      fileDate: fileDate(wf.path),
      runs: runs.workflow_runs || [],
      annotations: [],
      timeouts: jobTimeouts(text),
      jobs: [],
    });
  }
  return lanes;
}

// The annotation is where the reason lives: the arm64 lane's whole cause is one line attached to a
// job that never ran. Fetched only for a lane that already failed the window test, so a healthy run
// costs one request per lane and a broken one costs two.
async function annotationsFor(lane) {
  const last = (lane.runs || []).filter(completed).sort((a, b) => when(b) - when(a))[0];
  if (!last) return [];
  try {
    const jobs = await call(`/repos/${REPO}/actions/runs/${last.id}/jobs`);
    const failures = [];
    const other = [];
    for (const job of (jobs.jobs || []).slice(0, 3)) {
      const a = await call(`/repos/${REPO}/check-runs/${job.id}/annotations`);
      for (const item of a || []) {
        if (!item.message) continue;
        // The Node 20 deprecation warning is attached to almost every run in this tree and says
        // nothing about why the lane failed; a finding whose three lines are all that warning is a
        // finding nobody can act on.
        if (/Node\.js \d+ is deprecated/.test(item.message)) continue;
        (item.annotation_level === 'failure' ? failures : other).push(item.message);
      }
    }
    return [...failures, ...other].slice(0, 3);
  } catch {
    return [];
  }
}

// The recent jobs of a lane, for the timeout contract. Bounded to the newest three scheduled runs:
// the question is whether a job is over its declared number now, not an audit of every run.
async function jobsFor(lane) {
  const recent = (lane.runs || []).slice().sort((a, b) => when(b) - when(a)).slice(0, 3);
  const out = [];
  for (const run of recent) {
    try {
      const jobs = await call(`/repos/${REPO}/actions/runs/${run.id}/jobs`);
      for (const job of jobs.jobs || []) {
        out.push({ run_id: run.id, name: job.name, status: job.status, conclusion: job.conclusion, started_at: job.started_at, completed_at: job.completed_at });
      }
    } catch {
      // A run whose jobs cannot be read is not evidence either way; the lane's window verdict stands
      // on its own and this guard does not turn a failed read into a pass.
    }
  }
  return out;
}

// ---------------------------------------------------------------- main

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i === -1 ? dflt : args[i + 1]; };
const nowMs = T(opt('now', new Date().toISOString()));

const summary = [];
function say(line) { console.log(line); summary.push(line); }

if (has('--self-test') || has('--live')) {
  const failed = selfTest();
  if (failed > 0) { console.error(`lane-silence: FAIL - the detector failed its own ${failed} case(s), so its live verdict would mean nothing`); process.exit(1); }
  if (has('--self-test')) process.exit(0);
}

let lanes;
const fixtures = opt('fixtures');
if (fixtures) {
  let body;
  try { body = JSON.parse(readFileSync(fixtures, 'utf8')); } catch (e) { console.error(`lane-silence: PRECONDITION - cannot read ${fixtures}: ${e.message}`); process.exit(2); }
  lanes = Array.isArray(body) ? body : body.lanes;
  if (!Array.isArray(lanes)) { console.error('lane-silence: PRECONDITION - the manifest has no lanes array'); process.exit(2); }
  for (const l of lanes) if (l.fileDate && typeof l.fileDate === 'string') l.fileDate = T(l.fileDate);
} else if (has('--live')) {
  if (!TOKEN) { console.error('lane-silence: PRECONDITION - no GITHUB_TOKEN, so the runs cannot be read'); process.exit(2); }
  try { lanes = await liveLanes(); } catch (e) { console.error(`lane-silence: PRECONDITION - ${e.message}`); process.exit(2); }
  const first = judgeAll(lanes, nowMs);
  for (const lane of lanes) if ((lane.timeouts || []).length > 0) lane.jobs = await jobsFor(lane);
  for (const f of first.findings) if (f.lane && (f.lane.annotations || []).length === 0) f.lane.annotations = await annotationsFor(f.lane);
} else {
  console.error('lane-silence: usage: --self-test | --live | --fixtures FILE');
  process.exit(2);
}

const { findings, notes, preconditions } = judgeAll(lanes, nowMs);
say(`lane-silence at ${new Date(nowMs).toISOString()}: ${lanes.length} scheduled lane(s) read from ${fixtures ? fixtures : `${REPO} ${WORKFLOW_DIR}`}`);
for (const n of notes) say(`  ok    ${n.line}`);
for (const f of findings) say(`  FIND  ${f.line}`);
for (const p of preconditions) say(`  PRE   ${p.line}`);
if (preconditions.length > 0) say(`lane-silence: PRECONDITION - ${preconditions.length} lane(s) could not be measured, which is not a pass`);
else {
  const named = [...new Set(findings.map((f) => f.lane.name))];
  say(findings.length === 0
    ? 'lane-silence: OK - every scheduled lane produced what it claims inside its own window'
    : `lane-silence: FAIL - ${named.length} lane(s) named above (${findings.length} finding(s)): ${named.join(', ')}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  writeFileSync(process.env.GITHUB_STEP_SUMMARY, `## scheduled lanes\n\n${summary.map((l) => `- ${l.trim()}`).join('\n')}\n`, { flag: 'a' });
}
process.exit(preconditions.length > 0 ? 2 : findings.length === 0 ? 0 : 1);
