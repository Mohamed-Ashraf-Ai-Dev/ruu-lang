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
  const dir = mkdtempSync(join(tmpdir(), 'ruu-menu-'));
  try {
    const xml = join(dir, 'ui.xml');
    writeFileSync(xml, `<?xml version="1.0"?><hierarchy rotation="0">${fixture}</hierarchy>`);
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
