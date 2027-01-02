// A tag push is a `push` event, and seven jobs in ci.yml are gated on the event name so that a push
// to a branch stays cheap. Before this test existed, a tag push therefore ran none of them: v1.0.0's
// own tag-push run skipped the test matrix, both conformance lanes, the fuzz suite, the site suite
// and the physics bench, and the tree that produced the tag was verified only because a dispatch had
// happened to run on the same commit first. The distinction the repository needs is tag versus
// branch, not dispatch versus push.
//
// The std differential was on that list and is deliberately off it now. It was gated to dispatch,
// the nightly and a tag, and the verdict job did not depend on it, so neither a push nor a pull
// request ran it and nothing read it: on 13 December 2026 the dispatch run 49083133149 was the first
// run to execute it at that head, and it was red on three slices because the js backend could not
// lower sdl3::. The fix is not a wider condition - a lane the verdict gate reads has to run wherever
// that gate runs, so the job has no condition at all and the verdict job depends on it. Removing it
// from GATED is what this test asserts: a job with no condition cannot be tag-gated, and the set
// assertion below fails if a condition comes back without a reason being added here.
//
// This test reads the workflow file and evaluates each job's `if:` condition the way GitHub would for
// a tag push and for a push to a branch, and it asserts the two answers differ in the direction that
// matters: a tag runs the job, a branch does not. It is deliberately not a grep for a substring. A
// condition rewritten to something that no longer admits tags - the exact revert this is here to
// catch - still contains the words, and only evaluation shows it.
//
// The evaluator supports the operators these conditions actually use: ||, ==, !=, parentheses, string
// literals, startsWith and contains, and the github.* fields they read. Anything else throws, so a
// condition written in a form this file cannot read turns the test red instead of passing unread.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');

// The seven jobs this test exists for, by id, with the reason each one was dispatch-gated.
// `test` is not here: main removed its event gate outright (a pull_request run skipped it and the PR
// read green), so it runs on every event, a tag push included, and there is no condition to hold. A
// job that gains a condition again lands in the list above by failing the set assertion below.
const GATED = {
  conformance: 'conformance on node 22',
  site: 'the site suite',
  native: 'the native conformance lane',
  // fuzz is NOT here since 31 Dec 2026: it moved to .github/workflows/fuzz.yml, so it no longer
  // carries a condition in this file to hold. The test below keeps the move and its triggers.
  'device-tests': 'the emulator device tests',
  'physics-bench': 'the physics bench',
  'leak-gate-nightly': 'the nightly leak run, which a release tag carries as well as the nightly schedule',
  'unowned-suite-issue': 'the issue a red nightly opens, which only a failed schedule can produce - a tag, a dispatch and a pull request have no nightly result to report',
  'kitfont-device': 'the kitfont device artifact, off the pull_request path so a sixth test lane has a slot',
  physlab: 'the physlab build and its tests, off the pull_request path so a sixth test lane has a slot',
  'physlab-device': 'the phone-face label frame: it calls the emulator workflow with physlab every night, so the app stage asserts a face and a width without a human dispatch - and a release tag is the run that should carry it',
  sdl3: 'the sdl3 archive, off the pull_request path so a sixth test lane has a slot',
};

// A JOB GATED ON THE EVENT NAME THAT IS NOT A SUITE, and must not run for a tag. GATED is the set of
// jobs whose condition reads the event name, and the assertions below hold every one of them to "runs
// for a tag, not for a branch push" - which is right for a suite and wrong for this one: it reports a
// failed nightly, so a tag and a dispatch have no nightly result to report. Naming the exception with
// its reason is the same mechanism as naming the set, and it is what stops a real suite being excused
// by being written into this map instead of into GATED.
const NOT_ON_TAG = {
  'unowned-suite-issue': 'the issue a red nightly opens: it reports a failed schedule, so a tag, a dispatch and a pull request have no nightly result to report and it must not run for any of them',
};

// ---- the job table, read from the workflow ------------------------------------------------
// A job header is exactly two spaces of indent and an identifier; the job's condition is the first
// four-space `if:` line after it, before the next job header.
function jobs(text) {
  const lines = text.split('\n');
  const out = [];
  let inJobs = false;
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
    if (!inJobs) continue;
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (header) { cur = { id: header[1], line: i + 1, cond: null }; out.push(cur); continue; }
    const cond = /^ {4}if:\s*(.+?)\s*$/.exec(line);
    if (cond && cur && cur.cond === null) cur.cond = { text: cond[1], line: i + 1 };
  }
  return out;
}

