// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE IDENTITY RULE LIVES IN A GATE, SO A TYPO COSTS A GATE. That is what happened on 26 Dec: a
// commit written with the noreply address and no numeric prefix is not landable, the actionlint job
// found it, and the cost was two gate runs plus two superseded runs for a one-character class of
// mistake. The rule itself is right and stays in the gate; this is the same check where a branch is
// cut, so it fails in a second instead of at the gate.
//
// The rule: EVERY commit in a pull request carries
//   255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com
// on BOTH the author and the committer column, and never a personal address. A commit that fails it
// cannot land on any pull request, ever, so finding it before the push is worth more than finding it
// after.
//
// Usage:
//   node tools/ci/identity-check.mjs --range 8aa8c772..HEAD      # what a PR will carry
//   node tools/ci/identity-check.mjs --head HEAD                 # the single commit about to be pushed
//   node tools/ci/identity-check.mjs --range origin/main..HEAD --repo /path/to/worktree
// Exit: 0 every commit carries the identity; 1 a commit does not, or the range is empty; 2 the check
// could not run (git failed, bad arguments) - and a check that could not run is never a pass.
import { spawnSync } from 'node:child_process';

const WANT = '255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com';
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1]; };
const range = flag('--range');
const head = flag('--head');
const repo = flag('--repo') ?? process.cwd();

if (!range && !head) {
  console.error('identity-check: give --range <base>..<head> or --head <sha>; a check with no range is not a pass');
  process.exit(2);
}
const revspec = range ?? head;

// %x1f separates the fields: a name or an address can contain a space, and a check that splits on
// whitespace reads the wrong column the first time somebody's name has two words in it.
// --head is the commit about to be pushed, not everything behind it: an old commit with an old
// identity is history, and a check that walked it would red every push to this repository forever.
const logArgs = ['-C', repo, 'log', '--format=%H%x1f%ae%x1f%ce%x1f%an%x1f%cn', ...(head && !range ? ['-n', '1'] : []), revspec];
const r = spawnSync('git', logArgs, { encoding: 'utf8' });
if (r.status !== 0) {
  console.error(`identity-check: git log ${revspec} failed in ${repo}: ${(r.stderr || '').trim() || `exit ${r.status}`}`);
  process.exit(2);
}
const rows = r.stdout.split('\n').filter(Boolean).map((line) => {
  const [sha, ae, ce, an, cn] = line.split('\x1f');
  return { sha, ae, ce, an, cn };
});
if (rows.length === 0) {
  console.error(`identity-check: FAIL - ${revspec} names no commits, so this check saw nothing; silence is not a pass`);
  process.exit(1);
}
const bad = rows.filter((c) => c.ae !== WANT || c.ce !== WANT);
if (bad.length) {
  console.error(`identity-check: FAIL - ${bad.length} of ${rows.length} commits in ${revspec} do not carry the noreply identity, so they are not landable:`);
  // The first twenty are enough to act on; the count above names the whole set, so nothing is hidden.
  for (const c of bad.slice(0, 20)) {
    const which = [c.ae !== WANT ? `author=${c.ae}` : '', c.ce !== WANT ? `committer=${c.ce}` : ''].filter(Boolean).join(' ');
    console.error(`  ${c.sha.slice(0, 12)}  ${which}`);
  }
  if (bad.length > 20) console.error(`  ... and ${bad.length - 20} more`);
  console.error(`the rule is Mohamed Ashraf <${WANT}> on BOTH the author and the committer column, and never a personal address.`);
  console.error('fix it before the push: GIT_AUTHOR_EMAIL and GIT_COMMITTER_EMAIL set to that address, then amend the commit - the tree does not change and nothing about the work moves.');
  process.exit(1);
}
console.log(`identity-check: OK - all ${rows.length} commit${rows.length === 1 ? '' : 's'} in ${revspec} carry ${WANT} on both columns`);
