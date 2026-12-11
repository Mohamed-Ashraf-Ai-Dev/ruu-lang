// A leak measurement and a compiler that works are different claims, and only the second one is
// load-bearing for landing: the tuple/struct drop work was green on every counter it owned and
// still crashed the llvm backend on the first real example, because no fixture in that set built a
// program end to end.
//
// The crash: freshStringValue was asked whether a `let` initializer was a block built here, with no
// body in hand (null), and a Path initializer reached the branch that walks the body to prove it.
// `let s = other_name;` in any program was an internal error. examples/kit-demo-ar/arabicpos.ruu
// has exactly that shape, so it is the fixture: built through the llvm backend, asserted to build.
//
// The second half is the more general assertion and the one that should have caught it: an internal
// error is never an acceptable answer. A program the backend cannot compile must come back with a
// typed diagnostic (E-BACKEND and friends); "this is a bug in ruu" in the output is a failure of the
// compiler no matter what the exit code says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const ROOT = new URL('..', import.meta.url).pathname;
const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-examples-'));
  dirs.push(d);
  return d;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: ROOT });

const llvm = getBackend('llvm');
const haveLlvm = llvm.available().ok;
function build(rel) {
  const out = join(tempDir(), 'out');
  const r = ruu('build', rel, '--backend=llvm', `--out=${out}`);
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.ok(!/internal error/i.test(text), `${rel}: the compiler crashed instead of answering: ${text.slice(0, 400)}`);
  assert.ok(!/this is a bug in ruu/i.test(text), `${rel}: internal error reported: ${text.slice(0, 400)}`);
  return { r, text, out };
}

// The list is the set of programs that actually broke, plus the two that read most directly on the
// defect. The four android mains are the CI jobs that caught it (android-arabic, android-arabic-cache,
// android-atlas, android-lifecycle); each of the four died on `Cannot read properties of null (reading
// 'body')` before the fix and builds an APK after it. arabicpos is the smallest program with the
// shape, and bench-game is the one whose typed diagnostic the crash had replaced, so it is asserted
// below as a refusal.
//
// The crash was reachable from ANY program with a string-typed `let` initialized from a bare name, so
// the guard is real programs end to end, not a unit test on freshStringValue: the unit that broke had
// no call site to name, and only a build reaches it.
const HOST_BUILDS = ['examples/kit-demo-ar/arabicpos.ruu'];

// The four go through `build android`, the command CI runs and the one that broke. That is the only
// path that appends compiler/backend/android_bridge.c, so it is the only one that satisfies a program
// calling androidapi::bridge_ready; a host build of the same file fails to link that symbol for a
// reason that has nothing to do with this defect, and a fixture that fails for the wrong reason is
// worse than no fixture.
const ANDROID_BUILDS = [
  'examples/android-arabic/main.ruu',
  'examples/android-arabic-cache/main.ruu',
  'examples/android-atlas/main.ruu',
  'examples/android-lifecycle/main.ruu',
];

for (const rel of HOST_BUILDS) {
  test(`a real example builds through the llvm backend: ${rel}`, { timeout: 600000 }, () => {
    assert.ok(haveLlvm, 'the llvm backend is unavailable, so this fixture cannot run and must not be skipped silently');
    const { r, out } = build(rel);
    assert.equal(r.status, 0, `${rel} did not build: ${(r.stdout ?? '') + (r.stderr ?? '')}`.slice(0, 600));
    assert.ok(existsSync(join(out, 'program')), `${rel}: the build reported success but wrote no program`);
  });
}

for (const rel of ANDROID_BUILDS) {
  test(`a real android app builds end to end: ${rel}`, { timeout: 600000 }, () => {
    assert.ok(haveLlvm, 'the llvm backend is unavailable, so this fixture cannot run and must not be skipped silently');
    const out = join(tempDir(), 'apk');
    const r = ruu('build', 'android', rel, `--out=${out}`);
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    assert.ok(!/internal error/i.test(text), `${rel}: the compiler crashed instead of answering: ${text.slice(0, 400)}`);
    assert.ok(!/this is a bug in ruu/i.test(text), `${rel}: internal error reported: ${text.slice(0, 400)}`);
    assert.equal(r.status, 0, `${rel} did not build: ${text}`.slice(0, 600));
    assert.ok(existsSync(out) && readdirSync(out).some((f) => f.endsWith('.apk')), `${rel}: the build reported success but wrote no apk`);
  });
}

test('a program the backend cannot compile is refused with a diagnostic, not an internal error', { timeout: 600000 }, () => {
  assert.ok(haveLlvm, 'the llvm backend is unavailable, so this fixture cannot run and must not be skipped silently');
  // bench-game draws through gfx:: and needs libshimenv.a, so the correct answer is E-BACKEND.
  const { r, text } = build('examples/bench-game/main.ruu');
  assert.notEqual(r.status, 0, 'bench-game built without the gfx shim, which it needs');
  assert.match(text, /error\[E-BACKEND\]/, `want a typed diagnostic, got: ${text.slice(0, 400)}`);
});
