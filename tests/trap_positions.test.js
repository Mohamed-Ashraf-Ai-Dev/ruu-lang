// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Every fixture that traps on the interpreter must trap on every backend with the same position.
//
// The position is the whole point: a trap that says what went wrong but not where is the defect
// this file exists to catch, and it is the one a reader hits hardest.
//
// TWO LEGS, ONE COMPARISON, AND THE SPLIT IN NUMBERS - because "61 tests" reads like the whole tree.
// Of the 62 trap-or-no-trap rows, 20 are under tests/fixtures: that is the push leg's population,
// each fixture run on three backends, so 60 backend tests plus the one comparison of list against
// tree. The other 42 rows (36 trapped, 6 no-trap, none under tests/fixtures) are nightly-only, and
// the 3 bench and 4 unknown rows are recorded and never run as tests. The push leg therefore does
// not cover tests/game 9, tests/contract 6, tests/lifecycle 5, tests/kit 3, tests/bridge_host 2,
// tests/kitdraw 2, or the eight directories with a single trap each.
// - The push leg reads tests/trap_fixtures.json and checks the rows under tests/fixtures, which is
//   the fast gate: no discovery pass, 20 fixtures, 61 tests in about a minute.
// - The nightly leg (RUU_TRAP_SCOPE=all, or a path) rediscovers the population by running every
//   fixture in scope and compares what it finds against the same list in BOTH directions: a fixture
//   that traps and is not listed fails, and a listed fixture that no longer traps fails. A list
//   without that two-way check is a memory; with it, it is a rule.
//
// The list carries the rows the discovery pass could not settle - benches and the fixtures that
// neither finished nor trapped inside its cap - because a row that does not exist reads as "no
// trap", which is a claim nobody has earned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stripWarnings } from './strip_warnings.mjs';
import { skipWithoutZig } from './helpers/toolchain.js';

const SCOPE = process.env.RUU_TRAP_SCOPE ?? '';
const DISCOVER = SCOPE !== '';
// A scope is the whole tree, one directory, or one file. The file form is how a single fixture gets
// its own run and its own cap - physics_sleep_10x10 prints nothing and burns a core, so 100 s settles
// nothing about it and the run that answers it has to be allowed 300.
const ONE_FILE = SCOPE.endsWith('.ruu');
const ROOT = SCOPE === 'all' ? join(process.cwd(), 'tests')
  : SCOPE ? join(process.cwd(), SCOPE)
  : join(process.cwd(), 'tests', 'fixtures');
const CAP = Number(process.env.RUU_TRAP_CAP ?? 120) * 1000;
const dir = mkdtempSync(join(tmpdir(), 'ruu-trap-pos-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const BACKENDS = ['js', 'llvm', 'wasm'];
// A missing compiler is not a failure of the thing under test and it is not a pass: it is a third
// outcome, and a runner that cannot say it will always say one of the other two. Without zig the
// llvm and wasm legs cannot build, so they skip BY NAME with the reason and the runner's skip count
// says how many did not run. ci.yml has its own step asserting the toolchain is there, so the
// absence is caught once, loudly, in the place that is supposed to guarantee it, instead of here as
// forty reds that describe a broken machine as broken code.
// The rule and the reason text live in tests/helpers/toolchain.js, so every suite that asks this
// question asks it once: a laptop names the absence and skips, and CI reds through
// tools/skip-gate.mjs, which fails a lane for any skip it did not allow.
const NO_ZIG = skipWithoutZig();
const LOCATED = /^(.*?):(\d+):(\d+): (runtime error .*)$/;
// A built binary cannot be handed a capability at run time the way `ruu run --cap=` can, so its
// capability trap says it was built without the capability and how to rebuild. That one sentence
// is the only wording difference allowed, and only in this direction.
const BUILT_HINT = 'this binary was built without the capability: rebuild with --cap=';
const INTERP_HINT = 'run with --cap=';
const normalise = (t) => stripWarnings(t).split(BUILT_HINT).join(INTERP_HINT);

// A backend that cannot compile the fixture has no run-time position to report. Every entry carries
// the refusal text it was recorded with; an unlisted refusal fails, and a listed one that starts
// building fails too.
const REFUSALS = [
  ['tests/alarm/alarmdemo.ruu', 'js', 'js cannot compile Fn at 60:1: extern "C" function \'android::'],
  ['tests/alarm/alarmdemo.ruu', 'llvm', 'llvm cannot compile this node: building with --mode=release '],
  ['tests/alarm/alarmdemo.ruu', 'wasm', 'wasm cannot compile Fn at 60:1: extern "C" function \'android'],
  ['tests/android_platform/platform.ruu', 'js', 'js cannot compile Fn at 60:1: extern "C" function \'android::'],
  ['tests/android_platform/platform.ruu', 'llvm', 'llvm cannot compile this node: building with --mode=release '],
  ['tests/android_platform/platform.ruu', 'wasm', 'wasm cannot compile Fn at 60:1: extern "C" function \'android'],
  ['tests/android_sound/sound_check.ruu', 'js', 'js cannot compile Fn at 60:1: extern "C" function \'android::'],
  ['tests/android_sound/sound_check.ruu', 'llvm', 'llvm cannot compile this node: building with --mode=release '],
  ['tests/android_sound/sound_check.ruu', 'wasm', 'wasm cannot compile Fn at 60:1: extern "C" function \'android'],
  ['tests/bridge_host/direct.ruu', 'js', 'js cannot compile Fn at 60:1: extern "C" function \'android::'],
  ['tests/bridge_host/direct.ruu', 'llvm', 'llvm cannot compile this node: building with --mode=release '],
  ['tests/bridge_host/direct.ruu', 'wasm', 'wasm cannot compile Fn at 60:1: extern "C" function \'android'],
  ['tests/bridge_host/events.ruu', 'js', 'js cannot compile Fn at 60:1: extern "C" function \'android::'],
  ['tests/bridge_host/events.ruu', 'llvm', 'llvm cannot compile this node: building with --mode=release '],
  ['tests/bridge_host/events.ruu', 'wasm', 'wasm cannot compile Fn at 60:1: extern "C" function \'android'],
  ['tests/game/gamepad_leak.ruu', 'llvm', 'llvm cannot compile Fn at 23:1: extern JS functions need a h'],
  ['tests/game/gamepad_test.ruu', 'llvm', 'llvm cannot compile Fn at 23:1: extern JS functions need a h'],
];
// A backend that fails for a genuinely different reason, named per fixture and backend. The position
// is still compared, so this can never come to mean "a different place": the interpreter refuses an
// extern call because it has no host, and js and wasm have one and find no function in it.
const REASON_BY = [
  ['tests/game/gamepad_leak.ruu', 'js', "runtime error [host] missing host function 'js_live' in globalThis.ruuHost"],
  ['tests/game/gamepad_leak.ruu', 'wasm', "runtime error [host] missing host function 'js_live' in globalThis.ruuHost"],
  ['tests/game/gamepad_test.ruu', 'js', "runtime error [host] missing host function 'js_mark' in globalThis.ruuHost"],
  ['tests/game/gamepad_test.ruu', 'wasm', "runtime error [host] missing host function 'js_mark' in globalThis.ruuHost"],
];

const LIST = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'trap_fixtures.json'), 'utf8'));
const inScope = (p) => SCOPE === 'all' ? p.startsWith('tests/')
  : ONE_FILE ? p === SCOPE
  : SCOPE ? p.startsWith(SCOPE.replace(/\/+$/, '') + '/')
  : p.startsWith('tests/fixtures/');
