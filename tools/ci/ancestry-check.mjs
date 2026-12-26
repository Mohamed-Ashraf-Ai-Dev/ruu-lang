// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A GREEN GATE DOES NOT MEAN THE HEAD CAN LAND. On 25 Dec #602's gate 51794295926 came back SUCCESS at
// c34a9c36 and the landing was then refused: the branch was cut from 142f4f01, #605 landed on top of
// that, and main could not reach the head. Nothing was red, nothing was wrong with the change, and the
// re-cut cost a full re-gate of two stacked branches. The gate compares the branch to its base and never
// asks whether the head contains current main; the fast-forward check does, and it runs at the push,
// after the gate has been spent.
//
// This is that question, asked before a gate is queued:
//   no overlap  -> the rebase is pure re-contextualisation and is safe to do now
//   overlap     -> the rebase is a resolution, and it needs the delta proof (patch-id of the branch's
//                  diff before and after, which must be identical)
// It REFUSES rather than passing when it cannot answer: an empty landed-file list is the case where a
// silent pass would be worst, because an empty diff looks like the safest possible answer.
//
// Usage: node tools/ci/ancestry-check.mjs [--main <sha>] [--head <sha>] [--repo <dir>]
import { spawnSync } from 'node:child_process';

export function decide({ landedFiles, branchFiles, baseAncestor }) {
  if (!baseAncestor) return { verdict: 'refuse', why: 'the merge base of main and the head could not be found, so nothing can be said about what landed under it' };
  if (!landedFiles) return { verdict: 'refuse', why: 'the list of files that landed on main since the base could not be read' };
  if (landedFiles.length === 0) return { verdict: 'refuse', why: 'main has no commits since the base yet the head is not an ancestor of main: an empty landed list looks like the safest answer and is the one case this must not pass silently' };
  const branch = new Set(branchFiles ?? []);
  const overlap = landedFiles.filter((f) => branch.has(f));
  if (overlap.length === 0) return { verdict: 'rebase-safe', why: `main moved on ${landedFiles.length} file(s) and none of them is a file this branch changes`, overlap };
  return { verdict: 'resolution', why: `main moved on ${overlap.length} file(s) this branch also changes: the rebase is a resolution and needs the delta proof`, overlap };
}

function git(repo, args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
function names(repo, range) {
  const out = git(repo, ['diff', '--name-only', ...range.split('..')]);
  return out === null ? null : out.split('\n').filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
  const repo = opt('repo', process.cwd());
  const main = opt('main', 'origin/main');
  const head = opt('head', 'HEAD');
  const mainSha = git(repo, ['rev-parse', main]);
  const headSha = git(repo, ['rev-parse', head]);
  if (!mainSha || !headSha) { console.error(`ancestry-check: FAIL - cannot resolve ${!mainSha ? main : head}`); process.exit(2); }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', mainSha, headSha], { cwd: repo }).status === 0;
  if (anc) { console.log(`${args.includes('--report') ? 'landing: ' : 'ancestry-check: '}OK - ${headSha.slice(0, 12)} already contains ${mainSha.slice(0, 12)}`); process.exit(0); }
  const base = git(repo, ['merge-base', mainSha, headSha]);
  const landedFiles = base ? names(repo, `${base}..${mainSha}`) : null;
  const branchFiles = base ? names(repo, `${base}..${headSha}`) : null;
  const d = decide({ landedFiles, branchFiles, baseAncestor: Boolean(base) });
  // --report is the landing-path form: ONE line, always printed, whatever the outcome, because it goes
  // into the landing report. "Main moved on N files, none of them ours" is the line that tells the next
  // reader why a rebase was done; without it the rebase looks arbitrary a week later. The exit code is
  // unchanged: this decides whether a gate may be queued, and the line is the explanation.
  const report = args.includes('--report');
  const p = report ? 'landing: ' : 'ancestry-check: ';
  if (d.verdict === 'refuse') { console.error(`${p}REFUSE - ${d.why}`); process.exit(1); }
  if (d.verdict === 'rebase-safe') { console.log(`${p}OK - ${d.why}; rebase onto ${mainSha.slice(0, 12)} before spending a gate on this head`); process.exit(0); }
  console.error(`${p}FAIL - ${d.why}`);
  for (const f of d.overlap) console.error(`  ${f}`);
  process.exit(1);
}