// ---- the evaluator -------------------------------------------------------------------------
function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'") {
      let j = i + 1, s = '';
      while (j < src.length) {
        if (src[j] === "'" && src[j + 1] === "'") { s += "'"; j += 2; continue; }
        if (src[j] === "'") break;
        s += src[j++];
      }
      if (j >= src.length) throw new Error(`unterminated string literal in: ${src}`);
      toks.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    if (src.startsWith('||', i)) { toks.push({ t: 'or' }); i += 2; continue; }
    if (src.startsWith('&&', i)) { toks.push({ t: 'and' }); i += 2; continue; }
    if (src.startsWith('==', i)) { toks.push({ t: 'eq' }); i += 2; continue; }
    if (src.startsWith('!=', i)) { toks.push({ t: 'ne' }); i += 2; continue; }
    if (c === '(') { toks.push({ t: '(' }); i++; continue; }
    if (c === ')') { toks.push({ t: ')' }); i++; continue; }
    if (c === ',') { toks.push({ t: ',' }); i++; continue; }
    const ident = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (ident) { toks.push({ t: 'id', v: ident[0] }); i += ident[0].length; continue; }
    throw new Error(`this evaluator does not understand ${JSON.stringify(c)} in: ${src}`);
  }
  return toks;
}

function evaluate(expr, ctx) {
  const toks = tokenize(expr);
  let p = 0;
  const peek = () => toks[p];
  const take = (t) => { const x = toks[p]; if (!x || x.t !== t) throw new Error(`expected ${t} in: ${expr}`); p++; return x; };
  function primary() {
    const x = peek();
    if (!x) throw new Error(`unexpected end of condition: ${expr}`);
    if (x.t === 'str') { p++; return x.v; }
    if (x.t === '(') { p++; const v = orExpr(); take(')'); return v; }
    if (x.t === 'id') {
      p++;
      if (x.v === 'startsWith' || x.v === 'contains') {
        take('(');
        const a = orExpr();
        take(',');
        const b = orExpr();
        take(')');
        return x.v === 'startsWith' ? String(a ?? '').startsWith(String(b ?? '')) : String(a ?? '').includes(String(b ?? ''));
      }
      // failure() is the one call GitHub gives a job condition that reads the run's own state rather
      // than the event. It is read from ctx.failure, which is false unless a case sets it, so a
      // condition using it can be evaluated in both directions instead of assumed.
      if (x.v === 'failure' || x.v === 'success' || x.v === 'cancelled') {
        take('(');
        take(')');
        return x.v === 'failure' ? Boolean(ctx.failure) : !Boolean(ctx.failure);
      }
      // `needs.<job>.outputs.<name>` is the other namespace a job condition reads: a path filter's
      // answer arrives there, so a condition that gates on a changed path cannot be evaluated without
      // it. Both namespaces are resolved the same way, and an unknown one still throws.
      const root = x.v.startsWith('github.') ? ctx.github
        : x.v.startsWith('needs.') ? ctx.needs
        : null;
      if (!root) throw new Error(`unknown identifier ${x.v} in: ${expr}`);
      return x.v.split('.').slice(1).reduce((o, k) => (o == null ? undefined : o[k]), root);
    }
    throw new Error(`unexpected token ${x.t} in: ${expr}`);
  }
  function cmp() {
    let left = primary();
    for (;;) {
      const x = peek();
      if (!x || (x.t !== 'eq' && x.t !== 'ne')) return left;
      p++;
      const right = primary();
      const eq = left == right; // eslint-disable-line eqeqeq -- GitHub compares loosely here
      left = x.t === 'eq' ? eq : !eq;
    }
  }
  // && BINDS TIGHTER THAN ||, the way GitHub reads it. Written as its own level rather than folded
  // into orExpr so that `a || b && c` is `a || (b && c)`: the opposite grouping would make a condition
  // whose pull-request branch is guarded by a path filter fire on every event.
  function andExpr() {
    let v = cmp();
    while (peek() && peek().t === 'and') { p++; const r = cmp(); v = Boolean(v) && Boolean(r); }
    return v;
  }
  function orExpr() {
    let v = andExpr();
    while (peek() && peek().t === 'or') { p++; const r = andExpr(); v = Boolean(v) || Boolean(r); }
    return v;
  }
  const v = orExpr();
  if (p !== toks.length) throw new Error(`trailing tokens in: ${expr}`);
  return v;
}

