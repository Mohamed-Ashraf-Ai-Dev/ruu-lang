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
import { appendFileSync } from 'node:fs';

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

// EVERY CALL IS A MEASUREMENT THAT CAN FAIL, and a failed measurement is neither a pass nor a red about
// the change. The first version threw a TypeError out of `.map` when the annotations endpoint answered
// with an object instead of an array - run 52183255097, job "no verdict is not a failure" - which is the
// defect this file exists to catch, committed by the file itself: an instrument that reports a
// conclusion about something it did not measure. So `api` never throws and never guesses: it returns
// what the HTTP status and the body actually were, and the caller decides.
function api(path, token) {
  const r = spawnSync('curl', ['-s', '-w', '\n%{http_code}', '-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json', `https://api.github.com${path}`], { encoding: 'utf8' });
  if (r.status !== 0) return { ok: false, status: 0, body: null, why: `curl exited ${r.status}` };
  const cut = r.stdout.lastIndexOf('\n');
  const status = Number(r.stdout.slice(cut + 1).trim());
  let body = null;
  try { body = JSON.parse(r.stdout.slice(0, cut)); } catch { return { ok: false, status, body: null, why: 'the body is not JSON' }; }
  if (!(status >= 200 && status < 300)) {
    const msg = body && typeof body.message === 'string' ? body.message : 'no message';
    return { ok: false, status, body, why: `HTTP ${status}: ${msg}` };
  }
  return { ok: true, status, body };
}

// WHICH CHECK RUN BELONGS TO WHICH JOB, and why this is not `j.id`. A job id and a check-run id are two
// namespaces; the annotations endpoint takes a CHECK-RUN id, so asking it with a job id answers 404 with
// an object, which is exactly the shape that crashed the first version. The check runs for the head are
// fetched once and matched to jobs by name, and a job with no matching check run is a refusal rather
// than an empty annotation list - an absent annotation is not evidence that there was none.
export function annotationsByJobName({ jobs, checkRuns, fetchAnnotations }) {
  const byName = new Map();
  for (const c of checkRuns) if (c && typeof c.name === 'string' && c.id != null) byName.set(c.name, c);
  const out = new Map();
  for (const j of jobs) {
    if (j.conclusion !== 'failure' && j.conclusion !== 'cancelled') continue;
    const cr = byName.get(j.name);
    if (!cr) return { refused: `${j.name}: no check run with that name on this head, so its annotations cannot be read` };
    const got = fetchAnnotations(cr.id);
    if (!got || !Array.isArray(got.body)) {
      return { refused: `${j.name}: the annotations for check run ${cr.id} came back as ${got && got.why ? got.why : 'something that is not an array'}, so this job cannot be classified` };
    }
    out.set(j.name, got.body.map((a) => (a && typeof a.message === 'string' ? a.message : '')));
  }
  return { annotations: out };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.GH_TOKEN;
  const repo = process.env.REPO;
  const runId = process.env.RUN_ID;
  if (!token || !repo || !runId) {
    console.error('no-verdict: REFUSE - GH_TOKEN, REPO and RUN_ID are all required; this job never guesses what run it is in');
    process.exit(2);
  }
  // THE WORD IS THE POINT. A job that could not measure must not read as a test that failed, so its
  // line in the run summary says "not measured", not "failed", and names itself: an instrument, not a
  // test. The job is still red - a check that could not measure must never read as green - but a reader
  // who sees red has to be able to tell which kind of red they are looking at, which is the whole reason
  // this file exists.
  const summarise = (line) => {
    const f = process.env.GITHUB_STEP_SUMMARY;
    if (!f) return;
    try { appendFileSync(f, `${line}\n`); } catch { /* a missing summary is not a reason to fail the check */ }
  };
  const refuse = (why) => {
    summarise(`| not measured: no-verdict (precondition) | ${why} - this instrument did not run, so its red is not a statement about the change |`);
    console.error(`::error::no-verdict: NOT MEASURED (precondition) - ${why}. This instrument did not measure the run, so its red is not a statement about the change`);
    console.error(`no-verdict: REFUSE - ${why}`);
    process.exit(2);
  };
  const run = api(`/repos/${repo}/actions/runs/${runId}`, token);
  if (!run.ok || !run.body || typeof run.body.head_sha !== 'string') refuse(`the run ${runId} could not be read (${run.why || 'no head_sha'})`);
  const jobsRes = api(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, token);
  if (!jobsRes.ok || !Array.isArray(jobsRes.body?.jobs)) refuse(`the job list for run ${runId} is not an array (${jobsRes.why || 'no jobs'})`);
  const jobs = jobsRes.body.jobs;
  const crRes = api(`/repos/${repo}/commits/${run.body.head_sha}/check-runs?per_page=100`, token);
  if (!crRes.ok || !Array.isArray(crRes.body?.check_runs)) refuse(`the check runs for ${run.body.head_sha} are not an array (${crRes.why || 'no check_runs'})`);
  const mapped = annotationsByJobName({
    jobs,
    checkRuns: crRes.body.check_runs,
    fetchAnnotations: (id) => api(`/repos/${repo}/check-runs/${id}/annotations`, token),
  });
  if (mapped.refused) refuse(mapped.refused);
  const found = [];
  for (const j of jobs) {
    if (j.conclusion !== 'failure' && j.conclusion !== 'cancelled') continue;
    const c = classify({ name: j.name, conclusion: j.conclusion, steps: j.steps ?? [], annotations: mapped.annotations.get(j.name) ?? [] });
    if (c) found.push(c);
  }
  for (const c of found) console.log(`::error::${c.message}`);
  if (found.length) {
    summarise(`| not measured: ${found.map((c) => c.kind).join(', ')} | ${found.length} of ${jobs.length} jobs ended without a verdict about this head |`);
    console.log(`no-verdict: ${found.length} of ${jobs.length} jobs in run ${runId} ended without a verdict (${[...new Set(found.map((c) => c.kind))].join(', ')}); none of them is a statement about the change`);
    process.exit(1);
  }
  summarise(`| measured: no-verdict | every one of the ${jobs.length} jobs in run ${runId} either concluded or did not run |`);
  console.log(`no-verdict: every one of the ${jobs.length} jobs in run ${runId} either concluded or did not run; nothing here was killed by a runner`);
}
