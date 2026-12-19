#!/usr/bin/env node
// Does a commit's test read a file it does not carry?
//
// A test that opens a fixture added by a DIFFERENT commit runs on the branch it was written on and
// dies with ENOENT when the commit is replayed onto main alone. A bisect finds one of these; this
// finds the class. For every commit in the range, take every `tests/...` path its *.test.js files
// mention, and flag the path when it is absent from the base branch AND not added or modified by
// that same commit.
//
// usage:
//   node tools/check-test-fixture-deps.mjs                      # base..HEAD
//   node tools/check-test-fixture-deps.mjs --base origin/main <rev>...
//   node tools/check-test-fixture-deps.mjs --range ca7b498e..HEAD
//
// Exit 1 when anything is flagged, so it can be a gate step.
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : dflt;
};
const base = opt('base', 'origin/main');
const range = opt('range', `${base}..HEAD`);
const extra = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));

const git = (args) => {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};
const exists = (rev, path) => spawnSync('git', ['cat-file', '-e', `${rev}:${path}`], { stdio: 'ignore' }).status === 0;

const revs = extra.length ? extra : (git(['rev-list', '--reverse', range]) ?? '').trim().split('\n').filter(Boolean);
if (!revs.length) { console.error(`no commits in ${range}`); process.exit(2); }
if (!exists(base, '.git')) { /* a ref, not a tree: fine */ }

let flagged = 0;
for (const rev of revs) {
  const subject = (git(['log', '-1', '--format=%s', rev]) ?? '').trim();
  const touched = (git(['show', '--name-only', '--format=', rev, '--', 'tests']) ?? '').trim().split('\n').filter(Boolean);
  const own = new Set(touched);
  for (const file of touched.filter((f) => f.endsWith('.test.js'))) {
    const body = git(['show', `${rev}:${file}`]);
    if (!body) continue;
    const paths = new Set((body.match(/tests\/[A-Za-z0-9_./-]+\.(?:ruu|c|csv|json|txt)/g) ?? []));
    for (const p of paths) {
      if (exists(base, p)) continue;          // main has it: no borrow
      if (own.has(p)) continue;               // this commit carries it
      console.log(`${rev.slice(0, 8)}  ${file}  ->  ${p}   (${subject.slice(0, 60)})`);
      flagged++;
    }
  }
}
if (flagged) {
  console.log(`\n${flagged} test file(s) read a fixture the base branch lacks and the commit does not add.`);
  console.log('Fix: give the commit its own fixture, or land the fixture-adding commit first.');
  process.exit(1);
}
console.log(`no borrowed fixtures in ${revs.length} commit(s) against ${base}`);