// `needs.changes.outputs` is the changes job's answer for each path filter. It is 'false' in every
// case here, so a condition that gates a job on a changed path is evaluated in the direction that
// must NOT run it: a gated job that only fires when its path changed is not a job that runs for a tag.
const NEEDS = { changes: { outputs: { kitfont: 'false', physlab: 'false', sdl3: 'false' } } };
const TAG = { needs: NEEDS, github: { event_name: 'push', ref: 'refs/tags/v1.0.0', ref_type: 'tag', event: { head_commit: { message: 'release 1.0.0' } } } };
const BRANCH = { needs: NEEDS, github: { event_name: 'push', ref: 'refs/heads/topic', ref_type: 'branch', event: { head_commit: { message: 'work in progress' } } } };
const MAIN = { needs: NEEDS, github: { event_name: 'push', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: 'work in progress' } } } };

const table = jobs(readFileSync(CI, 'utf8'));

test('every job that is gated on the event name runs for a tag ref and not for a branch push', () => {
  const gated = table.filter((j) => j.cond && /github\.(event_name|ref)\b/.test(j.cond.text));
  const ids = gated.map((j) => j.id).sort();
  assert.deepEqual(ids, Object.keys(GATED).sort(),
    `the set of jobs whose condition reads github.event_name or github.ref changed: ${ids.join(', ')}. ` +
    'If a job was added deliberately, add it to GATED with its reason; if one was removed, say why in the commit.');
  for (const j of gated) {
    const tag = evaluate(j.cond.text, TAG);
    const branch = evaluate(j.cond.text, BRANCH);
    if (NOT_ON_TAG[j.id]) {
      assert.equal(branch, false, `ci.yml:${j.cond.line} ${j.id} (${NOT_ON_TAG[j.id]}) would run on a push to a branch`);
      assert.equal(tag, false, `ci.yml:${j.cond.line} ${j.id} is named as not-a-suite, so it must not run for a tag: ${j.cond.text}`);
      continue;
    }
    assert.equal(tag, true, `ci.yml:${j.cond.line} ${j.id} (${GATED[j.id]}) would NOT run on a tag push: ${j.cond.text}`);
    assert.equal(branch, false, `ci.yml:${j.cond.line} ${j.id} (${GATED[j.id]}) would run on a push to a branch, which is the cost this gate exists to avoid: ${j.cond.text}`);
  }
});

test('the device tests keep running on a push to main as well as on a tag', () => {
  const dev = table.find((j) => j.id === 'device-tests');
  assert.ok(dev && dev.cond, 'device-tests has no condition, so this test is checking nothing');
  assert.equal(evaluate(dev.cond.text, MAIN), true, `device-tests stopped running on a push to main: ${dev.cond.text}`);
});

test('a dispatch and the nightly schedule still satisfy every gated job', () => {
  const dispatch = { needs: NEEDS, github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: 'manual' } } } };
  const schedule = { needs: NEEDS, github: { event_name: 'schedule', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: '' } } } };
  for (const id of Object.keys(GATED)) {
    const j = table.find((x) => x.id === id);
    assert.ok(j && j.cond, `${id} is missing from ci.yml or has no condition`);
    if (NOT_ON_TAG[id]) continue;
    assert.equal(evaluate(j.cond.text, dispatch), true, `${id} would not run on a workflow_dispatch: ${j.cond.text}`);
    assert.equal(evaluate(j.cond.text, schedule), true, `${id} would not run on the nightly schedule: ${j.cond.text}`);
  }
  // The exception is held to its own condition: it must run on a failed nightly and nowhere else.
  const issue = table.find((x) => x.id === 'unowned-suite-issue');
  assert.ok(issue && issue.cond, 'unowned-suite-issue is missing from ci.yml or has no condition');
  const failedSchedule = { needs: NEEDS, failure: true, github: { event_name: 'schedule', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: '' } } } };
  assert.equal(evaluate(issue.cond.text, failedSchedule), true, `unowned-suite-issue would not open an issue after a red nightly: ${issue.cond.text}`);
  assert.equal(evaluate(issue.cond.text, schedule), false, `unowned-suite-issue would run on a green nightly, which is the cost this gate exists to avoid: ${issue.cond.text}`);
});

