// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// std/ is optional: a missing prelude or signature file is not an error. A file that is
// there but broken must be reported with its real cause instead of being swallowed, which
// used to leave a program compiling with no prelude types and no non-crypto signatures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadPrelude, PRELUDE_ITEMS, PRELUDE_PROBLEM } from '../compiler/semantic/prelude.js';
import { loadStdSignatures, STD, SIGNATURES_PROBLEM } from '../compiler/semantic/stdlib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const dir = mkdtempSync(join(tmpdir(), 'ruu-std-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = (name, body) => {
  const p = join(dir, `${n++}-${name}`);
  writeFileSync(p, body);
  return pathToFileURL(p);
};

test('the shipped std/ prelude and signatures load', () => {
  assert.equal(PRELUDE_PROBLEM, null, 'the shipped prelude loads cleanly');
  assert.equal(SIGNATURES_PROBLEM, null, 'the shipped signatures load cleanly');
  assert.ok(PRELUDE_ITEMS.length > 0, 'the shipped prelude declares types');
  assert.ok(STD['crypto::sha256'], 'the crypto signatures are always there');
  assert.ok(STD['string::pad_left'], 'the std/ signatures are merged in');
});

test('a missing std file is not a problem', async () => {
  const missing = pathToFileURL(join(dir, 'no-such-file.js'));
  assert.deepEqual(await loadPrelude(missing), { items: [], problem: null });
  assert.deepEqual(await loadStdSignatures(missing), { types: {}, parseType: null, problem: null });
});

test('a prelude that throws while loading is reported with the real cause', async () => {
  const r = await loadPrelude(file('prelude-throws.js', 'throw new Error("boom from the prelude");\n'));
  assert.equal(r.items.length, 0);
  assert.match(r.problem, /std\/prelude\.js is present but could not be loaded/);
  assert.match(r.problem, /boom from the prelude/);
});

test('a prelude with a syntax error is reported with the real cause', async () => {
  const r = await loadPrelude(file('prelude-syntax.js', 'export const PRELUDE = ;\n'));
  assert.equal(r.items.length, 0);
  assert.match(r.problem, /std\/prelude\.js is present but could not be loaded/);
});

test('a prelude that does not export a string is reported', async () => {
  const r = await loadPrelude(file('prelude-shape.js', 'export const PRELUDE = 42;\n'));
  assert.equal(r.items.length, 0);
  assert.match(r.problem, /does not export a PRELUDE string/);
});

test('Ruu source in the prelude that does not parse is reported', async () => {
  const r = await loadPrelude(file('prelude-bad-ruu.js', 'export const PRELUDE = "struct {";\n'));
  assert.equal(r.items.length, 0);
  assert.match(r.problem, /the prelude in std\/prelude\.js does not parse/);
});

test('a good prelude still loads its declarations', async () => {
  const r = await loadPrelude(file('prelude-good.js', 'export const PRELUDE = "struct Zed { x: int64 }";\n'));
  assert.equal(r.problem, null);
  assert.deepEqual(r.items.map((it) => `${it.type} ${it.name}`), ['Struct Zed']);
});

test('signatures that throw while loading are reported with the real cause', async () => {
  const r = await loadStdSignatures(file('sig-throws.js', 'throw new Error("boom from the signatures");\n'));
  assert.deepEqual(r.types, {});
  assert.match(r.problem, /std\/signatures\.js is present but could not be loaded/);
  assert.match(r.problem, /boom from the signatures/);
});

test('signatures without a STD_TYPES object are reported', async () => {
  const r = await loadStdSignatures(file('sig-shape.js', 'export const OTHER = {};\n'));
  assert.deepEqual(r.types, {});
  assert.match(r.problem, /does not export a STD_TYPES object/);
});

test('good signatures load their table and parseType', async () => {
  const r = await loadStdSignatures(file('sig-good.js', 'export const STD_TYPES = { "x::y": { params: [], ret: "any" } };\nexport function parseType(s) { return s; }\n'));
  assert.equal(r.problem, null);
  assert.deepEqual(Object.keys(r.types), ['x::y']);
  assert.equal(typeof r.parseType, 'function');
});

// The defect itself: a bare `catch {}` cannot tell a missing optional file from a broken
// one, so it hid real errors. Neither loader may go back to one.
test('the prelude and signature loaders name the error they catch', () => {
  for (const f of ['compiler/semantic/prelude.js', 'compiler/semantic/stdlib.js']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /catch\s*\{/, `${f} must not use a bare catch`);
  }
});

// End to end: a broken prelude in a real install is reported, once, when the checker runs,
// and the program still checks (std/ stays optional, a broken file just stops being silent).
test('a broken std/prelude.js is reported once by the checker', () => {
  const tree = mkdtempSync(join(tmpdir(), 'ruu-broken-'));
  try {
    cpSync(join(root, 'compiler'), join(tree, 'compiler'), { recursive: true });
    mkdirSync(join(tree, 'std'));
    writeFileSync(join(tree, 'std', 'prelude.js'), 'export const PRELUDE = "struct {";\n');
    const checker = pathToFileURL(join(tree, 'compiler', 'semantic', 'checker.js')).href;
    const script = `import { checkSource } from ${JSON.stringify(checker)};
const a = checkSource('fn main() { print("ok"); }');
const b = checkSource('fn main() { print("ok"); }');
console.log('errors=' + [...a.diagnostics, ...b.diagnostics].filter((d) => d.severity === 'error').length);`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const notes = r.stderr.split('\n').filter((l) => l.startsWith('ruu:'));
    assert.equal(notes.length, 1, `expected one note, got: ${r.stderr}`);
    assert.match(notes[0], /the prelude in std\/prelude\.js does not parse/);
    assert.match(r.stdout, /errors=0/, 'the program still checks');
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});
