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

test('every sha a document cites is in the history it describes, or the document says why not', { timeout: 600000 }, (t) => {
  const shallow = git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true';
  const main = (() => {
    for (const ref of ['origin/main', 'main']) if (git('rev-parse', '--verify', '--quiet', ref).status === 0) return ref;
    return null;
  })();
  assert.ok(main, 'no main ref in this clone: the citation check cannot run, and it will not report a pass it did not take');
  const refs = [main, ...git('tag').stdout.split('\n').filter(Boolean)];

  const citations = [];      // {file, line, sha}
  const notCommits = [];     // tokens that resolve to nothing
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
        else notCommits.push({ file: rel, line: i + 1, sha });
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
  console.log(`  ${citations.length} citations that resolve to a commit: ${onMain.length} in main or a tag, ${citations.length - onMain.length - unresolved.length} explained by the document, ${unresolved.length} unexplained`);
  console.log(`  ${digests.length} tokens that resolve to a blob or tree (a content hash, not a citation)`);
  console.log(`  ${notCommits.length} eight-hex tokens that resolve to nothing (colour literals, sizes, short shas of objects not here)`);

  // A full sha1 that is not an object here is a claim about something this clone cannot see, and the
  // document has to say what - an upstream commit, a tree hash, a digest of a file.
  const fullUnresolved = notCommits.filter((x) => x.sha.length === 40 && !explained({ ...x, text: readFileSync(join(root, x.file), 'utf8') }));
  assert.deepEqual(fullUnresolved.map((x) => `${x.file}:${x.line} ${x.sha}`), [], 'a 40-hex citation that is not an object in this clone and that the file does not explain');

  if (shallow && unresolved.length > 0) {
    t.skip(`shallow clone: ancestry of ${unresolved.length} citations cannot be decided past the shallow boundary - fetch with --unshallow (actions/checkout fetch-depth: 0) to measure this, and until then this is not a pass`);
    return;
  }
  assert.deepEqual(
    unresolved.map((c) => `${c.file}:${c.line} ${c.sha}`),
    [],
    'a document cites a commit that is not in main or a tag. Either cite the sha the change landed as, or say in the file why this one is not in the history it describes: <!-- not-on-main: <sha> <reason> -->',
  );
});
