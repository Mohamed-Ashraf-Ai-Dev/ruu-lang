// A SHA A DOCUMENT NAMES IS A CLAIM IN THE VOICE OF A CITATION, and it is the one claim in this tree
// whose test cannot drift: the document names an object and the object store either holds it in
// main's history or it does not.
//
// THE RULE. Every token in docs/*.md that resolves to a commit must be an ancestor of main or of a
// tag. A citation that is legitimately not in that history - a pre-re-cut twin, a branch commit whose
// change landed under another sha, a measured tree - must SAY SO IN THE DOCUMENT:
//
//     <!-- not-on-main: 560d6768 the pre-re-cut twin of e1727cac -->
//
// anywhere in the same file. The escape lives in the document because the next reader of that
// sentence is the person who needs the explanation, and an exception list inside this test would be
// invisible to them. It is per FILE per sha, so a table that names one tree in forty rows needs one
// declaration, not forty.
//
// THREE OUTCOMES, KEPT APART, because collapsing them is how two clones disagreed about the same
// documents and both reported a number:
//
//   judged, in main or a tag   the citation resolves and main's history contains it     pass
//   judged, NOT in main        the citation resolves to a commit main does not have     FAIL
//   not judged                 no commit of that name here: a colour literal, a decimal
//                              number, a content digest, or a sha this clone cannot see  counted, printed
//
// AN UNKNOWN THAT GETS ANNOTATED BECOMES A CLAIM. The not-judged bucket is printed rather than
// emptied because closing it needs a rule about citation context the tree does not have. Tidying it
// by annotating the tokens is a regression, not a cleanup: it turns "nobody knows" into an assertion.
//
// WHAT IT WILL NOT DO: read as a pass when it could not measure. The verdict depends on which refs
// the clone has - a clone with only main cannot tell a branch citation from a typo - so the test
// REFUSES to run when it can see no branch refs, and says which command gives them. It does not skip:
// a skip is the same hole one step along, and this tree's skip gate would fail the lane for it anyway.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);

const markdown = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.md')) markdown.push(p);
  }
};
walk(join(root, 'docs'));

const TOKEN = /(?<![0-9a-fA-F])([0-9a-f]{8}|[0-9a-f]{40})(?![0-9a-fA-F])/g;

// THE CLASSIFIER TAKES ITS REF SETS AS AN ARGUMENT. Reading them from the clone inside this function
// would make the three classes testable only by having the right kind of clone, and a class that has
// only ever printed zero is the same species as a lane that is green with no test in it. Everything
// below is a set membership question, so it is a pure function over four sets and a predicate, and
// the test after this one hands it a made-up set with a commit nothing but a pull ref holds.
function classify(citations, { inHistory, inAnyRef, inPullRefs, explained }) {
  const ok = citations.filter((c) => inHistory.has(c.oid));
  const explainedOnes = citations.filter((c) => !inHistory.has(c.oid) && explained(c));
  const flagged = citations.filter((c) => !inHistory.has(c.oid) && !explained(c));
  // PRECEDENCE MATTERS: a commit on a branch ref is an ordinary branch citation even when a pull ref
  // also holds it, so class 2 is asked first and class 3 only sees what class 2 did not claim.
  const onBranch = flagged.filter((c) => inAnyRef.has(c.oid));
  const fragile = flagged.filter((c) => !inAnyRef.has(c.oid) && inPullRefs.has(c.oid));
  const dangling = flagged.filter((c) => !inAnyRef.has(c.oid) && !inPullRefs.has(c.oid));
  return { ok, explainedOnes, flagged, onBranch, fragile, dangling };
}

