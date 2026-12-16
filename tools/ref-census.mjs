#!/usr/bin/env node
// ref-census: how many remote branches are carrying nothing that main does not already have.
//
// The failure this exists for: a branch whose work landed by another route - a re-cut, a squash, a
// cherry-pick, a copy of the same hunk under a new parent - keeps its ref forever. Nothing is red,
// no PR is open, nothing complains, and the only cost is that the next person to read the branch
// list cannot tell which thirty of those refs are real work. That cost is paid every time someone
// audits the tree, which is often.
//
// THE MEASUREMENT, AND THE TWO-SIDED RULE.
//
//   git cherry main <branch>       prints one line per commit ahead of main, prefixed
//                                  '-' when main already has that patch-id and '+' when it does not.
//
//   zero '+' lines   LANDED VIA RECUT - PROOF the ref carries nothing main lacks. Every commit's patch-id is already in main, so the
//                    ref carries no change main lacks. Deleting it loses nothing that exists - but
//                    read the branch's own PR thread first, because a ref can carry the only copy of
//                    a decision, a comment or a fixture nobody re-added.
//
//   non-zero '+'     UNLANDED - and NOT proof the work is missing. This is the half that gets read backwards. A
//                    re-cut commit has a NEW patch-id, so the same change re-committed onto a newer
//                    main reads as unlanded forever. fix/empty-file-gate reported one unlanded
//                    commit while its content was on main as 4e0b402e, because the commit had been
//                    re-cut. So a non-zero count is a request to look, not a verdict: search main
//                    for the subject and the file list before concluding anything is missing.
//
// The instrument error that produced this file is worth keeping next to it: diffing a stale ref
// against main instead of against ITS MERGE-BASE WITH MAIN lists main's own later changes in
// reverse and makes one branch look like it touches half the repository. Measure a branch against
// where it forked, not against where the world has since moved to.
//
// THE NUMBER IS THE SECOND ONE. A census that prints "305 refs not on main" when 263 of them are
// already in the tree teaches its readers to ignore it, and a number that gets ignored by the second
// week is worse than no number at all. So the headline is the count of refs with work main does not
// have, and the landed-via-recut count is reported beside it as the deletion list.
//
// It is a reporter, not a gate: not on the required-checks list, and it comments nowhere. The list
// goes in the job summary.
//
// Usage:
//   node tools/ref-census.mjs --self-test    judge synthetic records only
//   node tools/ref-census.mjs                self-test, then the live census of origin's branches

import { execFileSync } from 'node:child_process';

const MAIN = 'main';
const REMOTE = 'origin';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// The judgement is a pure function of the two counts, so the self-test exercises exactly the code
// the live run uses. A rule this easy to read backwards needs a negative control next to it.
export function judge(rec) {
  if (rec.ahead === 0) return 'landed via recut';
  if (rec.unlanded === 0) return 'landed via recut';
  return 'unlanded';
}

function censusOf(branch) {
  const ahead = Number(git('rev-list', '--count', `${MAIN}..${branch}`).trim());
  if (ahead === 0) return { ahead: 0, unlanded: 0, verdict: judge({ ahead: 0, unlanded: 0 }) };
  const cherry = git('cherry', MAIN, branch);
  const unlanded = cherry.split('\n').filter((l) => l.startsWith('+')).length;
  return { ahead, unlanded, verdict: judge({ ahead, unlanded }) };
}

const SELF_TEST = [
  // The case this file exists for: every commit's patch-id is in main.
  { name: 'landed/elsewhere', ahead: 3, unlanded: 0, want: 'landed via recut' },
  // Identical to main or behind it: no commits of its own at all.
  { name: 'landed/empty', ahead: 0, unlanded: 0, want: 'landed via recut' },
  // The negative control. If this is ever called landed, the rule has collapsed to "everything has
  // landed" and the number it prints means nothing.
  { name: 'real-work', ahead: 4, unlanded: 4, want: 'unlanded' },
  // The fix/empty-file-gate shape: one unlanded commit that is already on main under a new
  // patch-id. Must read "unlanded", never "landed via recut" and never "missing".
  { name: 're-cut', ahead: 1, unlanded: 1, want: 'unlanded' },
];

