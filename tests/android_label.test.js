// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The launcher label is text a person reads, so it is its own field: "name" is the package name and
// has to stay an identifier (it is an import segment and a directory name), and "label" carries the
// words under the icon in any script. An Arabic app whose home-screen label is ascii is a mismatch
// nobody should have to accept, and it was one until this field existed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManifest } from '../compiler/backend/apk/project.js';
import { validateManifest } from '../compiler/package/manifest.js';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { manifestSpec } from '../compiler/backend/apk/build_android.js';

const ARABIC = 'مواقيت';

test('a project file carries an Arabic launcher label into the manifest', () => {
  const m = parseManifest(JSON.stringify({ name: 'mawaqit', label: ARABIC, package: 'dev.ruu.mawaqit', version: '1.0.0' }), 'app.zip');
  assert.equal(m.label, ARABIC);
  assert.equal(m.pkg, 'dev.ruu.mawaqit');
  const bytes = writeManifest(manifestSpec({ pkg: m.pkg, label: m.label, versionCode: 1, versionName: '1.0.0' }));
  // The writer's string pool is UTF-8 (the pool header's UTF8 flag), so the label has to be in there
  // as itself and not mangled into question marks by an ascii assumption somewhere in the writer.
  assert.ok(bytes.includes(Buffer.from(ARABIC, 'utf8')), 'the Arabic label is in the manifest bytes');
});

test('a project with no label keeps the name as its label', () => {
  const m = parseManifest(JSON.stringify({ name: 'mawaqit', package: 'dev.ruu.mawaqit' }), 'app.zip');
  assert.equal(m.label, 'mawaqit');
});

test('a label that is not text is refused by name', () => {
  assert.throws(() => parseManifest(JSON.stringify({ name: 'mawaqit', label: '' }), 'app.zip'), /label/);
  assert.throws(() => parseManifest(JSON.stringify({ name: 'mawaqit', label: 7 }), 'app.zip'), /label/);
});

test('the package manifest accepts a label and still refuses a non-identifier name', () => {
  const ok = validateManifest({ name: 'mawaqit', label: ARABIC, version: '1.0.0', entry: 'main.ruu' }, 'ruu.json');
  assert.equal(ok.label, ARABIC);
  assert.equal(ok.name, 'mawaqit');
  assert.throws(() => validateManifest({ name: ARABIC, version: '1.0.0', entry: 'main.ruu' }, 'ruu.json'), /package name/);
});
