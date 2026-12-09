#!/usr/bin/env node
// Fails a tree that tracks Python bytecode.
//
//   node tools/tracked-cache-check.mjs
//
// A __pycache__ directory or a .pyc file in a repository is a cache, not source: whoever ran the
// generator last produced it, on their machine, with their Python. It adds nothing to a build and it
// drifts silently, because the tracked copy keeps saying what one interpreter emitted while the
// script beside it changes. This tree carried one - tools/__pycache__/gen_arabic_tables.cpython-310.pyc,
// added by 2516839 and removed with the Arabic landing - so the rule lives here rather than in a
// note asking the next person to remember.
//
// It reads what git tracks, not what is on disk: an untracked cache is a .gitignore question, and
// this gate is about what a clone would receive.
import { execFileSync } from 'node:child_process';

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((p) => p.length > 0);
const bad = tracked.filter((p) => p.split('/').includes('__pycache__') || p.endsWith('.pyc'));
if (bad.length > 0) {
  for (const p of bad) console.error(`tracked bytecode: ${p}`);
  console.error(
    `tracked-cache-check: ${bad.length} tracked path${bad.length === 1 ? '' : 's'} under __pycache__ or ending .pyc. ` +
      'Remove it with `git rm --cached <path>` and ignore the directory; a cache belongs to the machine that made it.',
  );
  process.exit(1);
}
console.log(
  `tracked-cache-check: ${tracked.length} tracked paths, none under __pycache__ and none ending .pyc`,
);