function selfTest() {
  let bad = 0;
  for (const c of SELF_TEST) {
    const got = judge(c);
    const ok = got === c.want;
    if (!ok) bad += 1;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${c.name}: ahead=${c.ahead} unlanded=${c.unlanded} -> ${got}${ok ? '' : ` (want ${c.want})`}`);
  }
  console.log(`judge: ${SELF_TEST.length - bad} of ${SELF_TEST.length} synthetic cases correct`);
  return bad === 0;
}

function live() {
  const refs = git('for-each-ref', '--format=%(refname:short) %(objectname)', `refs/remotes/${REMOTE}`)
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '))
    .filter(([name]) => name !== `${REMOTE}/${MAIN}` && !name.endsWith('/HEAD'));

  const rows = [];
  for (const [name, sha] of refs) {
    let rec;
    try {
      rec = censusOf(name);
    } catch (e) {
      // A ref that cannot be compared is named, not skipped: silence about a ref is how a ref gets
      // forgotten for a month.
      rows.push({ branch: name.replace(`${REMOTE}/`, ''), sha, ahead: -1, unlanded: -1, verdict: 'unreadable', why: String(e.message || e).slice(0, 120) });
      continue;
    }
    rows.push({ branch: name.replace(`${REMOTE}/`, ''), sha, ...rec });
  }
  rows.sort((a, b) => (a.verdict === b.verdict ? a.branch.localeCompare(b.branch) : a.verdict.localeCompare(b.verdict)));
  return rows;
}

function summary(rows) {
  const landed = rows.filter((r) => r.verdict === 'landed via recut');
  const unlanded = rows.filter((r) => r.verdict === 'unlanded');
  const unreadable = rows.filter((r) => r.verdict === 'unreadable');
  const md = [
    '## Ref census',
    '',
    `**${unlanded.length} of ${rows.length} remote branches carry at least one commit main does not have.**`,
    `The other ${landed.length} carry nothing main lacks: landed via a re-cut, a squash or a cherry-pick.`,
    '',
    'Two categories, and only the first number is worth reporting weekly:',
    '',
    '- `unlanded` - at least one commit whose patch-id is not in main. This is the number. It is not',
    '  proof the work is missing: a re-cut commit has a NEW patch-id, so the same change re-committed',
    '  onto a newer main reads as unlanded forever. Search main by subject and file list before',
    '  concluding anything is absent.',
    '- `landed via recut` - every commit ahead of main already has its patch-id in main. PROOF the ref',
    '  carries nothing main lacks. These are the refs that can be deleted, after reading their PR',
    '  thread for the only copy of a decision or a comment.',
    '',
    '| branch | tip | ahead | unlanded | verdict |',
    '| --- | --- | --- | --- | --- |',
    ...(rows.length
      ? rows.map((r) => `| \`${r.branch}\` | \`${r.sha.slice(0, 8)}\` | ${r.ahead} | ${r.unlanded} | ${r.verdict}${r.why ? `: ${r.why}` : ''} |`)
      : ['| none | | | | |']),
    '',
    `unlanded: ${unlanded.length} · landed via recut: ${landed.length} · unreadable: ${unreadable.length}`,
  ].join('\n');
  return { md, landed, unlanded, unreadable };
}

async function main() {
  const selfOnly = process.argv.includes('--self-test');
  if (!selfTest()) process.exit(2);
  if (selfOnly) return;

  const rows = live();
  const { md, landed } = summary(rows);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }
  // A ref that carries nothing main lacks is the finding, and a finding that does not show up red is
  // a finding nobody reads. The job is still not a gate: it is not on the required-checks list.
  if (landed.length > 0) process.exit(1);
}

main().catch((e) => {
  console.error(`ref-census: ${e && e.message ? e.message : e}`);
  process.exit(2);
});
