// tools/emu.sh carries a pass that opens each demo app with no intent extras (the only path that
// reaches the report gate), dumps the view hierarchy and asserts the three buttons by text AND by
// bounds. The bounds half is the point: in v47 "3. Run the program" was present in the tree and
// laid out at [0,0][0,0], outside the window, and every screenshot looked like a menu. This test
// runs that pass's own shell functions against two fixtures: the v47 dump, which must fail, and a
// good dump, which must pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const emu = readFileSync(join(root, 'tools/emu.sh'), 'utf8');
const start = emu.indexOf('# THE MENU, ON THE DEVICE');
const end = emu.indexOf('menu_stage dev.ruu.kitdemo');
assert.ok(start > 0 && end > start, 'emu.sh must contain the menu pass');

const node = (label, bounds) => `<node index="1" text="${label}" resource-id="" class="android.widget.Button" package="dev.ruu.kitdemo" bounds="${bounds}" />`;

// The slice below is emu.sh's own code, and emu.sh declares #!/bin/bash: the menu pass uses a
// here-string (`grep -qx ... <<<"$_pf"`) because a grep -q at the end of a pipeline takes SIGPIPE
// and turns a present asset into a missing one under pipefail. Running that slice with `sh` is
// running bash code in dash - it fails at parse time with "Syntax error: redirection unexpected",
// which is what broke this test on the runner while it passed locally on a tree that had no
// here-strings yet. The harness runs the code in the interpreter the code declares.
function run(fixture) {
  return runXml(`<?xml version="1.0"?><hierarchy rotation="0">${fixture}</hierarchy>`);
}

function runXml(document) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-menu-'));
  try {
    const xml = join(dir, 'ui.xml');
    writeFileSync(xml, document);
    const script = join(dir, 'pass.sh');
    writeFileSync(script, [
      'set -u',
      `SHOTS="${dir}"`,
      'FAILED=0',
      'tee() { cat; }',
      emu.slice(start, end),
      'menu_button "$1" "Load the library only" dev.ruu.kitdemo',
      'menu_button "$1" "Create the surface only" dev.ruu.kitdemo',
      'menu_button "$1" "Run the program" dev.ruu.kitdemo',
      'echo "FAILED=$FAILED"',
      'exit "$FAILED"',
    ].join('\n'));
    const r = spawnSync('bash', [script, xml], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the v47 menu dump fails the pass: a button present at [0,0][0,0] is not on screen', () => {
  const r = run([
    node('1. Load the library only', '[0,1872][1080,2004]'),
    node('2. Create the surface only', '[0,2004][1080,2132]'),
    node('3. Run the program', '[0,0][0,0]'),
  ].join(''));
  assert.notEqual(r.status, 0, `the pass must fail on the v47 dump:\n${r.out}`);
  assert.match(r.out, /Run the program.*\[0,0\]\[0,0\]/, 'the failure must name the button and its bounds');
  assert.match(r.out, /FAILED=1/, 'the pass must set the run failed');
});

test('a menu with all three buttons laid out passes and reports their bounds', () => {
  const r = run([
    node('1. Load the library only', '[0,120][1080,252]'),
    node('2. Create the surface only', '[0,252][1080,380]'),
    node('3. Run the program', '[0,380][1080,508]'),
  ].join(''));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /"Run the program" bounds=\[0,380\]\[1080,508\]/, 'the pass must write the bounds it saw');
  assert.match(r.out, /FAILED=0/, 'nothing may be marked failed');
});

// THE DEVICE'S OWN BYTES. This fixture is shots/kit-menu.xml from run 49757425091 (artifact
// android-emulator-shots, id 16980775861, job 153283621921, head 203936e5), pulled off the ATD
// image unchanged. The two fixtures above are what the source spells; this one is what the device
// renders, and the two disagree on case: the dump says text="1. LOAD THE LIBRARY ONLY" for the
// button the source calls "Load the library only". A byte-for-byte matcher fails here while every
// button is present and inside the window, which is what the emulator run did - menu-kit and
// menu-gpu both failed with "no node whose text contains" for three buttons that were on screen.
// This test passes only if the match ignores case, and the bounds assertions still hold it.
test('the device dump passes: the buttons are upper-case on screen and still inside the window', () => {
  const dump = readFileSync(join(root, 'tests/fixtures/device-menu-kitdemo.xml'), 'utf8');
  assert.match(dump, /text="1\. LOAD THE LIBRARY ONLY"/, 'the fixture must be the device dump, not a source-shaped one');
  const r = runXml(dump);
  assert.equal(r.status, 0, `the device dump must pass the pass:\n${r.out}`);
  assert.match(r.out, /"Load the library only" bounds=\[0,136\]\[1080,268\]/, 'the pass must report the bounds the device gave');
  assert.match(r.out, /"Run the program" bounds=\[0,400\]\[1080,532\]/, 'the third button must be found too');
  assert.match(r.out, /FAILED=0/, 'nothing may be marked failed');
});
