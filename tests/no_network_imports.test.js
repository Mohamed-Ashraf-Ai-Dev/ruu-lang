// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// No example loads code from the network: the interop example used to import nanoid from a CDN,
// so its browser test depended on the internet (and flaked when it was slow or unreachable).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cases, reportCases } from './helpers/cases.js';

const root = new URL('..', import.meta.url).pathname;
const walk = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

test('no example imports a module or script from an http(s) URL', () => {
  const bad = [];
  for (const f of cases('no_network_imports', walk(join(root, 'examples')).filter((p) => p.endsWith('.ruu')))) {
    const src = readFileSync(f, 'utf8');
    if (/(import_module|load_script|import_script)\s*\(\s*"https?:/.test(src)) bad.push(f);
  }
  assert.deepEqual(bad, []);
});

test('no vendored example module imports from a URL', () => {
  for (const f of walk(join(root, 'examples', 'js', 'nanoid')).filter((p) => p.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /from\s+['"]https?:/, f);
  }
});

test('the vendored nanoid works and ships its MIT license', async () => {
  const dir = join(root, 'examples', 'js', 'nanoid');
  assert.match(readFileSync(join(dir, 'LICENSE'), 'utf8'), /^The MIT License \(MIT\)/);
  assert.ok(existsSync(join(dir, 'url-alphabet', 'index.js')));
  const { nanoid, customAlphabet } = await import(pathToFileURL(join(dir, 'index.browser.js')).href);
  const id = nanoid();
  assert.equal(id.length, 21);
  assert.match(id, /^[A-Za-z0-9_-]{21}$/);
  assert.equal(customAlphabet('ab', 8)().length, 8);
  assert.notEqual(nanoid(), nanoid());
});

test('the interop example points at the vendored copy and the VENDORED notes list it', () => {
  assert.match(readFileSync(join(root, 'examples/js/interop_test.ruu'), 'utf8'), /import_module\("\.\/nanoid\/index\.browser\.js"/);
  assert.match(readFileSync(join(root, 'examples/js/VENDORED.md'), 'utf8'), /nanoid\/ {2}nanoid 5\.0\.4/);
});
test.after(() => reportCases('no_network_imports'));
