// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// NO VERDICT IS NOT A FAILURE, AND THE RUN HAS TO SAY SO ITSELF.
//
// On 27 Dec three jobs were killed by the runners rather than by the change they were measuring:
// run 52148157845 at 3641348a, job "test lane 0 of 6 (node 22)", 17:58:44Z to 19:08:45Z, "The hosted
// runner lost communication with the server"; run 52150347016 at 769800f0, job "test lane 1 of 6
// (node 22)", 18:11:46Z to 19:08:47Z, the same words; and the same run's "test lane 2 of 6 (node 22)",
// 18:11:15Z to 18:42:15Z, "Process completed with exit code 143". Two of them ended two seconds apart
// on different runs and different heads.
//
// All three read, in a job list, as a red about the branch. A count keyed on the string "143" finds one
// of the three, which is why this file knows every signature rather than one: an instrument that
// reports a conclusion about something it did not measure is the defect it is meant to catch.
//
// The word matters. "The runner shut down at <step>, no verdict about this head" is neither a pass nor
// a failure, and a reader who sees red will assume the change. The annotation is what people read, so
// the annotation carries the sentence even when the job itself has to conclude failure.
//
// Usage (in the workflow): GH_TOKEN=... REPO=owner/name RUN_ID=123 node tools/ci/no-verdict.mjs
import { spawnSync } from 'node:child_process';

// The signatures, in the order they are checked. Each one is a way a runner ends a job without the job
// having measured anything.
const SIGNATURES = [
  { kind: 'exit-143', match: (blob) => /Process completed with exit code 143/.test(blob) },
  { kind: 'lost-communication', match: (blob) => /The hosted runner lost communication with the server/.test(blob) },
  { kind: 'shutdown-signal', match: (blob) => /The runner has received a shutdown signal/.test(blob) },
];

// A red that names nothing is the fourth shape: the job concluded, its annotation says it did not pass,
// and no test is named. Lane 0 of run 52150347016 looked like this to a reader who only had the
// annotation list - "lane 0 tests did not pass (outcome: failure)" - until the line above it named the
// conformance sweep. A red with no subject is an absence wearing a result's clothes.
function namesItsSubject(annotations) {
  return annotations.some((m) => /(?:^|\s)(?:ok|not ok) \d+|lane \d+: .+/.test(m) && !/did not pass/.test(m));
}

export function classify({ name, conclusion, steps = [], annotations = [] }) {
  if (conclusion !== 'failure' && conclusion !== 'cancelled') return null;
  const blob = annotations.join(' | ');
  for (const s of SIGNATURES) {
    if (s.match(blob)) {
      const step = diedAt(steps) || 'an unnamed step';
      return {
        kind: s.kind,
        message: `${name}: the runner shut down at "${step}" (${s.kind}), no verdict about this head - the change was not measured`,
      };
    }
  }
  const nulls = steps.filter((s) => s.conclusion == null).map((s) => s.name);
  if (nulls.length) {
    return {
      kind: 'null-steps',
      message: `${name}: the runner shut down at "${nulls[0]}" (${nulls.length} of ${steps.length} steps have no conclusion), no verdict about this head - the change was not measured`,
    };
  }
  if (conclusion === 'failure' && annotations.length && !namesItsSubject(annotations)) {
    return {
      kind: 'unnamed-red',
      message: `${name}: failed without naming what failed (${annotations[0].slice(0, 120)}), no verdict about this head`,
    };
  }
  return null;
}

// WHICH STEP THE RUNNER DIED AT, which is not the same question as "which step is last". With an exit
// code, the step that received the signal is the one that concluded failure; a later step that never
// ran has no conclusion and is not where the job ended. The first version of this took the last step
// with no conclusion and named "Skip gate" for a lane killed inside "Test (lane 2 of 6)" - its own
// test caught it, which is why the test asserts the step name and not only the sentence.
function diedAt(steps) {
  const failed = steps.filter((s) => s.conclusion === 'failure');
  if (failed.length) return failed[failed.length - 1].name;
  const nulls = steps.filter((s) => s.conclusion == null);
  if (nulls.length) return nulls[0].name;
  return null;
}

function api(path, token) {
  const r = spawnSync('curl', ['-s', '-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json', `https://api.github.com${path}`], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`curl failed for ${path}`);
  return JSON.parse(r.stdout);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.GH_TOKEN;
  const repo = process.env.REPO;
  const runId = process.env.RUN_ID;
  if (!token || !repo || !runId) {
    console.error('no-verdict: REFUSE - GH_TOKEN, REPO and RUN_ID are all required; this job never guesses what run it is in');
    process.exit(2);
  }
  const jobs = api(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, token).jobs ?? [];
  const found = [];
  for (const j of jobs) {
    if (j.conclusion !== 'failure' && j.conclusion !== 'cancelled') continue;
    const annotations = (api(`/check-runs/${j.id}/annotations`, token) ?? []).map((a) => a.message ?? '');
    const c = classify({ name: j.name, conclusion: j.conclusion, steps: j.steps ?? [], annotations });
    if (c) found.push(c);
  }
  for (const c of found) console.log(`::error::${c.message}`);
  if (found.length) {
    console.log(`no-verdict: ${found.length} of ${jobs.length} jobs in run ${runId} ended without a verdict (${[...new Set(found.map((c) => c.kind))].join(', ')}); none of them is a statement about the change`);
    process.exit(1);
  }
  console.log(`no-verdict: every one of the ${jobs.length} jobs in run ${runId} either concluded or did not run; nothing here was killed by a runner`);
}
