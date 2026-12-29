#!/usr/bin/env node
// pr-watchdog: name the open PRs that can never get a pull_request run, and say why.
//
// The failure this exists for: a PR whose head has no check runs and whose mergeable_state is not
// clean sits in a queue forever. Nothing is red, so nothing gets looked at, and "waiting for a
// verdict" is silently permanent. A red gate announces itself; this one does not.
//
// What a check-run count means, and what it does not:
//   zero      no run exists at that head. Nothing will ever appear on its own. This is a finding.
//   17 or 18  nothing at all. The count moves during a PR's life: the aggregate "test (node 22)"
//             job only appears once both test lanes finish, so a head reads 17 while the lanes run
//             and 18 after. A non-zero count is not evidence that a run is current or green - this
//             file does not judge green, only whether a run exists.
//
// mergeable_state is computed lazily by GitHub. The first read of a head usually returns "unknown"
// and a read seconds later returns the real value. "unknown" is therefore not a state: it is a
// request to ask again. We poll a bounded number of times and, if it is still unknown, we say so in
// the summary rather than reporting the PR as fine.
//
// What it names:
//   - a PR with zero check runs at its head
//   - a PR whose base branch no longer exists on origin (no new run can be triggered for it)
//   - a PR based on another branch whose base has fallen behind main (a stacked PR going quiet is
//     the same failure with an extra step)
//
// It is a reporter, not a gate: it is deliberately not on the required-checks list, and it never
// comments on a PR. A daily comment on a stuck PR is noise, noise gets muted, and a muted check is
// the same as no check. The list goes in the job summary and a non-empty list fails the job.
//
// Usage:
//   node tools/pr-watchdog.mjs --self-test    run the detector against synthetic records only
//   node tools/pr-watchdog.mjs                self-test, then the live query

import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';

const REPO = process.env.GITHUB_REPOSITORY || 'Mohamed-Ashraf-Ai-Dev/ruu-lang';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const API = 'https://api.github.com';
const MAIN = 'main';
const STATE_POLLS = 3;
const STATE_WAIT_MS = 1500;

