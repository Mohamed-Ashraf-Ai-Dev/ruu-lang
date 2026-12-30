// THREE WORKFLOW GATES, RUN RATHER THAN READ.
//
// A step in a workflow is a shell script with GitHub's expressions in it, so it can be extracted and
// executed, and a gate that has never been seen red is a gate that cannot fail. Each case below runs
// the step's own body and then runs a broken copy of it to show the assertion bites: the red comes
// from the same script, with only the subject broken.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');
const RELEASE = join(root, '.github/workflows/release.yml');

// The body of one step's `run: |`, found by the step's own name. Six spaces for the step, eight for
// its keys, ten and more for the script.
function runBlock(text, stepName) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l === `      - name: ${stepName}`);
  if (at < 0) return null;
  let i = at + 1;
  while (i < lines.length && !/^ {8}run: \|/.test(lines[i])) {
    if (/^ {6}- /.test(lines[i])) return null; // the step ended without a run block
    i += 1;
  }
  if (i >= lines.length) return null;
  const body = [];
  for (let j = i + 1; j < lines.length; j++) {
    const line = lines[j];
    if (line.trim() === '') { body.push(''); continue; }
    const indent = line.length - line.trimStart().length;
    if (indent < 10) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}

// A lane's record, exactly as the "This lane's counts" step writes it. The lane gate reads it now:
// a lane green with no count is the defect that guard exists for, so every case supplies one unless
// it is deliberately testing the absence.
function laneRecord(over = {}) {
  return JSON.stringify({
    lane: 0, lanes: 6, files: ['tests/x.test.js'], tests: 3, pass: 3, fail: 0, skipped: 0,
    complete: true, why: null, ...over,
  });
}

