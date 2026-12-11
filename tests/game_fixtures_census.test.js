// Every fixture under tests/game is either run by this job or named by another required job, and this
// file proves both halves.
//
// The problem it exists for: twenty-five of the fifty-two fixtures under tests/game were named by no test
// file at all - eighteen of them the physics fixtures - so "FAILS 0" was a sentence nothing ever asked
// them to say. A green fixture that no job runs is worse than a missing one, because it reads as
// coverage. Every one of those had been reported green by hand.
//
// The check that catches that is static and costs nothing: read the directory, read the test tree, and
// say out loud which fixtures nothing names. The dynamic half then runs the fixtures this census owns.
// It does not try to run other lanes' fixtures: the scene, wasm, webaudio, tween, collide and particle
// fixtures each have a job that runs them its own way, with a host or a backend this runner does not
// give, and calling them red for not being the kind of fixture this file knows about is how a census
// turns into noise.
//
// What a fixture needs in order to run is declared in tests/game/fixture_kinds.json, and only for a
// MECHANICAL reason - a capability, a host function, a backend - never because it is slow or red. A
// reason that is mechanical can be checked; a reason that is an adjective cannot.
//
// Why js and not the interpreter: the same fixture is 4.0 s on js and 85.8 s on the interpreter
// (physics_cast_box.ruu, one machine, one session), and twelve of them do not finish in 90 s interpreted
// at all while every one of them is seconds on js. The interpreter is not the cheaper way to check a
// fixture, it is seventeen times the wall clock. Do not move this job onto it to match the others.
//
// The pool is four wide, and that is measured rather than round: the same census cut at 100 s finished 8
// rows at 16 wide and 17 rows at 4 wide on the same box. The cost is the `ruu build` inside each
// fixture, not the run, and sixteen of those at once compete for the box until each one is slower than
// it would have been alone - past some width every extra worker makes things worse.
//
// Results are appended to a file as each fixture finishes, so a run that is cut short still leaves
// evidence of everything it got through. A job whose only output arrives at the end tells you nothing
// when it is killed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync, readFileSync, mkdtempSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './_fourway.js';

const DIR = join(ROOT, 'tests', 'game');
const KINDS_FILE = join(DIR, 'fixture_kinds.json');
const kinds = existsSync(KINDS_FILE) ? JSON.parse(readFileSync(KINDS_FILE, 'utf8')) : {};
const declared = Object.keys(kinds).filter((k) => !k.startsWith('_'));
const fixtures = readdirSync(DIR).filter((f) => f.endsWith('.ruu')).sort();
const RESULTS = process.env.CENSUS_RESULTS || join(tmpdir(), 'game-census-results.jsonl');

// This census owns the physics claim fixtures: they are the ones whose verdict is a FAILS line and
// whose only job is this file. Everything else under tests/game is either a bench (named in the
// manifest with its cost) or a fixture another lane runs.
const isBench = (f) => kinds[f] && kinds[f].kind === 'bench';
// The census owns the physics fixtures that no other job names. A fixture another lane already runs is
// that lane's to run: running it here too would double the cost and, worse, would let this file claim
// coverage it does not add.
const owned = fixtures.filter((f) => f.startsWith('physics_') && !isBench(f) && !claimer(f));
const ownedSet = new Set(owned);