const listed = LIST.rows.filter((r) => r.status === 'trapped' && inScope(r.file)).map((r) => r.file).sort();

const walk = (p, out = []) => {
  for (const e of readdirSync(p, { withFileTypes: true })) {
    const q = join(p, e.name);
    if (e.isDirectory()) walk(q, out);
    else if (e.name.endsWith('.ruu')) out.push(q);
  }
  return out;
};
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: CAP });
const lastLine = (s) => normalise(s).trim().split('\n').pop() ?? '';
const located = (s) => LOCATED.exec(lastLine(s));
const rel = (f) => relative(process.cwd(), f);

// The population. The push leg trusts the list and re-checks that each listed fixture still traps;
// the nightly leg discovers the population by running everything in scope and compares both ways.
// RUU_TRAP_CAP raises the per-run window in seconds (default 120).
const traps = (file) => {
  const r = ruu('run', '--no-warn', file);
  return r.status !== 0 ? located(r.stderr) : null;
};

test(`${DISCOVER ? 'nightly' : 'push'} leg: the recorded list and the tree agree`, () => {
  if (!DISCOVER) {
    const broken = listed.filter((f) => !traps(f));
    assert.deepEqual(broken, [], `listed as trapping and does not trap any more: ${broken.join(', ')}`);
    return;
  }
  const found = (ONE_FILE ? [ROOT] : walk(ROOT).sort()).filter((f) => traps(f)).map(rel);
  const unlisted = found.filter((f) => !listed.includes(f));
  const stale = listed.filter((f) => !found.includes(f));
  assert.deepEqual(unlisted, [], `these trap and are not in tests/trap_fixtures.json: ${unlisted.join(', ')}`);
  assert.deepEqual(stale, [], `these are listed as trapping and no longer trap: ${stale.join(', ')}`);
});

for (const file of listed) {
  const want = traps(file);
  if (!want) continue;
  for (const backend of BACKENDS) {
    test(`${file}: ${backend} traps at ${want[2]}:${want[3]} like the interpreter`, { skip: backend === 'js' ? false : NO_ZIG }, () => {
      const refusal = REFUSALS.find((r) => r[0] === file && r[1] === backend);
      const out = join(dir, `${file.replace(/\W+/g, '_')}-${backend}`);
      const b = ruu('build', '--no-warn', file, `--backend=${backend}`, `--out=${out}`);
      if (b.status !== 0) {
        assert.ok(refusal, `${backend} refused a fixture that is not in REFUSALS: ${lastLine(b.stderr)}`);
        assert.ok(b.stderr.includes(refusal[2]), `the refusal changed, so the recorded reason is stale: ${lastLine(b.stderr)}`);
        return;
      }
      assert.ok(!refusal, `${backend} now builds this fixture, so its REFUSALS entry is stale`);
      const run = backend === 'wasm' || backend === 'js'
        ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 120000 })
        : spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000 });
      const got = located(run.stderr);
      assert.ok(got, `${backend} did not report a located trap: ${lastLine(run.stderr) || '(no stderr)'}`);
      assert.equal(got[1], want[1], `${backend} reports a different file`);
      assert.equal(got[2], want[2], `${backend} reports a different line`);
      assert.equal(got[3], want[3], `${backend} reports a different column`);
      const allowed = REASON_BY.find((r) => r[0] === file && r[1] === backend);
      if (allowed) assert.equal(got[4], allowed[2], `${backend} no longer gives its recorded reason`);
      else assert.equal(got[4], want[4], `${backend} gives a different reason at the same position`);
    });
  }
}
