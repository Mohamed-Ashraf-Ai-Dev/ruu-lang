// A literal argument to a function with a `_check` sibling is checked at build time; a computed one
// is not, and takes the run-time path it always had.
//
// THE RED-BEFORE IS IN THE SAME FILE AND TURNS OFF ONLY THE RULE: the same source, through the same
// loader, once with compile-time checks on and once with them off. A test that passes with the hook
// disabled proves nothing, so both halves are asserted here and neither is a copy of the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync } from 'node:fs';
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

// ---- a real library, not a test module: fmt::format ----------------------------------------------
// The template is one argument of two - the second is a Vec<Arg> built at run time - so the rule is
// scoped by what the check takes: a one-parameter `_check` reads the template and never touches the
// Vec. What it refuses is the template's own syntax; the VERB COUNT cannot be checked at build time,
// because the arguments' number lives in that Vec.

const buildIn = (fixture, roots) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-fmt-'));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(dir, fixture), '--backend=llvm',
    ...roots.map((r) => `--module-root=${r}`), `--out=${out}`], { encoding: 'utf8', cwd: root });
  return { status: b.status, text: (b.stdout ?? '') + (b.stderr ?? ''), bin: join(out, 'program') };
};

test('fmt::format: a bad literal template is refused at build, at the call', () => {
  const r = buildIn('fmt_bad.ruu', [join(root, 'compiler/stdruu'), dir]);
  assert.notEqual(r.status, 0, `the build succeeded, so nothing checked the template:\n${r.text}`);
  assert.match(r.text, /E0220\]: fmt::format: a '%' at 13 has no conversion letter/, r.text);
  assert.match(r.text, /fmt_bad\.ruu:6:22/, `the diagnostic is not at the call's line and column: ${r.text}`);
});

test('fmt::format: a good literal template builds and runs', () => {
  const r = buildIn('fmt_good.ruu', [join(root, 'compiler/stdruu'), dir]);
  assert.equal(r.status, 0, r.text);
  const run = spawnSync(r.bin, [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /value 7 ok/, run.stdout);
});

test('fmt::format: a computed template is not checked and takes the run-time path', () => {
  const r = buildIn('fmt_computed.ruu', [join(root, 'compiler/stdruu'), dir]);
  assert.equal(r.status, 0, `a computed template was refused at build, which it must not be:\n${r.text}`);
  const run = spawnSync(r.bin, [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /runtime fmt::bad_template/, run.stdout);
});

// THE RED-WHEN-REMOVED FOR THE FMT MARKER IS A MEASURED MUTATION, not a test case, because the
// compiler refuses two copies of a module across roots ("module 'fmt' is defined more than once"), so
// a test cannot shadow the stdlib's fmt.ruu. Measured by hand on this tree: renaming
// `format_check` to `format_check_disabled` in compiler/stdruu/fmt.ruu and rebuilding fmt_bad.ruu
// SUCCEEDS, and the file was restored byte for byte (cmp). The rule's own red-before, with the rule
// off, is the setCompileChecks case above.
