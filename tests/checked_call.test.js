// A literal argument to a function with a `_check` sibling is checked at build time; a computed one
// is not, and takes the run-time path it always had.
//
// THE RED-BEFORE IS IN THE SAME FILE AND TURNS OFF ONLY THE RULE: the same source, through the same
// loader, once with compile-time checks on and once with them off. A test that passes with the hook
// disabled proves nothing, so both halves are asserted here and neither is a copy of the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadFile, setCompileChecks, CheckFailed } from '../compiler/interpreter/interpreter.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tests/checkedcall');
const file = (f) => join(dir, f);
const opts = { roots: [{ dir }] };

test('a bad literal is refused by the check, and the message is the check\'s own sentence', () => {
  setCompileChecks(true);
  const r = loadFile(file('bad.ruu'), opts);
  assert.equal(r.ok, false, 'the literal was accepted, so nothing checked it');
  const text = r.diagnostics.map((d) => `${d.code} ${d.message}`).join('\n');
  // The sentence is the checking function's, not the compiler's: that is what "reports the
  // diagnostic the checking function returns" means.
  assert.match(text, /checks::words: the text is empty, so there is no word to count/, text);
  assert.match(text, /E0220/, text);
  const d = r.diagnostics.find((x) => x.code === 'E0220');
  assert.equal(d.line, 4, `the diagnostic points at line ${d.line}, not at the call`);
});

// THE RED-BEFORE: the same source, the same loader, the rule off. If this ever stops building, the
// rule is no longer what refused the bad literal above and that test is proving something else.
test('the same bad literal builds with the rule off, which is what makes the refusal the rule\'s', () => {
  setCompileChecks(false);
  try {
    const r = loadFile(file('bad.ruu'), opts);
    assert.ok(r.program, 'the program did not load with checks off');
  } finally {
    setCompileChecks(true);
  }
});

test('a good literal builds with the rule on', () => {
  setCompileChecks(true);
  const r = loadFile(file('good.ruu'), opts);
  assert.ok(r.program);
});

test('a computed argument is not checked, and takes the run-time path', () => {
  setCompileChecks(true);
  // The argument is a variable, not a literal: no check runs, so nothing is refused here.
  const r = loadFile(file('computed.ruu'), opts);
  assert.ok(r.program);
});

// And the build path goes through the same loader: a subprocess build of the bad literal stops.
test('ruu build stops on the bad literal', { timeout: 120000 }, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-checked-'));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(dir, 'bad.ruu'), '--backend=llvm',
    `--module-root=${dir}`, `--out=${out}`], { encoding: 'utf8', cwd: root });
  assert.notEqual(b.status, 0, `the build succeeded, so nothing checked the literal:\n${b.stdout}${b.stderr}`);
  assert.match(b.stderr + b.stdout, /the text is empty, so there is no word to count/, b.stderr + b.stdout);
});

// THE BUDGET IS PART OF THE DESIGN, so it gets its own case: a checking function that never answers
// must be refused by name, with the budget in the sentence, rather than hanging the build or passing
// it. The numbers in the message are the ones in interpreter.js.
test('a check that never finishes is refused by name, with the budget in the sentence', () => {
  setCompileChecks(true);
  const r = loadFile(file('slow.ruu'), opts);
  assert.equal(r.ok, false, 'a check that loops forever passed the build');
  const text = r.diagnostics.map((d) => `${d.code} ${d.message}`).join('\n');
  assert.match(text, /the compile-time check for slowcheck::count did not finish within 50000 steps/, text);
  assert.match(text, /E0219/, text);
});

// And a checking function that touches an extern is refused when the MODULE is checked, once, not
// when some build happens to call the marked function.
test('a check that touches an extern is refused at the module', () => {
  setCompileChecks(true);
  const r = loadFile(file('extern.ruu'), opts);
  assert.equal(r.ok, false, 'a checking function that calls an extern was accepted');
  const text = r.diagnostics.map((d) => `${d.code} ${d.message}`).join('\n');
  assert.match(text, /'externcheck::size_check' touches an extern \('externcheck::c2d_now'\)/, text);
  assert.match(text, /E0218/, text);
});
