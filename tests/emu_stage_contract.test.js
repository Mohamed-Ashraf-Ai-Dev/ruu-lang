// emu_stage is where an emulator stage's verdict is turned into the script's exit status, and the
// contract block it prints says what that status means: "a failed stage sets FAILED=1 and this is the
// status the job sees". It did not. A stage that returned non-zero was added to FAILED_STAGES and
// FAILED stayed 0, so the run exited 0 with a failed stage recorded in its own log - and app_stage,
// which sets FAILED nowhere, had all seven of its failure paths in that hole, including the two the
// app_entry comment in android-emulator.yml says exist to stop a run reporting success over an app it
// never got a picture of.
//
// This runs the real function, not a copy of it: emu_stage is lifted out of tools/emu.sh by brace
// matching and handed to bash with stubs for what it calls. A copy would drift from the file it is
// supposed to check, which is the defect this is here to catch one level down.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../tools/emu.sh', import.meta.url), 'utf8');

function lift(name) {
  const at = src.indexOf(`\n${name}() {`);
  assert.ok(at >= 0, `${name}() is not in tools/emu.sh`);
  let depth = 0;
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(at + 1, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}()`);
}

// The stub environment emu_stage expects: the two stage lists, FAILED, and emu_wants.
const PRELUDE = `
set -u
FAILED=0
RAN_STAGES=""
SKIPPED_STAGES=""
FAILED_STAGES=""
WANT=1
emu_wants() { [ "$WANT" = "1" ]; }
${lift('emu_stage')}
ok_stage()   { return 0; }
bad_stage()  { return 1; }
self_stage() { FAILED=1; return 0; }
`;

function run(body) {
  return execFileSync('bash', ['-c', PRELUDE + body], { encoding: 'utf8' });
}

test('a stage that returns non-zero fails the run, which is what the contract block claims', () => {
  const out = run('emu_stage bad bad_stage; echo "FAILED=$FAILED"; echo "FAILED_STAGES=$FAILED_STAGES"; echo "RAN=$RAN_STAGES"');
  assert.match(out, /FAILED=1/, 'a stage returning 1 must set FAILED, or the run exits 0 over a failed stage');
  assert.match(out, /FAILED_STAGES= bad/);
  assert.match(out, /RAN= bad/);
});

test('a stage that returns 0 does not fail the run and is not listed as failed', () => {
  const out = run('emu_stage ok ok_stage; echo "FAILED=$FAILED"; echo "FAILED_STAGES=$FAILED_STAGES"; echo "RAN=$RAN_STAGES"');
  assert.match(out, /FAILED=0/);
  assert.match(out, /FAILED_STAGES=$/m);
  assert.match(out, /RAN= ok/);
});

test('a stage that sets FAILED itself and returns 0 still fails the run', () => {
  const out = run('emu_stage self self_stage; echo "FAILED=$FAILED"; echo "FAILED_STAGES=$FAILED_STAGES"');
  assert.match(out, /FAILED=1/);
  assert.match(out, /FAILED_STAGES= self/);
});

test('a stage that is skipped is not run, not failed, and changes nothing', () => {
  const out = run('WANT=0; emu_stage bad bad_stage; echo "FAILED=$FAILED"; echo "SKIPPED=$SKIPPED_STAGES"; echo "RAN=$RAN_STAGES"');
  assert.match(out, /FAILED=0/);
  assert.match(out, /SKIPPED= bad/);
  assert.match(out, /RAN=$/m);
});
