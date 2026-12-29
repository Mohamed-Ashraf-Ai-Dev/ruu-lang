// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE SCHEDULE'S OWN VERDICT, because a cancelled run is not a zero and it is not a red: it is time
// spent to learn nothing, and nothing reports it. Every daily CI run from 19 to 25 Dec 2026 was
// cancelled, the conformance job only runs on the schedule, and no pull-request gate noticed for a week.
//
// Usage: node tools/ci/schedule-verdict.mjs --runs <file|-> [--now <ISO>] [--max-age-hours 36]
//   --runs is the JSON body of GET /repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=schedule
//   (a fixture works as well as a live fetch, which is how the failure modes below are proved).
//
// It fails for the reason it says, and the reasons are distinct on purpose:
//   no completed schedule run found   the schedule has produced nothing - NOT "it has been a while"
//   the last completed run was cancelled   somebody or something stopped it
//   the last completed run is older than --max-age-hours   the schedule stopped firing
// A run that is still in progress is not missing: while one is going, the age check does not apply.
// A red run is a verdict and this guard passes on it - the red run is already the signal.
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i === -1 ? dflt : args[i + 1]; };
const runsPath = opt('runs');
if (!runsPath) { console.error('schedule-verdict: --runs <file|-> is required'); process.exit(2); }
const now = new Date(opt('now', new Date().toISOString()));
const maxAgeHours = Number(opt('max-age-hours', '36'));

let body;
try {
  const text = runsPath === '-' ? (await import('node:fs')).readFileSync(0, 'utf8') : (await import('node:fs')).readFileSync(runsPath, 'utf8');
  body = JSON.parse(text);
} catch (e) { console.error(`schedule-verdict: cannot read ${runsPath}: ${e.message}`); process.exit(2); }
const all = Array.isArray(body.workflow_runs) ? body.workflow_runs : Array.isArray(body) ? body : [];
const scheduled = all.filter((r) => r.event === 'schedule');
const completed = scheduled.filter((r) => r.status === 'completed');
const running = scheduled.filter((r) => r.status !== 'completed');
const when = (r) => new Date(r.updated_at ?? r.created_at ?? 0);
const newest = (xs) => xs.slice().sort((a, b) => when(b) - when(a))[0];
const hours = (d) => (now - d) / 36e5;
const fail = (msg) => { console.error(`schedule-verdict: FAIL - ${msg}`); process.exit(1); };

if (completed.length === 0) {
  fail(`no completed schedule run found${running.length ? ` (${running.length} in progress: ${running.map((r) => r.id).join(', ')})` : ''}: the schedule has produced no verdict, which is not the same as it being recent`);
}
const last = newest(completed);
const age = hours(when(last));
console.log(`last completed schedule run: ${last.id} conclusion=${last.conclusion} finished=${when(last).toISOString()} (${age.toFixed(1)}h ago)`);
if (last.conclusion === 'cancelled') {
  fail(`the last completed schedule run ${last.id} was cancelled at ${when(last).toISOString()}: a cancelled run learns nothing, and ${running.length} in progress does not make up for it`);
}
if (running.length > 0) {
  console.log(`a schedule run is in progress (${running.map((r) => r.id).join(', ')}), so the age check does not apply`);
  console.log('schedule-verdict: OK');
  process.exit(0);
}
if (age > maxAgeHours) {
  fail(`the last completed schedule run ${last.id} finished ${age.toFixed(1)}h ago, over the ${maxAgeHours}h limit: the schedule stopped firing`);
}
if (last.conclusion !== 'success') {
  console.log(`note: the last completed run ended ${last.conclusion} - that is a verdict and it is visible as a red run, not silence`);
}
console.log('schedule-verdict: OK');
