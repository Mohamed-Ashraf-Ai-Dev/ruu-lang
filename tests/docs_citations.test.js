// A SHA A DOCUMENT NAMES IS A CLAIM IN THE VOICE OF A CITATION, and it is the one claim in this
// tree whose test cannot drift: the document names an object and the object store either holds it in
// main's history or it does not. Prose can rot quietly; a citation to a commit that is not in the
// history it describes is wrong the moment it is written and stays wrong.
//
// THE RULE. Every token in docs/*.md that resolves to a commit in this clone must be an ancestor of
// main or of a tag. A citation that is legitimately not in main's history - a pre-re-cut twin, a
// branch head whose change landed under another sha - must SAY SO IN THE DOCUMENT:
//
//     <!-- not-on-main: 560d6768 the pre-re-cut twin of e1727cac -->
//
// anywhere in the same file. The escape lives in the document because the next reader of that
// sentence is the person who needs the explanation, and an exception list inside this test would be
// invisible to them.
//
// WHAT IT WILL NOT DO: read as a pass when it could not measure. In a shallow clone ancestry cannot
// be decided past the shallow boundary, so the test skips with the counts and the reason rather than
// reporting a number it did not take. A token that resolves to no object at all is counted in a
// bucket of its own and printed - eight hex digits is also a colour literal, a decimal number and a
// content digest, so most of them are not citations; a FORTY-hex token that resolves to nothing is a
// failure, because a full sha1 is either an object here or a claim about an object somewhere else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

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

test('every sha a document cites is in the history it describes, or the document says why not', { timeout: 600000 }, () => {
  const shallow = git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true';
  const main = (() => {
    for (const ref of ['origin/main', 'main']) if (git('rev-parse', '--verify', '--quiet', ref).status === 0) return ref;
    return null;
  })();
  assert.ok(main, 'no main ref in this clone: the citation check cannot run, and it will not report a pass it did not take');
  const refs = [main, ...git('tag').stdout.split('\n').filter(Boolean)];

  // THE ANSWER MUST NOT DEPEND ON WHICH REFS THE CLONE CARRIES. A short sha resolves against every
  // object in the clone, so a clone holding only main and tags counts a branch-only commit as "not a
  // citation" while a clone holding all the branches counts the same token as a citation that is off
  // main - two runs, one tree, opposite verdicts, both correct by the rule. This measured exactly
  // that: 0 unexplained on a main-and-tags clone, 18 on a clone with every branch. So the check
  // REFUSES to run unless it can see the branches, rather than skipping and reading as a pass.
  const branches = git('for-each-ref', 'refs/remotes/origin', '--format=%(refname)')
    .stdout.split('\n').filter((r) => r && !r.endsWith('/HEAD'));
  assert.ok(branches.length > 0,
    'this clone has no remote branches, so a short sha that lives only on a branch cannot be told from a token that is not a citation, and the verdict would depend on how the runner checked out the repo. Fetch them: actions/checkout with fetch-depth: 0 fetches all branches and all tags');
  assert.ok(!shallow,
    'shallow clone: ancestry cannot be decided past the shallow boundary, so this is not a pass. actions/checkout with fetch-depth: 0 fetches the full history');

  const citations = [];      // tokens that resolve to a commit: judged below
  const unjudged = [];       // tokens that resolve to nothing here: not a citation, and not a pass
  const digests = [];        // tokens that resolve to a blob or tree: a content hash, not a citation
  for (const file of markdown) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file);
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(TOKEN)) {
        const sha = m[1];
        if (/^[0-9]+$/.test(sha)) continue; // a decimal number that happens to be 8 hex digits wide
        const commit = git('rev-parse', '--verify', '--quiet', `${sha}^{commit}`);
        if (commit.status === 0) { citations.push({ file: rel, line: i + 1, sha, text }); continue; }
        const kind = git('cat-file', '-t', sha);
        if (kind.status === 0) digests.push({ file: rel, line: i + 1, sha, type: kind.stdout.trim() });
        else unjudged.push({ file: rel, line: i + 1, sha });
      }
    });
  }

  // A citation is explained when the file says so, once, for that sha.
  const explained = (c) => new RegExp(`not-on-main:\\s*${c.sha}\\b`).test(c.text);
  const unresolved = [];
  const onMain = [];
  for (const c of citations) {
    if (refs.some((r) => git('merge-base', '--is-ancestor', c.sha, r).status === 0)) { onMain.push(c); continue; }
    if (explained(c)) continue;
    unresolved.push(c);
  }

  // The counts, always printed: a number in the log, not only in a report.
  console.log(`docs citation check at ${git('rev-parse', '--short', main).stdout.trim()} (${shallow ? 'SHALLOW CLONE' : 'full history'}):`);
  console.log(`  ${markdown.length} markdown files under docs/`);
  // JUDGED BESIDE FLAGGED, because "0 unexplained" and "0 judged" read the same otherwise.
  console.log(`  judged ${citations.length} of ${citations.length + unjudged.length + digests.length} hex tokens: ${onMain.length} in main or a tag, ${citations.length - onMain.length - unresolved.length} explained by the document, ${unresolved.length} FLAGGED`);
  console.log(`  unjudged ${unjudged.length} tokens that resolve to nothing here (colour literals, sizes, short shas of objects this clone does not hold): not a pass, not a finding`);
  console.log(`  ${digests.length} tokens that resolve to a blob or tree (a content hash, not a citation)`);

  // A full sha1 that is not an object here is a claim about something this clone cannot see, and the
  // document has to say what - an upstream commit, a tree hash, a digest of a file.
  const fullUnresolved = unjudged.filter((x) => x.sha.length === 40 && !explained({ ...x, text: readFileSync(join(root, x.file), 'utf8') }));
  assert.deepEqual(fullUnresolved.map((x) => `${x.file}:${x.line} ${x.sha}`), [], 'a 40-hex citation that is not an object in this clone and that the file does not explain');

  assert.deepEqual(
    unresolved.map((c) => `${c.file}:${c.line} ${c.sha}`),
    [],
    'a document cites a commit that is not in main or a tag. Either cite the sha the change landed as, or say in the file why this one is not in the history it describes: <!-- not-on-main: <sha> <reason> -->',
  );
});
