// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// E0236: a condition the source already fixes. The warning is worth having only if it stays quiet on
// the shapes that work, so most of this file is the silence side. Three shapes warn - a bool literal,
// a bare name whose innermost binding is an immutable let with a bool-literal initialiser, and a
// comparison of two literals of the same type - and nothing wider does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-e0236-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const check = (name, src) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'check', f], { encoding: 'utf8' });
  return { warns: /E0236/.test(r.stderr), out: r.stderr, status: r.status };
};

// ---- the shapes that warn -------------------------------------------------------------------
test('a literal false condition warns, and says what to do', () => {
  const r = check('lit', 'fn main() { if false { print("never"); } }\n');
  assert.equal(r.warns, true, r.out);
  assert.match(r.out, /this if condition is always false, so the body never runs/);
});

test('an immutable binding initialised with false warns where it is used as the condition', () => {
  const r = check('bind', 'fn main() { let ready = false; if ready { print("never"); } }\n');
  assert.equal(r.warns, true, r.out);
  assert.match(r.out, /always false, so the body never runs/);
});

test('a comparison of two literals warns when the body is dead', () => {
  assert.equal(check('eq', 'fn main() { if 1 == 2 { print("x"); } }\n').warns, true);
});

test('a while with a literal false condition warns too', () => {
  assert.equal(check('wh', 'fn main() { while false { print("z"); } }\n').warns, true);
});

// Only the dead body warns. A constant-true condition is how a loop with its exit inside it is
// written, and this repository has 52 of them - 28 in the standard library - so the true form would
// fire on every program that imports channel.ruu.
test('a constant-true condition stays silent: while true with a break is an idiom, not a mistake', () => {
  const r = check('wt', 'fn main() { var n = 0; while true { n = n + 1; if n > 2 { break; } } print(to_string(n)); }\n');
  assert.equal(r.warns, false, r.out);
});

test('a module-level const switch stays silent, because a build flag is deliberate', () => {
  const r = check('flag', 'const DIAG: bool = false;\nfn main() { if DIAG { print("diag"); } print("ok"); }\n');
  assert.equal(r.warns, false, r.out);
});

// ---- the shapes that must stay silent -------------------------------------------------------
test('a mutable binding that is reassigned does not warn', () => {
  assert.equal(check('mut', 'fn main() { var ready = false; ready = true; if ready { print("runs"); } }\n').warns, false);
});

test('a parameter does not warn', () => {
  assert.equal(check('param', 'fn go(ready: bool) { if ready { print("runs"); } }\nfn main() { go(true); }\n').warns, false);
});

test('a binding initialised from a call does not warn, even when the call returns false', () => {
  const r = check('call', 'fn pick() -> bool { return false; }\nfn main() { let ready = pick(); if ready { print("never"); } }\n');
  assert.equal(r.warns, false, 'a call is not a literal: the warning must not pretend to know its value');
});

test('a comparison against a name does not warn', () => {
  assert.equal(check('name', 'fn main() { let n = 0; if n == 0 { print("zero"); } }\n').warns, false);
});

test('the two false bindings in docs/GAME_PHYSICS.md are arguments, not conditions, and stay silent', () => {
  // Real documentation code, by name: docs/GAME_PHYSICS.md declares `let drop_held = false;` and
  // `let jump_pressed = false;` inside a frame loop and passes them to physics::step_character. If
  // this warning ever fires there, the walk is wrong rather than the page.
  const doc = readFileSync(new URL('../docs/GAME_PHYSICS.md', import.meta.url), 'utf8');
  assert.match(doc, /let drop_held = false;/, 'the page still carries the pair this test is about');
  assert.match(doc, /let jump_pressed = false;/);
  const r = check('gp', 'fn step(drop_held: bool, jump_pressed: bool) { if drop_held { print("drop"); } }\n' +
    'fn main() { let drop_held = false; let jump_pressed = false; step(drop_held, jump_pressed); }\n');
  assert.equal(r.warns, false, r.out);
});

// ---- where the warning is emitted ------------------------------------------------------------
// E0236 IS A PROPERTY OF THE SOURCE, so it is printed where the source is read - `ruu check` prints
// every one, a build prints them above its artifact - and NEVER by a run, on either backend. Before
// this test the interpreter printed it and a compiled artifact could not, because the artifact has no
// checker in it: the same program produced two different stderr streams depending on which backend
// ran it. The three assertions below are the whole rule, and the run-side one is the only witness
// there has ever been - nothing asserted that the warning appeared at run, so nothing would have
// noticed it coming back.
//
// E0235 IS THE EXCEPTION AND IT IS A REAL ONE: a dropped Result describes this execution's failure and
// still prints at run. That direction is asserted by tests/ease_dropped_result.test.js, which is what
// stops a change like this one from silencing the one warning that belongs to the run.
import { spawnSync as spawnSync2 } from 'node:child_process';

test('a run prints the program output and no E0236, while check still reports it', () => {
  const f = join(dir, 'run_silent.ruu');
  writeFileSync(f, 'fn main() -> Result<()> { if 1 == 2 { print("never"); } print("x"); return core::ok(()); }\n');
  const run = spawnSync2(process.execPath, ['bin/ruu.js', 'run', f], { encoding: 'utf8' });
  assert.equal(run.stdout.trim(), 'x', `the program must still run: ${run.stdout}${run.stderr}`);
  assert.doesNotMatch(run.stderr, /E0236/, `a run must not print a source warning; it printed: ${run.stderr}`);
  const chk = spawnSync2(process.execPath, ['bin/ruu.js', 'check', f], { encoding: 'utf8' });
  assert.match(chk.stderr, /E0236/, 'check must still report it - that is where a source warning is read');
});

test('a compiled artifact prints the program output and no E0236', () => {
  const f = join(dir, 'built_silent.ruu');
  writeFileSync(f, 'fn main() -> Result<()> { if 1 == 2 { print("never"); } print("x"); return core::ok(()); }\n');
  const out = join(dir, 'built_out');
  const b = spawnSync2(process.execPath, ['bin/ruu.js', 'build', f, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `the build must succeed: ${b.stdout}${b.stderr}`);
  const r = spawnSync2(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'x', `the artifact must run: ${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stderr, /E0236/, `a compiled artifact must not print a source warning; it printed: ${r.stderr}`);
});
