// The leak gate's second census: a tests/leak-* directory that no test and no row names is never
// built, so nothing in it can red anything. The withdrawn string-parameter free put four fixtures in
// tests/leak-string-param/ with no test and no row, and the gate passed with the change's own crash
// in the tree because nothing asked whether the new directory was read by anything.
//
// These tests hold the census itself: that it reds an unread directory, that it does not red a
// directory a test names, and that the tree as it stands has no unread one. The last test is the
// fail-first case, written against the directory that actually did this rather than a hypothetical.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unreachedFixtureDirs } from '../tools/leak/census.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const realDirs = () => readdirSync(join(root, 'tests'), { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith('leak-'))
  .map((e) => `tests/${e.name}`).sort();

const realFiles = (dirs) => {
  const out = {};
  for (const d of dirs) {
    let names = [];
    try { names = readdirSync(join(root, d)).filter((f) => f.endsWith('.ruu')).map((f) => `${d}/${f}`); } catch { names = []; }
    out[d] = names;
  }
  return out;
};

// This file names every fixture directory on purpose, so it is not a consumer: a check that counted
// its own prose as a reader would pass for a directory nothing else touches. The gate excludes it
// for the same reason.
const realConsumers = () => [
  ...readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.js') && f !== 'leak_fixture_census.test.js').map((f) => readFileSync(join(root, 'tests', f), 'utf8')),
  readFileSync(join(root, 'tools/leak/shapes.mjs'), 'utf8'),
];

test('a directory no consumer names is reported, with its fixtures', () => {
  const dirs = ['tests/leak-nowhere'];
  const filesByDir = { 'tests/leak-nowhere': ['tests/leak-nowhere/a.ruu', 'tests/leak-nowhere/b.ruu'] };
  const unreached = unreachedFixtureDirs({ dirs, filesByDir, consumers: ['nothing here mentions it'] });
  assert.equal(unreached.length, 1);
  assert.equal(unreached[0].dir, 'tests/leak-nowhere');
  assert.equal(unreached[0].files.length, 2);
});

test('a directory a test names is not reported', () => {
  const dirs = ['tests/leak-named'];
  const filesByDir = { 'tests/leak-named': ['tests/leak-named/a.ruu'] };
  assert.deepEqual(unreachedFixtureDirs({ dirs, filesByDir, consumers: ["const d = join(root, 'tests/leak-named');"] }), []);
});

test('a directory a row names is not reported, because a row builds the fixture too', () => {
  const dirs = ['tests/leak-rowed'];
  const filesByDir = { 'tests/leak-rowed': ['tests/leak-rowed/a.ruu'] };
  assert.deepEqual(unreachedFixtureDirs({ dirs, filesByDir, consumers: ["{ shape: 'x', src: 'tests/leak-rowed/a.ruu' }"] }), []);
});

test('the tree as it stands has no unread fixture directory', () => {
  const dirs = realDirs();
  assert.ok(dirs.length >= 10, `expected the leak fixture directories to be present, found ${dirs.length}`);
  const unreached = unreachedFixtureDirs({ dirs, filesByDir: realFiles(dirs), consumers: realConsumers() });
  assert.deepEqual(unreached.map((u) => u.dir), [], 'a tests/leak-* directory no test and no row names is never built');
});

// THE FAIL-FIRST CASE, AND IT IS AGAINST THE REAL TREE RATHER THAN A HYPOTHETICAL. The directory this
// was first written against - tests/leak-string-param - has since been given rows of its own, so the
// tree as it stands names it and the census is right to pass it. What made it the case worth writing
// was the state the withdrawn patch left it in: real fixtures, and nothing naming them. That state is
// reconstructed here by stripping the lines that name the directory from every consumer, so the files
// and every other consumer stay real and only the naming goes.
test('the census reds a real directory once the rows stop naming it, and only that one', () => {
  const dirs = realDirs();
  const filesByDir = realFiles(dirs);
  const target = 'tests/leak-string-param';
  assert.ok(dirs.includes(target), `the directory the withdrawn patch added is not in the tree, so this case has nothing real to point at (found ${dirs.length} leak-* directories)`);
  assert.ok(filesByDir[target].length >= 4, `expected the four string-parameter fixtures, found ${filesByDir[target].length}`);
  const consumers = realConsumers().map((c) => c.split('\n').filter((l) => !l.includes('leak-string-param')).join('\n'));
  const unreached = unreachedFixtureDirs({ dirs, filesByDir, consumers });
  assert.deepEqual(unreached.map((u) => u.dir), [target], 'with nothing naming it, this directory must be the one the census reds - and it must be the only one, or the rest of the tree has an unread directory too');
  assert.equal(unreached[0].files.length, filesByDir[target].length);
});
