// `node --test` exits 0 on a path that does not exist: two real files and two missing ones print
// "# tests 2 / # pass 2 / # fail 0", exit 0, and nothing in the output says a file was never opened.
// A green count was quoted to the user as "three files green" when two of the three paths did not
// exist. This checks the sweep that stops it, in both directions, over a fixture tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../tools/ci/test-path-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'testpath-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function tree(files) {
  const d = mkdtempSync(join(dir, 't-'));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), body);
  }
  return d;
}
const T = (n) => 'tests/' + n + '.test.js';
const check = (d) => {
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/test-path-check.mjs'), '--root', d], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

test('the scan counts invocations and collects both invocations and mentions', () => {
  const r = scan('run node --test ' + T('a') + '\nthe comment names ' + T('b') + '\n');
  assert.equal(r.invocations, 1);
  assert.deepEqual(r.paths.map((p) => `${p.kind}:${p.path}`), ['invocation:' + T('a'), 'mention:' + T('a'), 'mention:' + T('b')]);
});

test('GREEN when every path an invocation names exists', () => {
  const d = tree({ [T('a')]: '// a\n', 'run.sh': 'node --test ' + T('a') + '\n' });
  const v = check(d);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /1 invocation/);
});

test('RED when an invocation names a path that does not exist, and the message names it', () => {
  const d = tree({ [T('a')]: '// a\n', 'run.sh': 'node --test ' + T('a') + ' ' + T('does_not_exist') + '\n' });
  const v = check(d);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /tests\/does_not_exist\.test\.js/);
  assert.match(v.out, /run\.sh:1/);
});

test('RED on a path named only in a comment or a doc, because that is a pointer a reader follows', () => {
  const d = tree({ [T('a')]: '// a\n', 'run.sh': 'node --test ' + T('a') + '\n', 'NOTES.md': 'see ' + T('renamed_away') + '\n' });
  const v = check(d);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /tests\/renamed_away\.test\.js/);
});

test('a path with a prefix is taken whole, so a real file is not reported as a missing tail', () => {
  const d = tree({ [T('a')]: '// a\n', 'run.sh': 'node --test ' + T('a') + '\n', ['tools/webharness/' + 'tests/' + 'defects.mjs']: '// x\n', 'NOTES.md': 'tools/webharness/' + 'tests/defects.mjs tracks them\n' });
  const v = check(d);
  assert.equal(v.status, 0, v.out);
});

test('an angle-bracket path is skipped, and a plain path beside it is still checked', () => {
  const d = tree({ [T('a')]: '// a\n', 'run.sh': 'node --test ' + T('a') + '\n', 'NOTES.md': 'write it as tests/<name>.test.js; the real one is ' + T('gone_away') + '\n' });
  const v = check(d);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /tests\/gone_away\.test\.js/, 'the plain path beside the bracketed one is still a pointer');
  assert.doesNotMatch(v.out, /tests\/<name>/, 'the bracketed one is skipped');
});

test('REFUSES when it finds no invocation at all, because an empty scan is not a pass', () => {
  const d = tree({ 'NOTES.md': 'nothing here\n' });
  const v = check(d);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /REFUSE/);
});
