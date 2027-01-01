// The drift cases, asserted on each backend's OWN output. Two engines (PCRE2 on llvm and wasm, node's
// RegExp on the interpreter and js) have to print the same bytes for the same program, and this is the
// file that says whether they do. It never compares one implementation against the other: each backend
// is compared with the same expected text.
//
// The cases are chosen where two regex engines are most likely to disagree inside the core they both
// claim to implement: empty-match iteration over multi-byte text, \b at the edges, a lazy quantifier, a
// backreference whose number depends on nested groups, lookbehind, \p{...} beside an ASCII \w, $ before
// a trailing newline, a capture that did not take part, the empty pattern, a match in the middle of
// non-ASCII, and caseless matching.
//
// ONE OF THESE FORCED A REAL FIX rather than a note. `$` before a trailing newline is TRUE in PCRE2 and
// FALSE in ECMAScript, and both engines compiled the pattern happily - the exact failure this file
// exists to catch: a pattern that compiles on both and matches differently. The js side now rewrites an
// unescaped `$` (outside a class, with m off) to the zero-width lookahead (?=\n?$), which is PCRE2's
// meaning, so the two agree instead of the difference being documented as a tolerance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixture = new URL('./regex/equivalence.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-regex-eq-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECTED =
  'empty-matches 6\n' +                        // one per character boundary, including the end
  'word-edges true false\n' +                  // \b at the word edge, and not inside a word
  'lazy 0..1[a]\n' +                           // a+? takes the shortest match
  'backref 0..3[abb]\n' +                      // \3 is (b) in ((a)(b))\3
  'lookbehind true\n' +
  'unicode-class true ascii-w false\n' +       // \p{L} matches Arabic; \w is deliberately ASCII
  'dollar-newline true\n' +                    // PCRE2's $, which ECMAScript does not have
  'absent-group true false 0..4[مر]\n' +       // a capture that did not take part, after non-ASCII
  'empty-pattern true no-match false\n' +
  'mid-text 2..3[1]\n' +                       // a span inside non-ASCII text
  // The shape where a zero-width $ substitution could differ in what it CAPTURES: a group after the
  // anchor, on a subject ending in a newline. It must take part, and capture exactly the newline.
  'dollar-groups 0..4 g1=foo g2=true g2len=1\n' +
  'caseless true\n';

function build(backend, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  const b = spawnSync(process.execPath, [ruu, 'build', fixture, `--backend=${backend}`, `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${backend} build failed:\n${b.stdout}\n${b.stderr}`);
  const entry = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
  const r = backend === 'llvm'
    ? spawnSync(entry, [], { env, encoding: 'utf8', timeout: 120000 })
    : spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${backend} run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

test('llvm (PCRE2): the drift cases', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(build('llvm', 'eq-llvm'), EXPECTED);
});

test('wasm (the same PCRE2): the same lines', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(build('wasm', 'eq-wasm'), EXPECTED);
});

test("the interpreter (node's RegExp): the same lines", () => {
  const r = spawnSync(process.execPath, [ruu, 'run', fixture], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test("js (node's RegExp through the runtime): the same lines", () => {
  assert.equal(build('js', 'eq-js'), EXPECTED);
});