// Which file claims a fixture, so the claim can be read rather than inferred from a match.
function claimer(name) {
  const jobs = readdirSync(join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js') && f !== 'game_fixtures_census.test.js');
  const hay = [];
  for (const j of jobs) hay.push(readFileSync(join(ROOT, 'tests', j), 'utf8'));
  for (const d of ['tools', 'examples']) {
    const walk = (p) => {
      for (const e of readdirSync(p, { withFileTypes: true })) {
        const q = join(p, e.name);
        if (e.isDirectory()) walk(q);
        else if (/\.(mjs|js|ruu|json|md)$/.test(e.name)) hay.push(readFileSync(q, 'utf8'));
      }
    };
    if (existsSync(join(ROOT, d))) walk(join(ROOT, d));
  }
  const hit = hay.findIndex((t) => t.includes(name));
  return hit === -1 ? null : (hit < jobs.length ? `tests/${jobs[hit]}` : 'tools/ or examples/');
}

test('the census sees fixtures, and every declaration names a real fixture with a usable reason', () => {
  assert.ok(fixtures.length > 0, `no fixtures found under ${DIR}`);
  const stale = declared.filter((n) => !fixtures.includes(n));
  assert.deepEqual(stale, [], `declarations naming fixtures that no longer exist: ${stale.join(', ')}`);
  const badKind = declared.filter((n) => !['bench', 'host', 'handover'].includes(kinds[n].kind));
  assert.deepEqual(badKind, [], `declarations with an unknown kind: ${badKind.join(', ')}`);
  const thinBench = declared.filter((n) => kinds[n].kind === 'bench' &&
    (typeof kinds[n].measures !== 'string' || kinds[n].measures.trim().length < 20 || typeof kinds[n].cost_s !== 'number'));
  assert.deepEqual(thinBench, [], `benches with no measured cost or no statement of what they measure: ${thinBench.join(', ')}`);
  const thinHandover = declared.filter((n) => kinds[n].kind === 'handover' &&
    ['lane', 'shape', 'why'].some((k) => typeof kinds[n][k] !== 'string' || kinds[n][k].trim().length < 20));
  assert.deepEqual(thinHandover, [], `handovers without a lane, a shape and a reason: ${thinHandover.join(', ')}`);
  const badNeeds = declared.filter((n) => kinds[n].needs !== undefined && !['--cap=args', 'js_host'].includes(kinds[n].needs));
  assert.deepEqual(badNeeds, [], `declarations naming a need this runner cannot give: ${badNeeds.join(', ')}`);
});

// A fixture that prints no verdict must be DECLARED, whether or not a test names it. A name is a claim,
// not an assertion: physics_bench.ruu was named by the bench test in tests/game_physics.test.js, so the
// orphan check below passed it, and nothing in the tree said that it measures instead of asserting. The
// scan reads the fixture's own source for a verdict literal, so a fixture whose cases are deleted
// tomorrow cannot inherit a declaration it does not have.
const VERDICT_LITERAL = /"(PASS|FAIL|FAILS) |UNRESOLVED/;
const printsNoVerdict = (f) => !VERDICT_LITERAL.test(readFileSync(join(DIR, f), 'utf8'));

test('every fixture that prints no verdict is declared, whether or not a test names it', () => {
  const silent = fixtures.filter((f) => printsNoVerdict(f) && !kinds[f]);
  assert.deepEqual(silent, [],
    `${silent.length} of ${fixtures.length} fixtures under tests/game print no PASS, FAIL or FAILS line ` +
    `and are not declared in fixture_kinds.json:\n  ${silent.join('\n  ')}\n` +
    'Declare each one: kind bench with what it measures and what it costs, kind host with what it needs, ' +
    'or kind handover with the lane whose test asserts its output. A fixture that nothing asserts and ' +
    'nothing declares is a green that measured nothing, and being named by a test does not change that ' +
    'if the test only runs it.');
});

test('every fixture under tests/game is claimed by a job that runs it', () => {
  const orphans = [];
  for (const f of fixtures) {
    if (ownedSet.has(f) || isBench(f)) continue;
    if (kinds[f] && kinds[f].kind === 'handover') continue;
    if (!claimer(f)) orphans.push(f);
  }
  const handovers = declared.filter((n) => kinds[n].kind === 'handover');
  if (handovers.length) {
    console.log(`${handovers.length} fixtures are handed to another lane: ${handovers.map((n) => `${n} -> ${kinds[n].lane}`).join(', ')}`);
  }
  assert.deepEqual(orphans, [],
    `${orphans.length} of ${fixtures.length} fixtures under tests/game are named by no test file, no tool ` +
    `and no example, so nothing asserts them:\n  ${orphans.join('\n  ')}\n` +
    'Either this census runs it, another required job names it, or it is a bench in fixture_kinds.json ' +
    'with what it measures and what it costs.');
});

function record(r) {
  appendFileSync(RESULTS, JSON.stringify({
    name: r.name, stage: r.stage, code: r.code,
    green: r.code === 0 && /^FAILS 0$/m.test(r.out || '') && !/^FAIL /m.test(r.out || '') && !/^UNRESOLVED /m.test(r.out || ''),
  }) + '\n');
}

function run(name, extra) {
  const out = mkdtempSync(join(tmpdir(), 'gc-'));
  const buildArgs = [join(ROOT, 'bin', 'ruu.js'), 'build', join(DIR, name), '--backend=js', `--out=${out}`,
    `--module-root=${join(ROOT, 'compiler', 'stdruu')}`];
  if (extra && extra.includes('--cap=args')) buildArgs.push('--cap=args');
  return new Promise((resolve) => {
    const b = spawn(process.execPath, buildArgs, { cwd: ROOT, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    let berr = '';
    b.stderr.on('data', (d) => { berr += d; });
    b.on('close', (code) => {
      if (code !== 0) { const r = { name, stage: 'build', code, out: berr }; record(r); resolve(r); return; }
      const p = spawn(process.execPath, [join(out, 'program.mjs')], { cwd: ROOT, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
      let so = '';
      let se = '';
      p.stdout.on('data', (d) => { so += d; });
      p.stderr.on('data', (d) => { se += d; });
      p.on('close', (rc) => { const res = { name, stage: 'run', code: rc, out: so, err: se }; record(res); resolve(res); });
    });
  });
}

test('every fixture this census owns runs on js and reports FAILS 0', { timeout: 900000 }, async () => {
  const todo = owned;
  const results = [];
  let next = 0;
  const width = Math.min(Number(process.env.CENSUS_WIDTH || 4), todo.length);
  const workers = Array.from({ length: width }, async () => {
    while (next < todo.length) {
      const name = todo[next++];
      results.push(await run(name, kinds[name] && kinds[name].needs));
    }
  });
  await Promise.all(workers);
  const bad = [];
  for (const r of results) {
    if (r.code !== 0) { bad.push(`${r.name} (${r.stage}): exited ${r.code}\n${r.out || ''}\n${r.err || ''}`); continue; }
    if (!/^FAILS 0$/m.test(r.out)) { bad.push(`${r.name}: no FAILS 0 line\n${r.out}`); continue; }
    // The gate's second rule, applied here too: FAILS 0 with no verdict above it is a fixture that
    // asserted nothing, and it reads as green from every direction until the count of verdicts is part
    // of the decision. A fixture whose cases were deleted prints exactly this.
    if (!/^PASS /m.test(r.out)) { bad.push(`${r.name}: FAILS 0 and not one PASS line, so it asserted nothing\n${r.out}`); continue; }
    if (/^FAIL /m.test(r.out)) { bad.push(`${r.name}: failing cases\n${r.out}`); }
    if (/^UNRESOLVED /m.test(r.out)) { bad.push(`${r.name}: UNRESOLVED case\n${r.out}`); }
  }
  assert.deepEqual(bad, [], `${bad.length} of ${results.length} owned fixtures are not green:\n\n${bad.join('\n\n')}`);
});
