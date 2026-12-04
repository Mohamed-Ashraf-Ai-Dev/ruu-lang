import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate } from '../compiler/backend/gen_unicode_case.mjs';

// The case tables in unicode_case.js are read out of the JavaScript engine. The file
// records the Unicode version it was generated under. The text can only be compared
// byte for byte against an engine with the same Unicode version: node 20 ships an older
// Unicode than the one the checked-in tables come from, and its output differs without
// the file being stale. On a different version the test is skipped, and says why.
// To refresh the tables, run with the node you want to pin and
//   node compiler/backend/gen_unicode_case.mjs > compiler/backend/unicode_case.js
test('unicode_case.js matches the case mapping of this JavaScript engine', (t) => {
  const file = new URL('../compiler/backend/unicode_case.js', import.meta.url);
  const text = readFileSync(file, 'utf8');
  const m = /^\/\/ Engine: node \S+, Unicode (\S+?)\.$/m.exec(text);
  assert.ok(m, 'unicode_case.js has no "Engine: node ..., Unicode X." header line');
  const tableVersion = m[1];
  if (tableVersion !== process.versions.unicode) {
    t.skip(`checked-in tables are Unicode ${tableVersion}, this node (${process.version}) has ` +
      `Unicode ${process.versions.unicode}; byte comparison is only meaningful on the same version`);
    return;
  }
  // Compare the mapping, not the engine string: the header records which node produced the
  // file, and a different node version with the same Unicode version must not fail the test.
  const strip = (t) => t.replace(/^\/\/ Engine: .*$/m, '');
  assert.equal(strip(text), strip(generate()));
});
