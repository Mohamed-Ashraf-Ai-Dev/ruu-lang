// The version the CLI prints, the version in package.json and the tag name have to be the same
// number. A release that prints `ruu 0.7.0` while the tag says v0.9.0 ships a wrong string in the
// package and then sits there for a year. This is the check that does not depend on anyone
// remembering to look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const version = pkg.version;

test('ruu --version prints the version in package.json, and only it', () => {
  const out = execFileSync(process.execPath, [new URL('../bin/ruu.js', import.meta.url).pathname, '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), `ruu ${version}`);
});

test('the install docs print the version and the tarball name of this tree', () => {
  // Both shapes are checked: a `ruu <x.y.z>` line that shows the version output, and any
  // `ruu-lang-<x.y.z>` tarball name. A bump that misses one of these pages is red here.
  const files = ['README.md', 'RUU-CURRENT.md', 'docs/QUICKSTART.md', 'docs/RELEASING.md', 'docs/RELEASE_NOTES_TREE.md', 'CONTRIBUTING.md'];
  const bad = [];
  for (const f of files) {
    const text = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const line of text.split('\n')) {
      const printed = /^\s*\$?\s*ruu (\d+\.\d+\.\d+)\s*$/.exec(line);
      if (printed && printed[1] !== version) bad.push(`${f}: prints ruu ${printed[1]} -- ${line.trim()}`);
      for (const m of line.matchAll(/ruu-lang-(\d+\.\d+\.\d+)/g)) {
        if (m[1] !== version) bad.push(`${f}: names a ruu-lang-${m[1]} tarball -- ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(bad, [], `these lines are not ${version}:\n${bad.join('\n')}`);
});
