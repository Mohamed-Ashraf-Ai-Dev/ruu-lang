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
  fuzz: 'the fuzz suite',
  'device-tests': 'the emulator device tests',
  'physics-bench': 'the physics bench',
  'leak-gate-nightly': 'the nightly leak run, which a release tag carries as well as the nightly schedule',
  'kitfont-device': 'the kitfont device artifact, off the pull_request path so a sixth test lane has a slot',
  physlab: 'the physlab build and its tests, off the pull_request path so a sixth test lane has a slot',
  sdl3: 'the sdl3 archive, off the pull_request path so a sixth test lane has a slot',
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
    if (src.startsWith('&&', i)) throw new Error(`&& is not supported by this evaluator, add it deliberately: ${src}`);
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
      if (!x.v.startsWith('github.')) throw new Error(`unknown identifier ${x.v} in: ${expr}`);
      return x.v.split('.').slice(1).reduce((o, k) => (o == null ? undefined : o[k]), ctx.github);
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
  function orExpr() {
    let v = cmp();
    while (peek() && peek().t === 'or') { p++; const r = cmp(); v = Boolean(v) || Boolean(r); }
    return v;
  }
  const v = orExpr();
  if (p !== toks.length) throw new Error(`trailing tokens in: ${expr}`);
  return v;
}

const TAG = { github: { event_name: 'push', ref: 'refs/tags/v1.0.0', ref_type: 'tag', event: { head_commit: { message: 'release 1.0.0' } } } };
const BRANCH = { github: { event_name: 'push', ref: 'refs/heads/topic', ref_type: 'branch', event: { head_commit: { message: 'work in progress' } } } };
const MAIN = { github: { event_name: 'push', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: 'work in progress' } } } };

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
  const dispatch = { github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: 'manual' } } } };
  const schedule = { github: { event_name: 'schedule', ref: 'refs/heads/main', ref_type: 'branch', event: { head_commit: { message: '' } } } };
  for (const id of Object.keys(GATED)) {
    const j = table.find((x) => x.id === id);
    assert.ok(j && j.cond, `${id} is missing from ci.yml or has no condition`);
    assert.equal(evaluate(j.cond.text, dispatch), true, `${id} would not run on a workflow_dispatch: ${j.cond.text}`);
    assert.equal(evaluate(j.cond.text, schedule), true, `${id} would not run on the nightly schedule: ${j.cond.text}`);
  }
});

// The evaluator is the instrument this file is built on, so its refusal is tested rather than
// assumed: a condition this file cannot read must throw, not return something falsy that makes the
// assertions above look like they passed.
test('the evaluator refuses a condition it cannot read instead of guessing', () => {
  assert.throws(() => evaluate("github.event_name == 'push' && github.ref == 'refs/heads/main'", TAG), /&& is not supported/);
  assert.throws(() => evaluate("someMacro(github.ref)", TAG), /unknown identifier someMacro/);
  assert.throws(() => evaluate("github.event_name ==", TAG), /unexpected end of condition/);
  // And it does evaluate the forms the workflow uses, in both directions, so the refusals above are
  // not covering for an evaluator that cannot answer anything.
  assert.equal(evaluate("startsWith(github.ref, 'refs/tags/')", TAG), true);
  assert.equal(evaluate("startsWith(github.ref, 'refs/tags/')", BRANCH), false);
  assert.equal(evaluate("contains(github.event.head_commit.message || '', '[bench]')", TAG), false);
  assert.equal(evaluate("github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/main'", MAIN), true);
});