function runScript(script, env, record) {
  const dir = mkdtempSync(join(tmpdir(), 'wf-'));
  if (record !== null && record !== undefined) writeFileSync(join(dir, 'lane.json'), record);
  const r = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    cwd: env.CWD || dir,
    env: { ...process.env, ...env, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary.md') },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

// ---- ci.yml, the four-lane gate: a lane that never ran is not a lane that passed ----------------
function laneGate(outcomes, text = readFileSync(CI, 'utf8'), record = laneRecord()) {
  const block = runBlock(text, 'Lane gate');
  assert.ok(block, 'ci.yml has no step named "Lane gate"');
  const script = block
    .replace(/\$\{\{ matrix\.lane \}\}/g, '0')
    .replace(/\$\{\{ steps\.tests\.outcome \}\}/g, outcomes.tests)
    .replace(/\$\{\{ steps\.skips\.outcome \}\}/g, outcomes.skips);
  return runScript(script, {}, record);
}

test('ci.yml lane gate: success passes, a red lane fails, and a SKIPPED lane fails too', () => {
  const ok = laneGate({ tests: 'success', skips: 'success' });
  assert.equal(ok.status, 0, `a lane whose tests and skip gate both passed was still failed:\n${ok.out}`);
  const red = laneGate({ tests: 'failure', skips: 'success' });
  assert.notEqual(red.status, 0, 'a failing test step did not fail the lane gate');
  const skipped = laneGate({ tests: 'skipped', skips: 'success' });
  assert.notEqual(skipped.status, 0,
    'a test step that never ran left the lane green: a lane that ran nothing is not a lane that passed');
  const noSkips = laneGate({ tests: 'success', skips: 'skipped' });
  assert.notEqual(noSkips.status, 0, 'a skipped skip-gate step did not fail the lane');
});

test('ci.yml lane gate, the control: with the skipped branch taken out, the same run is green', () => {
  const text = readFileSync(CI, 'utf8');
  // The pre-fix shape: the else branch that fails a skipped test step is gone, and nothing else is.
  const broken = text.replace(/^( *)else\n(?: *#[^\n]*\n)* *echo "::error::lane \$\{\{ matrix\.lane \}\} \$name never ran[^\n]*\n( *)fi ;;$/m, '$1$2fi ;;');
  assert.notEqual(broken, text, 'the control could not remove the skipped branch');
  const r = laneGate({ tests: 'skipped', skips: 'success' }, broken);
  assert.equal(r.status, 0, 'the control did not go green with the branch removed, so the assertion above proves nothing');
});

// THE COUNT, NOT THE WORD. A lane's steps can all report success while the lane executed nothing,
// because a file whose every test skipped stays green on purpose. The gate reads the lane's own
// record now, so both halves of that rule get a case: a lane at zero executed is red with its own
// message, and a lane that left no record at all is red as unmeasured rather than green.
test('ci.yml lane gate: a lane that executed nothing fails with its own message', () => {
  const zero = laneGate({ tests: 'success', skips: 'success' }, undefined,
    laneRecord({ tests: 4, pass: 0, fail: 0, skipped: 4 }));
  assert.notEqual(zero.status, 0, 'a lane whose every test skipped left the lane green');
  assert.match(zero.out, /executed none of the tests it was asked to run/,
    `the red did not name the zero count:\n${zero.out}`);
  const missing = laneGate({ tests: 'success', skips: 'success' }, undefined, null);
  assert.notEqual(missing.status, 0, 'a lane that left no record at all left the lane green');
  assert.match(missing.out, /left no count to read/,
    `the red did not say the count was missing:\n${missing.out}`);
});

// ---- release.yml, the vendored archives: checked where the check runs either way -----------------
const SEVEN = ['bearssl', 'freetype', 'harfbuzz', 'sheenbidi', 'text', 'sqlite', 'stb'];
function archiveTree(present) {
  const dir = mkdtempSync(join(tmpdir(), 'vendor-'));
  for (const d of SEVEN) {
    const p = join(dir, 'compiler/backend/vendor', d);
    mkdirSync(p, { recursive: true });
    if (present.includes(d)) writeFileSync(join(p, `lib${d}.a`), 'x');
  }
  return dir;
}

test('release.yml archive check: all seven present passes, one missing fails and is named', () => {
  const script = runBlock(readFileSync(RELEASE, 'utf8'), 'The vendored archives are all present');
  assert.ok(script, 'release.yml has no step named "The vendored archives are all present"');
  const full = runScript(script, { CWD: archiveTree(SEVEN) });
  assert.equal(full.status, 0, `the check failed on a complete set:\n${full.out}`);
  const short = runScript(script, { CWD: archiveTree(SEVEN.filter((d) => d !== 'harfbuzz')) });
  assert.notEqual(short.status, 0, 'a missing archive did not fail the check');
  assert.match(short.out, /harfbuzz/, `the failure did not name the empty directory:\n${short.out}`);
});

// ---- release.yml, the rehearsal says what it did not prove ---------------------------------------
test('release.yml says out loud that a rehearsal skipped the tag check', () => {
  const text = readFileSync(RELEASE, 'utf8');
  const step = /      - name: The tag check is skipped on a rehearsal, and says so\n {8}if: (.*)\n {8}run: \|/.exec(text);
  assert.ok(step, 'release.yml no longer has the step that reports the skipped tag check');
  assert.equal(step[1].trim(), "github.ref_type != 'tag'",
    'the notice step no longer runs exactly when the tag check does not');
  const script = runBlock(text, 'The tag check is skipped on a rehearsal, and says so')
    .replace(/\$\{\{ github\.ref_type \}\}/g, 'branch')
    .replace(/\$\{\{ github\.ref \}\}/g, 'refs/heads/scratch/x');
  const r = runScript(script, {});
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /::notice::ref_type=branch/, `the rehearsal notice does not name the ref type:\n${r.out}`);
  assert.match(r.out, /the tag check did not run/, `the notice does not say what did not happen:\n${r.out}`);
  // The control: with the step deleted, this test's own regex has to fail.
  const gone = text.replace(/      - name: The tag check is skipped on a rehearsal, and says so\n(?: {8}.*\n| {10}.*\n)*/, '');
  assert.notEqual(gone, text, 'the control could not delete the step');
  assert.equal(/      - name: The tag check is skipped on a rehearsal, and says so/.test(gone), false,
    'the control did not remove the step, so the assertion above proves nothing');
});
