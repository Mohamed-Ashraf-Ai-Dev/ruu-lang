// EVERY PROJECT THAT DECLARES ITSELF HAS ITS LOCK, AND EVERY LOCK HAS ITS PROJECT.
//
// ruu.lock is written by the package manager and committed, the way package-lock.json is: it is
// what pins a project's dependencies. On main at the time this test was written there were 33
// ruu.json and 33 ruu.lock and the two sets were identical, which is the property this file holds
// still - in both directions, because one direction alone is what produced the original defect.
//
// The case that produced it: examples/demo/kitweb was added with a ruu.json and no lock, making it
// the first unpinned project in the tree. Nothing failed, because a project with no packages needs
// no resolution to run; it was found as a stray file in an unrelated worktree, where a build had
// written the missing lock and the file then looked like a build artifact to anyone who did not
// know the tree keeps them. A rule about staging would not have caught it. This does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;

const tracked = execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' })
  .split('\n').map((l) => l.trim()).filter(Boolean);

const dirs = (file) => new Set(
  tracked.filter((f) => f.endsWith(`/${file}`)).map((f) => f.slice(0, -(file.length + 1))),
);

const projects = dirs('ruu.json');
const locks = dirs('ruu.lock');

test('the scan found projects at all: an empty set would pass both directions', () => {
  // A green over an absence. If git stops reporting these files - a rename, a move into a
  // submodule, a checkout without them - both assertions below become true statements about
  // nothing, so the set is checked before it is used.
  assert.ok(projects.size > 10, `only ${projects.size} ruu.json files were found in the tree`);
  assert.ok(locks.size > 10, `only ${locks.size} ruu.lock files were found in the tree`);
});

test('every directory with a ruu.json has a ruu.lock beside it', () => {
  const missing = [...projects].filter((d) => !locks.has(d)).sort();
  assert.deepEqual(missing, [],
    `these projects declare themselves and do not pin anything - add the ruu.lock the package ` +
    `manager writes (a project with no packages gets a five-line empty one, which is still a pin):\n  ` +
    missing.join('\n  '));
});

test('every ruu.lock sits beside a ruu.json', () => {
  const orphan = [...locks].filter((d) => !projects.has(d)).sort();
  assert.deepEqual(orphan, [],
    `these lockfiles have no project beside them, so nothing reads them and nothing keeps them ` +
    `true - delete them, or restore the ruu.json they were written for:\n  ` + orphan.join('\n  '));
});
