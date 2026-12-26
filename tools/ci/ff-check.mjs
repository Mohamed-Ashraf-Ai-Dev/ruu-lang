// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE FAST-FORWARD CHECK READS THE LIVE REF OR IT DOES NOT ANSWER. On 26 Dec a landing report read
// FF_OK against refs/remotes/origin/main, which a `git fetch` of a URL updates only as FETCH_HEAD - so
// the comparison was against a memory of main that was an hour old. It happened to pass; the next one
// would have passed for the wrong reason and the push would have been refused afterwards. A local
// remote-tracking ref is a memory and the live ref is the fact, so this asks ls-remote every time and
// REFUSES rather than falling back, because the fallback is the bug.
//
// It prints the base sha it actually compared against, so the number in a report is the number this
// read and not the number the reporter meant.
//
// Usage: node tools/ci/ff-check.mjs --remote <url> [--base refs/heads/main] [--head <sha>] [--repo <dir>]
import { spawnSync } from 'node:child_process';

export function decide({ base, head, ancestor }) {
  if (!base) return { verdict: 'refuse', why: 'the live base ref could not be read, and a cached ref is not an answer' };
  if (!head) return { verdict: 'refuse', why: 'the head sha could not be read' };
  return ancestor ? { verdict: 'ff', base, head } : { verdict: 'not-ff', base, head };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
  const remote = opt('remote');
  const baseRef = opt('base', 'refs/heads/main');
  const repo = opt('repo', process.cwd());
  if (!remote) { console.error('ff-check: REFUSE - --remote is required; this check never guesses a remote'); process.exit(2); }
  const ls = spawnSync('git', ['ls-remote', remote, baseRef], { cwd: repo, encoding: 'utf8' });
  if (ls.status !== 0) { console.error(`ff-check: REFUSE - ls-remote failed for ${baseRef} (${(ls.stderr || '').trim().split('\n')[0]}); no fallback to a cached ref`); process.exit(2); }
  const base = (ls.stdout.trim().split('\n')[0] ?? '').split('\t')[0] || null;
  const headArg = opt('head', 'HEAD');
  const hp = spawnSync('git', ['rev-parse', headArg], { cwd: repo, encoding: 'utf8' });
  const head = hp.status === 0 ? hp.stdout.trim() : null;
  const ancestor = Boolean(base && head) && spawnSync('git', ['merge-base', '--is-ancestor', base, head], { cwd: repo }).status === 0;
  const d = decide({ base, head, ancestor });
  if (d.verdict === 'refuse') { console.error(`ff-check: REFUSE - ${d.why}`); process.exit(2); }
  console.log(`ff-check: base ${d.base} (read live from ${baseRef}), head ${d.head}`);
  if (d.verdict === 'ff') { console.log('ff-check: OK - the base is an ancestor of the head, so the head can be fast-forwarded onto it'); process.exit(0); }
  console.error('ff-check: FAIL - the base is not an ancestor of the head: the head cannot fast-forward, re-cut or rebase it first');
  process.exit(1);
}
