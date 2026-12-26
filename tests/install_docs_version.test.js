// The install pages must not pin a release that is not this one.
//
// 1.1.0 shipped a README whose Install section linked releases/tag/v1.0.3 and printed
// `ruu 1.0.3 (build 1.0.0-235a777)`, and a docs/INSTALL.md that cloned --branch v1.0.0 twice. A
// reader who checked out the release they were told about followed that page and installed the
// previous release, and nothing on the page could tell them. Nothing was checking either page: the
// version bump touched package.json, CHANGELOG.md and the notes, and the two pages that a new user
// reads first kept pointing backwards. This test is that check.
//
// The rule has two halves. A page that has to be true for whatever release it ships in says
// `<version>`; a page that pins a number must pin THIS tree's version, which is what the executed
// transcripts in docs/INSTALL.md do because they run and compare their output. Pages that are the
// record of a past release are exempt and say so by name: a record keeps the version it recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;

// Every form a page can pin a release in: a tarball name, a clone branch, a release link, and the
// output of `ruu --version`.
const PATTERNS = [
  /ruu-lang-(\d+\.\d+\.\d+)/g,
  /--branch v(\d+\.\d+\.\d+)/g,
  /releases\/tag\/v(\d+\.\d+\.\d+)/g,
  /\bruu (\d+\.\d+\.\d+) \(build/g,
  // Prose that pins the release without naming a tarball: "this is version 1.0.0" was how
  // docs/STABILITY.md sat a release behind the tree with nothing to notice it.
  /this is version (\d+\.\d+\.\d+)/g,
];

// The record pages. Each of these describes what a named past release was or did, so pinning is the
// correct behaviour there and an exemption is not a loophole.
const RECORDS = new Set(['CHANGELOG.md', 'docs/COMPATIBILITY.md', 'docs/ANDROID.md', 'docs/RELEASING.md']);
const isRecord = (page) => RECORDS.has(page) || /^docs\/RELEASE-NOTES-/.test(page);

// Pages whose install instructions must stay true for whatever release they ship in.
const PLACEHOLDER = ['README.md', 'docs/QUICKSTART.md', 'CONTRIBUTING.md'];

const pages = ['README.md', ...readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

const pins = (text) => {
  const found = [];
  for (const re of PATTERNS) for (const m of text.matchAll(re)) found.push(m);
  return found;
};

test('no page pins a release other than this one', () => {
  const wrong = [];
  for (const page of pages) {
    if (isRecord(page)) continue;
    const text = readFileSync(join(root, page), 'utf8');
    for (const m of pins(text)) {
      if (m[1] === version) continue;
      const line = text.slice(0, m.index).split('\n').length;
      wrong.push(`${page}:${line} pins ${m[1]} where this tree is ${version}: ${m[0]}`);
    }
  }
  assert.deepEqual(wrong, [], `pages that install or download a different release:\n  ${wrong.join('\n  ')}`);
});

test('the pages that must stay true say <version> instead of a number', () => {
  const pinned = [];
  for (const page of PLACEHOLDER) {
    const text = readFileSync(join(root, page), 'utf8');
    assert.ok(text.includes('<version>'), `${page} shows no <version> placeholder, so it has to pin a number`);
    for (const m of pins(text)) pinned.push(`${page}: ${m[0]}`);
  }
  assert.deepEqual(pinned, [], `these name a version where <version> would stay true:\n  ${pinned.join('\n  ')}`);
});

test('RUU-CURRENT.md states this tree\'s version', () => {
  const text = readFileSync(join(root, 'RUU-CURRENT.md'), 'utf8');
  const m = /^Version `(\d+\.\d+\.\d+)`\./m.exec(text);
  assert.ok(m, 'RUU-CURRENT.md no longer opens with a Version line, so nothing checks what it claims');
  assert.equal(m[1], version, `RUU-CURRENT.md says ${m[1]}; package.json says ${version}`);
});

test('the checkout route does not need root, and the package route names a prefix', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(!/npm install -g \./.test(readme),
    'README tells the reader to run `npm install -g .`, which fails with EACCES unless they are root');
  assert.ok(/npm i -g --prefix/.test(readme),
    'README installs the package tarball without --prefix, which is the command that fails on a system prefix');
  assert.ok(readme.includes('node bin/ruu.js'),
    'README has no route that works from a checkout with nothing installed');
});