// The evaluator is the instrument this file is built on, so its refusal is tested rather than
// assumed: a condition this file cannot read must throw, not return something falsy that makes the
// assertions above look like they passed.
test('the evaluator refuses a condition it cannot read instead of guessing', () => {
  // && IS supported now, deliberately, because the workflow's path-filtered conditions use it. The
  // refusal is still proved, on the operators this evaluator does not implement: a block scalar, a
  // numeric comparison, and a bare function it has never been taught.
  assert.throws(() => evaluate(">- github.event_name == 'push'", TAG), /does not understand/);
  assert.throws(() => evaluate("github.event_name > 1", TAG), /does not understand/);
  assert.throws(() => evaluate("hashFiles('x')", TAG), /unknown identifier hashFiles/);
  assert.throws(() => evaluate("someMacro(github.ref)", TAG), /unknown identifier someMacro/);
  assert.throws(() => evaluate("github.event_name ==", TAG), /unexpected end of condition/);
  // And it does evaluate the forms the workflow uses, in both directions, so the refusals above are
  // not covering for an evaluator that cannot answer anything.
  assert.equal(evaluate("startsWith(github.ref, 'refs/tags/')", TAG), true);
  assert.equal(evaluate("startsWith(github.ref, 'refs/tags/')", BRANCH), false);
  assert.equal(evaluate("contains(github.event.head_commit.message || '', '[bench]')", TAG), false);
  assert.equal(evaluate("github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/main'", MAIN), true);
  // && BINDS TIGHTER THAN ||, which is the grouping the path-filtered conditions depend on: with the
  // opposite grouping, a job would run on a pull request whose path did not change.
  // The distinguishing case is a true left term and a false right term: `A || B && C` is true when
  // A is true and C is false, and the opposite grouping would make it false.
  assert.equal(evaluate("github.ref == 'refs/heads/main' || github.event_name == 'schedule' && github.ref == 'refs/heads/topic'", MAIN), true);
  assert.equal(evaluate("github.event_name == 'schedule' || github.event_name == 'push' && github.ref == 'refs/heads/topic'", MAIN), false);
  // failure() reads the run's own state, so it is evaluated in both directions rather than assumed.
  assert.equal(evaluate("failure() && github.event_name == 'schedule'", { ...MAIN, github: { ...MAIN.github, event_name: 'schedule' }, failure: true }), true);
  assert.equal(evaluate("failure() && github.event_name == 'schedule'", { ...MAIN, github: { ...MAIN.github, event_name: 'schedule' }, failure: false }), false);
  assert.equal(evaluate("failure() && github.event_name == 'schedule'", TAG), false);
});

// THE FUZZ SUITE MOVED OUT OF ci.yml ON 31 DEC 2026, and these assertions are what keep it moved.
// It sat beside the nine jobs branch protection requires, it is killed at its own timeout-minutes on
// every dispatch and every nightly, and GitHub records that as `cancelled` - which marks the whole
// ci.yml check suite cancelled and leaves those nine checks reading as "expected" rather than
// satisfied. The push of 3dc8f8ff was refused at 06:46 on 31 Dec with all nine of them green, because
// of a job that is not one of the nine.
//
// So the move is held here: the job is not in ci.yml, it is in its own workflow, it keeps the three
// triggers that made it a nightly and a release-tag lane, and its differential count fits inside the
// cap it is given. That last one is the assertion that would have caught the fourteen dead nights:
// 200 programs at the 1.5 minutes a seed this runner spends cannot finish inside 45 minutes.
const FUZZ = join(root, '.github/workflows/fuzz.yml');

test('the fuzz suite runs in its own workflow, and its work fits inside its own cap', () => {
  assert.equal(table.some((j) => j.id === 'fuzz'), false,
    'fuzz is back in ci.yml: a job killed at its own cap marks the whole check suite cancelled, and the nine required checks then read as "expected"');
  const text = readFileSync(FUZZ, 'utf8');
  const job = jobs(text).find((j) => j.id === 'fuzz');
  assert.ok(job, 'fuzz.yml has no fuzz job');
  const from = text.split('\n').slice(job.line - 1).join('\n');
  assert.match(text, /cron: '0 3 \* \* \*'/, 'the fuzz suite lost its nightly schedule');
  assert.match(text, /workflow_dispatch:/, 'the fuzz suite lost its dispatch trigger');
  assert.match(text, /tags: \['v\*'\]/, 'the fuzz suite lost the release-tag trigger that made it part of a release gate');
  const timeout = /timeout-minutes:\s*(\d+)/.exec(from);
  assert.ok(timeout, 'the fuzz job declares no timeout, so a hang would run to the six-hour default');
  assert.equal(Number(timeout[1]), 45, 'the fuzz cap is a hang guard and stays at 45 minutes');
  const count = /--count (\d+)/.exec(from.slice(from.indexOf('Differential fuzz')));
  assert.ok(count, 'the differential step no longer passes a --count');
  assert.ok(Number(count[1]) <= 25,
    `the differential asks for ${count[1]} programs inside a ${timeout[1]}-minute cap, and this runner spends about 1.5 minutes a seed: the lane would be killed before it could report, which is exactly how it was blind from 16 to 31 December`);
});