test('every sha a document cites is in the history it describes, or the document says why not', { timeout: 600000 }, () => {
  const main = (() => {
    for (const ref of ['origin/main', 'main']) if (git('rev-parse', '--verify', '--quiet', ref).status === 0) return ref;
    return null;
  })();
  assert.ok(main, 'no main ref in this clone: the citation check cannot run, and it will not report a pass it did not take');

  const tags = lines(git('tag').stdout);
  const remoteBranches = lines(git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin').stdout).filter((r) => !r.endsWith('/HEAD'));
  // THE CLONE HAS TO BE ABLE TO SEE THE BRANCHES. With only main, a citation to a branch commit is
  // indistinguishable from a typo, and the two would land in one bucket and read the same.
  assert.ok(remoteBranches.length > 1,
    `this clone sees ${remoteBranches.length} remote branch ref(s): a citation to a branch commit cannot be told from a typo, so the check refuses rather than reporting a number it did not take. Fetch them with: git fetch origin '+refs/heads/*:refs/remotes/origin/*'`);

  // Reachability is a set question, so ask it once: every commit in main or a tag, and every commit
  // any ref can reach. One rev-list each, not one merge-base per token.
  const inHistory = new Set(lines(git('rev-list', main, ...tags).stdout));
  const inAnyRef = new Set(lines(git('rev-list', '--remotes=origin', ...tags).stdout));
  // A THIRD REACHABILITY CLASS, because two of them disagreed between two clones. A commit that only
  // a pull ref holds is reachable in a clone that fetched refs/pull/* and invisible in one that did
  // not, and `fetch-depth: 0` fetches branches and tags but NOT pull refs. So a citation to a commit
  // nothing but a closed pull request holds would be a finding on one machine and not-judged on the
  // gate, which is a green produced by a download rather than by a capability. Naming the class fixes
  // both ends: it is flagged as fragile wherever it is seen, and CI does not have to fetch pull refs
  // to say so. The fix for such a citation is the DOCUMENT - cite the commit that landed, or say the
  // measurement was taken on a pull request that is now closed - never a wider fetch.
  const pullRefs = lines(git('for-each-ref', '--format=%(refname)', 'refs/pull').stdout);
  const inPullRefs = pullRefs.length ? new Set(lines(git('rev-list', ...pullRefs).stdout)) : new Set();

  const citations = [];
  const unjudged = [];
  for (const file of markdown) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file);
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(TOKEN)) {
        const sha = m[1];
        if (/^[0-9]+$/.test(sha)) continue; // a decimal number that happens to be eight hex digits wide
        const full = git('rev-parse', '--verify', '--quiet', `${sha}^{commit}`);
        if (full.status !== 0) { unjudged.push({ file: rel, line: i + 1, sha, text }); continue; }
        citations.push({ file: rel, line: i + 1, sha, oid: full.stdout.trim(), text });
      }
    });
  }

  const explained = (c) => new RegExp(`not-on-main:\\s*${c.sha}\\b`).test(c.text);
  const { ok, explainedOnes, flagged, onBranch, fragile, dangling } =
    classify(citations, { inHistory, inAnyRef, inPullRefs, explained });

  console.log(`docs citation check at ${git('rev-parse', '--short', main).stdout.trim()} against ${remoteBranches.length + tags.length + 1} refs:`);
  console.log(`  ${markdown.length} markdown files under docs/`);
  console.log(`  JUDGED: ${citations.length} citations - ${ok.length} in main or a tag, ${explainedOnes.length} explained by their file, ${flagged.length} not in the history they describe`);
  console.log(`  NOT JUDGED: ${unjudged.length} tokens that resolve to no commit here - colour literals, decimal numbers, content digests, and shas this clone cannot see`);
  console.log(`  FRAGILE: ${fragile.length} citations that only a pull ref holds (${pullRefs.length} pull refs in this clone) - they survive only as long as the pull request does, and a gate that fetched branches and tags cannot see them at all`);
  for (const c of fragile) console.log(`    ${c.file}:${c.line} ${c.sha}`);
  assert.ok(citations.length > 0, 'no citation was judged: every token under docs/ resolved to nothing, so this run measured nothing and must not read as a pass');

  // A full sha1 that resolves to nothing and is not explained is a claim about an object this clone
  // cannot see: an upstream commit, a tree, a digest. The document has to say which.
  const fullUnresolved = unjudged.filter((x) => x.sha.length === 40 && !explained({ ...x, text: readFileSync(join(root, x.file), 'utf8') }));
  assert.deepEqual(fullUnresolved.map((x) => `${x.file}:${x.line} ${x.sha}`), [], 'a 40-hex citation that is not an object here and that the file does not explain');

  assert.deepEqual(
    fragile.map((c) => `${c.file}:${c.line} ${c.sha} (only a pull ref holds this commit)`),
    [],
    'a document cites a commit that only a pull ref holds. Cite the commit that landed on main, cite the branch, or say in the file that the measurement was taken on a pull request that is now closed: <!-- not-on-main: <sha> <reason> -->. Do not widen the fetch: a citation that needs refs/pull to look solid is one garbage collection away from citing nothing');

  assert.deepEqual(
    [...onBranch, ...dangling].map((c) => `${c.file}:${c.line} ${c.sha}${inAnyRef.has(c.oid) ? ' (a branch commit)' : ' (not reachable from any ref)'}`),
    [],
    'a document cites a commit that is not in main or a tag. Either cite the sha the change landed as, or say in the file why this one is not in the history it describes: <!-- not-on-main: <sha> <reason> -->',
  );
});

// THE CLASS THAT WOULD OTHERWISE ONLY EVER PRINT ZERO. Three commits, three ref sets: one in main, one
// a branch holds, one nothing but a pull ref holds. If the pull-ref glob, the precedence or the
// membership check is wrong, this test says so on every run rather than on the day a real citation
// turns up fragile - which is the day it would matter and the day nobody would be looking.
test('a citation only a pull ref holds is fragile, and a branch citation outranks it', () => {
  const citations = [
    { file: 'docs/a.md', line: 1, sha: '11111111', oid: 'a'.repeat(40), text: '' },
    { file: 'docs/a.md', line: 2, sha: '22222222', oid: 'b'.repeat(40), text: '' },
    { file: 'docs/a.md', line: 3, sha: '33333333', oid: 'c'.repeat(40), text: '' },
    { file: 'docs/a.md', line: 4, sha: '44444444', oid: 'd'.repeat(40), text: '<!-- not-on-main: 44444444 measured elsewhere -->' },
  ];
  const sets = {
    inHistory: new Set(['a'.repeat(40)]),
    inAnyRef: new Set(['a'.repeat(40), 'b'.repeat(40)]),
    inPullRefs: new Set(['b'.repeat(40), 'c'.repeat(40)]),
    explained: (c) => /not-on-main:\s*44444444\b/.test(c.text),
  };
  const r = classify(citations, sets);
  assert.deepEqual(r.ok.map((c) => c.sha), ['11111111'], 'in main is the only solid class');
  assert.deepEqual(r.explainedOnes.map((c) => c.sha), ['44444444'], 'the file saying why is the fourth');
  assert.deepEqual(r.onBranch.map((c) => c.sha), ['22222222'], 'a branch citation is class 2 even when a pull ref also holds it');
  assert.deepEqual(r.fragile.map((c) => c.sha), ['33333333'], 'only a pull ref holds this one, so it is fragile');
  assert.deepEqual(r.dangling.map((c) => c.sha), [], 'nothing here is dangling');
  assert.equal(r.flagged.length, 2, 'both the branch citation and the fragile one are failures');
});