async function call(path) {
  const res = await fetch(`${API}${path}`, {
    headers: {
      authorization: `token ${TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'ruu-pr-watchdog',
    },
  });
  if (res.status === 404) return { status: 404, json: null };
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${path} -> ${res.status} ${body.slice(0, 300)}`);
  }
  return { status: res.status, json: await res.json() };
}

// The judgement is a pure function of a record, so the self-test can exercise exactly the code the
// live run uses. A detector that is only ever run against live data has no negative control, and a
// detector that has never named anything is indistinguishable from one that cannot.
export function judge(rec) {
  const reasons = [];
  if (rec.check_runs === 0) {
    reasons.push('no check runs at head: no pull_request run exists and none will appear on its own');
  }
  if (rec.base_exists === false) {
    reasons.push(`base branch ${rec.base_ref} no longer exists on origin`);
  } else if (rec.base_ref !== MAIN && rec.base_behind_main > 0) {
    reasons.push(`stacked on ${rec.base_ref}, which is ${rec.base_behind_main} commit(s) behind ${MAIN}`);
  }
  return reasons;
}

function named(records) {
  return records
    .map((r) => ({ ...r, reasons: judge(r) }))
    .filter((r) => r.reasons.length > 0);
}

const SELF_TEST = [
  {
    // The case this file exists for: no run, and a conflicted head. Nothing red, nothing coming.
    number: 9001,
    head_sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    mergeable_state: 'dirty',
    base_ref: MAIN,
    base_exists: true,
    base_behind_main: 0,
    check_runs: 0,
  },
  {
    // The control: a healthy PR that must not be named. If this one is named, the detector is
    // firing on everything and its silence means nothing.
    number: 9002,
    head_sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    mergeable_state: 'clean',
    base_ref: MAIN,
    base_exists: true,
    base_behind_main: 0,
    check_runs: 18,
  },
];

function selfTest() {
  const got = named(SELF_TEST);
  const expected = [9001];
  const gotNumbers = got.map((r) => r.number).sort();
  const ok = gotNumbers.length === expected.length && gotNumbers.every((n, i) => n === expected[i]);
  const correct = expected.filter((n) => gotNumbers.includes(n)).length;
  console.log(`detector: named ${correct} of ${SELF_TEST.length} synthetic cases correctly`);
  for (const r of got) console.log(`  named #${r.number}: ${r.reasons.join('; ')}`);
  if (!ok) {
    console.log(`  FAILED: expected exactly [${expected.join(', ')}], got [${gotNumbers.join(', ') || 'nothing'}]`);
    console.log(`answer: detector named ${correct} of ${SELF_TEST.length} synthetic cases correctly, which is a failure`);
    return false;
  }
  // The count is the answer and it prints first, because this is read top-down; repeating it last
  // costs one line and means the bottom of the output is the number rather than a name list.
  console.log(`answer: detector named ${correct} of ${SELF_TEST.length} synthetic cases correctly`);
  return true;
}

async function stateOf(number) {
  // The list endpoint does not carry mergeable_state at all - it is absent, not "unknown" - so a
  // detector that reads the list and treats a missing state as a state judges nothing and says
  // nothing. Read the PR itself, then ask again while GitHub is still computing it.
  let state;
  let polls = 0;
  for (;;) {
    const detail = await call(`/repos/${REPO}/pulls/${number}`);
    state = detail.json?.mergeable_state ?? state;
    if (state !== 'unknown' || polls >= STATE_POLLS) break;
    polls += 1;
    await sleep(STATE_WAIT_MS);
  }
  return { state, polls };
}

async function live() {
  const open = [];
  for (let page = 1; ; page += 1) {
    const res = await call(`/repos/${REPO}/pulls?state=open&per_page=100&page=${page}`);
    open.push(...(res.json || []));
    if (!res.json || res.json.length < 100) break;
  }

  const records = [];
  const unknownState = [];
  for (const pr of open) {
    const head = pr.head.sha;
    const checks = await call(`/repos/${REPO}/commits/${head}/check-runs?per_page=100`);
    const count = checks.json?.total_count ?? 0;

    let baseExists = true;
    let baseBehindMain = 0;
    if (pr.base.ref !== MAIN) {
      const branch = await call(`/repos/${REPO}/branches/${encodeURIComponent(pr.base.ref)}`);
      baseExists = branch.status !== 404;
      if (baseExists) {
        const cmp = await call(`/repos/${REPO}/compare/${MAIN}...${encodeURIComponent(pr.base.ref)}`);
        baseBehindMain = cmp.json?.behind_by ?? 0;
      }
    }

    const { state } = await stateOf(pr.number);
    if (state === 'unknown') unknownState.push(pr.number);

    records.push({
      number: pr.number,
      head_sha: head,
      mergeable_state: state,
      base_ref: pr.base.ref,
      base_exists: baseExists,
      base_behind_main: baseBehindMain,
      check_runs: count,
    });
  }

  const found = named(records);
  const lines = [];
  lines.push(`live: ${records.length} open PR(s) read at ${new Date().toISOString()}`);
  if (unknownState.length) {
    lines.push(
      `mergeable_state still unknown after ${STATE_POLLS} polls for: ${unknownState.map((n) => `#${n}`).join(', ')}` +
        ' - not reported as fine, just not judged on a state GitHub has not computed',
    );
  }
  if (found.length === 0) {
    lines.push('live: nothing named. Every open head has at least one check run and a live base.');
  } else {
    lines.push(`live: ${found.length} PR(s) named`);
    for (const r of found) {
      lines.push(`- #${r.number} ${r.head_sha} state=${r.mergeable_state} checks=${r.check_runs} base=${r.base_ref}: ${r.reasons.join('; ')}`);
    }
  }
  console.log(lines.join('\n'));
  return { records, found, unknownState, text: lines.join('\n') };
}


// ---- the baseline: a monitor is red when something MOVED, not when something persists -------------
//
// A list of twelve stale PRs is true every fire, so a job that fails on a non-empty list fails every
// fire, and a job that fails every fire is a job nobody reads. That is the same disease as a flaky
// test: the signal stops meaning anything because it is always on. But the information is real - the
// twelve ARE the state of the queue - so the answer is not silence, it is a CHANGE report: red when
// the set moved, quiet when it did not, and the list in the job summary every time either way.
//
// WHAT MAKES A FINGERPRINT STABLE. A PR number is stable; the reasons attached to it are not, because
// one of them carries a live number ("stacked on X, which is 1401 commit(s) behind main") that grows
// every time main moves. A fingerprint over the reason TEXT would therefore change every fire and red
// every fire, which is the failure this change exists to remove. So each reason is reduced to a KIND
// - noruns / nobase / stacked - and the fingerprint is the sorted set of `number:kind`.
export function reasonKind(reason) {
  if (reason.startsWith('no check runs at head')) return 'noruns';
  if (reason.startsWith('base branch')) return 'nobase';
  if (reason.startsWith('stacked on')) return 'stacked';
  return 'other';
}

export function fingerprint(named) {
  return named.map((r) => `${r.number}:${r.reasons.map(reasonKind).sort().join('+')}`).sort();
}

// The comparison is a pure function of two fingerprints so the self-test can exercise it, for the
// same reason judge() is one: a diff that has only ever seen live data has no negative control.
// WHAT THE EXIT CODE MEANS, as a pure function, because the three states are easy to conflate and
// the first fire looks exactly like a movement if you only look at the sets.
export function verdict(firstFire, changed) {
  if (firstFire) return 'first';
  return changed ? 'moved' : 'quiet';
}

export function compareSets(previous, current) {
  const prev = new Set(previous || []);
  const cur = new Set(current || []);
  const appeared = current.filter((x) => !prev.has(x));
  const resolved = (previous || []).filter((x) => !cur.has(x));
  return { appeared, resolved, changed: appeared.length > 0 || resolved.length > 0 };
}

function baselineSelfTest() {
  const before = ['220:noruns', '189:noruns'];
  const same = compareSets(before, ['220:noruns', '189:noruns']);
  const moved = compareSets(before, ['220:noruns']);
  const added = compareSets(before, ['220:noruns', '189:noruns', '51:noruns']);
  const first = compareSets([], ['220:noruns']);
  const checks = [
    ['an unchanged set is not a change', same.changed === false && verdict(false, same.changed) === 'quiet'],
    ['a resolved PR is a change, and it is named as resolved rather than appeared', moved.changed === true && moved.resolved.length === 1 && moved.appeared.length === 0 && verdict(false, moved.changed) === 'moved'],
    ['a new stale PR is a change, and it is named as appeared', added.changed === true && added.appeared.length === 1 && verdict(false, added.changed) === 'moved'],
    ['the first fire reports every PR as appeared but is NOT a movement', first.changed === true && verdict(true, first.changed) === 'first'],
  ];
  let ok = true;
  for (const [what, pass] of checks) {
    console.log(`baseline: ${pass ? 'ok' : 'FAILED'} - ${what}`);
    if (!pass) ok = false;
  }
  return ok;
}

async function main() {
  const selfOnly = process.argv.includes('--self-test');
  const ok = selfTest();
  const baselineOk = baselineSelfTest();
  if (!ok || !baselineOk) process.exit(2);
  if (selfOnly) return;

  if (!TOKEN) {
    console.error('pr-watchdog: no GITHUB_TOKEN in the environment, cannot run the live query');
    process.exit(2);
  }
  const { records, found, unknownState, text } = await live();

  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    const rows = found.length
      ? found
          .map((r) => `| #${r.number} | \`${r.head_sha}\` | ${r.mergeable_state} | ${r.check_runs} | ${r.base_ref} | ${r.reasons.join('; ')} |`)
          .join('\n')
      : '| none | | | | | |';
    const md = [
      '## PR watchdog',
      '',
      `Read ${records.length} open PR(s) at ${new Date().toISOString()}.`,
      '',
      '| PR | head | mergeable_state | check runs | base | why named |',
      '| --- | --- | --- | --- | --- | --- |',
      rows,
      '',
      unknownState.length
        ? `mergeable_state still unknown after ${STATE_POLLS} polls: ${unknownState.map((n) => `#${n}`).join(', ')} (not judged).`
        : 'Every state was computed by GitHub before judging.',
      '',
      'A check-run count of zero means no run exists at that head. A count of 17 or 18 means nothing:',
      'the aggregate job appears only after both test lanes finish.',
    ].join('\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }

  // ---- the baseline comparison, and the exit code it decides --------------------------------
  const current = fingerprint(found);
  const inPath = process.env.WATCHDOG_BASELINE || '';
  const outPath = process.env.WATCHDOG_BASELINE_OUT || '';
  let previous = null;
  if (inPath) {
    try {
      previous = JSON.parse(readFileSync(inPath, 'utf8')).fingerprint;
    } catch {
      previous = null;
    }
  }
  const { appeared, resolved, changed } = compareSets(previous || [], current);
  const firstFire = previous === null;

  const lines2 = [];
  if (firstFire) {
    lines2.push(`baseline: no previous fire to compare against, so this one records ${current.length} named PR(s) and exits 0.`);
  } else if (!changed) {
    lines2.push(`baseline: the set is unchanged since the last fire (${current.length} named), so nothing moved and this run exits 0.`);
  } else {
    lines2.push(`baseline: THE SET MOVED - ${appeared.length} appeared, ${resolved.length} resolved.`);
    for (const a of appeared) lines2.push(`  appeared (a head with no run, or a base that went away - the bad direction): ${a}`);
    for (const r of resolved) lines2.push(`  resolved (a run exists now, or the PR closed - the good direction): ${r}`);
  }
  for (const l of lines2) console.log(l);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    const md = [
      '## What moved since the last fire',
      '',
      firstFire
        ? `No previous fire to compare against; this one records ${current.length} named PR(s).`
        : changed
          ? `**The set moved**: ${appeared.length} appeared, ${resolved.length} resolved.\n\n${appeared.map((a) => `- appeared \`${a}\``).join('\n')}${appeared.length && resolved.length ? '\n' : ''}${resolved.map((r) => `- resolved \`${r}\``).join('\n')}`
          : `Unchanged since the last fire (${current.length} named). A monitor is red when something moved, not when something persists.`,
      '',
    ].join('\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }

  if (outPath) {
    writeFileSync(outPath, JSON.stringify({ at: new Date().toISOString(), fingerprint: current }, null, 2));
  }

  // THE EXIT CODE IS THE WHOLE CHANGE: a first fire and an unchanged set both exit 0, and only a
  // movement exits 1. The list is still in the summary and in the log either way.
  const v = verdict(firstFire, changed);
  if (v === 'moved') process.exit(1);
}

main().catch((e) => {
  console.error(`pr-watchdog: ${e && e.message ? e.message : e}`);
  process.exit(2);
});
