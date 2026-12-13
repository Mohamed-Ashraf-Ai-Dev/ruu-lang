// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Every fixture that traps on the interpreter must trap on every backend with the same position.
//
// The position is the whole point: a trap that says what went wrong but not where is the defect
// this file exists to catch, and it is the one a reader hits hardest. The population is every .ruu
// under tests/fixtures that traps on the interpreter, discovered by running it, so a new trap
// fixture is covered the day it lands rather than when someone remembers to add it.
//
// Two exclusions are possible and both are checked for staleness rather than trusted:
//   REFUSALS      a backend that cannot compile the fixture has no run-time position to report.
//                 Each entry names the fixture, the backend and the refusal text, and the test
//                 fails if a listed entry stops refusing.
//   REASON_BY     a backend that fails for a genuinely different reason. Each entry names the
//                 fixture, the backend and the reason that backend must give; the position triple
//                 is still compared, so "a different reason" can never mean "a different place".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stripWarnings } from './strip_warnings.mjs';

// Two populations, one comparison. tests/fixtures runs on every push because it is cheap and it is
// where a new trap fixture lands; RUU_TRAP_SCOPE=all covers every .ruu under tests/ in the nightly,
// where four minutes costs nothing because nothing is waiting on it.
// RUU_TRAP_SCOPE names the population: unset is tests/fixtures (the push gate), `all` is every .ruu
// under tests/ (the nightly), and any other value is a path relative to the repository root, which
// is how one directory can be run on its own while the nightly's cost is being measured.
const SCOPE = process.env.RUU_TRAP_SCOPE ?? '';
const ROOT = SCOPE === 'all' ? join(process.cwd(), 'tests')
  : SCOPE ? join(process.cwd(), SCOPE)
  : join(process.cwd(), 'tests', 'fixtures');
const dir = mkdtempSync(join(tmpdir(), 'ruu-trap-pos-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const BACKENDS = ['js', 'llvm', 'wasm'];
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
// extern call because it has no host, and js and wasm have one and find no function in it. Both are
// true of the backend that says them, and both point at the same call.
const REASON_BY = [
  ['tests/game/gamepad_leak.ruu', 'js', "runtime error [host] missing host function 'js_live' in globalThis.ruuHost"],
  ['tests/game/gamepad_leak.ruu', 'wasm', "runtime error [host] missing host function 'js_live' in globalThis.ruuHost"],
  ['tests/game/gamepad_test.ruu', 'js', "runtime error [host] missing host function 'js_mark' in globalThis.ruuHost"],
  ['tests/game/gamepad_test.ruu', 'wasm', "runtime error [host] missing host function 'js_mark' in globalThis.ruuHost"],
];

const walk = (p, out = []) => {
  for (const e of readdirSync(p, { withFileTypes: true })) {
    const q = join(p, e.name);
    if (e.isDirectory()) walk(q, out);
    else if (e.name.endsWith('.ruu')) out.push(q);
  }
  return out;
};
const files = walk(ROOT).sort();
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 120000 });
const lastLine = (s) => normalise(s).trim().split('\n').pop() ?? '';
const located = (s) => LOCATED.exec(lastLine(s));

const trapped = [];
for (const f of files) {
  const r = ruu('run', '--no-warn', f);
  if (r.status !== 0 && located(r.stderr)) trapped.push([relative(process.cwd(), f), located(r.stderr)]);
}

test('the sweep found trap fixtures, and every one of them is located on the interpreter', () => {
  assert.ok(files.length > 0, `no .ruu files under ${ROOT}`);
  assert.ok(trapped.length > 0, 'no fixture traps on the interpreter, so this file is measuring nothing');
});

for (const [file, want] of trapped) {
  for (const backend of BACKENDS) {
    test(`${file}: ${backend} traps at ${want[2]}:${want[3]} like the interpreter`, () => {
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
