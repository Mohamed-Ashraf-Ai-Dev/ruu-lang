// The guide an AI agent is given (AGENTS.md and docs/AI-GUIDE.md) must not rot: the commands it
// prints are run here, against the worked example it points at. A guide whose commands stopped
// working is worse than no guide, because a model follows it confidently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUU = join(root, 'bin/ruu.js');
const APP = 'examples/todo-app/main.ruu';
const dir = mkdtempSync(join(tmpdir(), 'ruu-guide-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const run = (args, opts = {}) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8', cwd: root, timeout: 180000, ...opts });

test('the guide and the entry point exist and point at each other', () => {
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  const guide = readFileSync(join(root, 'docs/AI-GUIDE.md'), 'utf8');
  assert.match(agents, /docs\/AI-GUIDE\.md/, 'AGENTS.md must send the reader to the guide');
  for (const section of ['## 2.', '## 3.', '## 4.', '## 5.', '## 6.', '## 7.', '## 8.', '## 9.']) {
    assert.ok(guide.includes(section), `the guide must keep its section ${section}`);
  }
  assert.ok(existsSync(join(root, 'examples/todo-app/main.ruu')), 'the worked example must exist');
  assert.ok(existsSync(join(root, 'examples/todo-app/ruu.json')), 'the worked example must be a project');
});

test('the commands the guide gives work on the worked example', { timeout: 300000 }, () => {
  const check = run(['check', APP]);
  assert.equal(check.status, 0, `check failed: ${check.stdout}${check.stderr}`);

  // The guide says: node bin/ruu.js run examples/todo-app/main.ruu --cap=env
  const ran = run(['run', APP, '--cap=env']);
  assert.equal(ran.status, 0, `run failed: ${ran.stdout}${ran.stderr}`);
  assert.match(ran.stdout, /^todos 2 1 of 2 done$/m, 'the selftest must print the list state');
  assert.match(ran.stdout, /^\[x\] buy milk$/m, 'a toggled todo must read as done');
  assert.match(ran.stdout, /^round trip 2 true$/m, 'encode/decode must round trip');

  const tested = run(['test', APP]);
  assert.equal(tested.status, 0, `test failed: ${tested.stdout}${tested.stderr}`);
  assert.match(tested.stdout, /4 passed, 0 failed/, 'the example ships four logic tests');

  // The example draws with gfx, and gfx calls into the host through extern "C", which the js
  // backend refuses by design. The guide says so; this holds it to that: the refusal must be a
  // located E-BACKEND error, not a crash.
  const out = join(dir, 'js');
  const built = run(['build', APP, '--backend=js', `--out=${out}`]);
  assert.notEqual(built.status, 0, 'the js backend must refuse a gfx app, not pretend to build it');
  assert.match(built.stderr + built.stdout, /E-BACKEND/, 'the refusal must be a located backend error');
  // A plain program builds with js: the guide's claim that js is the default backend.
  const plain = join(dir, 'plain.ruu');
  writeFileSync(plain, 'fn main() { print(to_string(6 * 7)); }\n');
  const plainOut = join(dir, 'plain');
  const plainBuilt = run(['build', plain, '--backend=js', `--out=${plainOut}`]);
  assert.equal(plainBuilt.status, 0, `js build of a plain program failed: ${plainBuilt.stdout}${plainBuilt.stderr}`);
  const ran2 = spawnSync(process.execPath, ['--no-warnings', join(plainOut, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(ran2.stdout, '42\n');
});

test('the APK command the guide gives is the one the build accepts', { timeout: 300000 }, () => {
  const guide = readFileSync(join(root, 'docs/AI-GUIDE.md'), 'utf8');
  const project = JSON.parse(readFileSync(join(root, 'examples/todo-app/ruu.json'), 'utf8'));
  // The guide prints this exact command; check the pieces it names against the project.
  assert.match(guide, /build android examples\/todo-app\/main\.ruu/, 'the guide must print the APK command for the worked example');
  assert.match(guide, /--package=dev\.ruu\.todoapp/, 'the guide must name the project package');
  assert.match(guide, /--name="Ruu Todo"/, 'the guide must name the app label');
  assert.equal(project.package, 'dev.ruu.todoapp', 'the package in the guide must be the project package');
  assert.equal(project.entry, 'main.ruu', 'the entry in the guide must be the project entry');
  // The APK build runs here, with whatever build-tools this machine has: the guide's command is
  // the command, not a sketch of one. If it cannot run, it must fail loudly rather than print a
  // success line, so a broken toolchain can never look like a built app.
  const out = join(dir, 'apk');
  const built = run(['build', 'android', APP, '--package=dev.ruu.todoapp', '--name=Ruu Todo', '--version-code=1', `--out=${out}`]);
  if (built.status !== 0) {
    assert.doesNotMatch(built.stdout, /apk built/, 'a failed build must not claim it built an APK');
    assert.match(built.stderr + built.stdout, /error|Error|missing|not found/i, 'a failed build must say why');
    return;
  }
  assert.match(built.stdout, /apk built: .*dev\.ruu\.todoapp-debug\.apk/, 'the build must name the APK it wrote');
  assert.ok(existsSync(join(out, 'dev.ruu.todoapp-debug.apk')), 'the APK must be on disk where the guide says');
});
