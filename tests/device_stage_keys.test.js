// A DEVICE STAGE MUST NOT ASSERT A LINE THE APP NO LONGER PRINTS.
//
// The arabic stage went red on the device with "gfxtext::text is not shapedraw::draw_rtl at the same
// box, anchor and px" - an assertion that had been RETIRED: the app stopped printing
// dispatch_equals_draw_rtl when the dispatch became font::draw_right, and main replaced it with
// dispatch_equals_font_draw_right plus a control and a floor check. A merge put the old assertion back
// beside the new app, so the grep found nothing and the stage reported a text-path disagreement that
// did not exist. The reader was right, the app was right, and the assertion was measuring a line from
// a previous version.
//
// The cost of that class is high: it fails every run, it names the wrong thing, and the fix looks like
// "re-run it" until somebody reads the app. So this test reads both sides on the host - the keys each
// emulator stage greps for, and the keys the app that stage installs actually prints - and fails when
// a stage asserts a key its app never prints.
//
// Scope, stated so nobody reads more into it than it holds: it checks the KEYS (the first token of the
// printed line), not the values, and it maps stages to apps by the package name in the stage's own
// `local pkg=` line. A stage whose app is not in this table is skipped rather than guessed at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const emu = readFileSync(join(root, 'tools/emu.sh'), 'utf8');

// package -> the source file that prints the lines its stage reads.
const APP_SOURCE = {
  'dev.ruu.arabic': 'examples/android-arabic/main.ruu',
};

// The keys a block greps for: `grep -qx 'key value'` and `grep -qE '^key ...'`.
function keysAsserted(block) {
  const keys = new Set();
  for (const m of block.matchAll(/grep -q[xE] '(\^?[a-z_]+)/g)) keys.add(m[1].replace(/^\^/, ''));
  return keys;
}

function printedKeys(path) {
  const src = readFileSync(join(root, path), 'utf8');
  const keys = new Set();
  for (const m of src.matchAll(/print\("([a-z_]+)/g)) keys.add(m[1]);
  return keys;
}

// Each stage's assertion function, from its name to the closing brace at column 0.
function stageBlock(name) {
  const start = emu.indexOf(name + '() {');
  assert.ok(start >= 0, `tools/emu.sh must define ${name}()`);
  const end = emu.indexOf('\n}\n', start);
  return emu.slice(start, end);
}

test('every emulator stage asserts only lines its own app prints', () => {
  const bad = [];
  for (const [pkg, src] of Object.entries(APP_SOURCE)) {
    const fn = pkg === 'dev.ruu.arabic' ? 'arabic_assertions' : null;
    if (!fn) continue;
    const asserted = keysAsserted(stageBlock(fn));
    const printed = printedKeys(src);
    for (const k of asserted) if (!printed.has(k)) bad.push(`${fn}: asserts "${k}", which ${src} never prints`);
  }
  assert.deepEqual(bad, [], 'a stage asserting a line its app does not print fails every run and names the wrong thing:\n  ' + bad.join('\n  '));
});

test('the arabic stage still asserts the properties the branch exists for', () => {
  // Not a substitute for the device run: this only says the assertions were not quietly dropped when
  // one of them had to go. Each of these is a claim the branch makes about the text path or the marks.
  const asserted = keysAsserted(stageBlock('arabic_assertions'));
  for (const k of ['shaped_checksum', 'bitmap_checksum', 'draw_rtl_checksum', 'dispatch_equals_font_draw_right',
    'dispatch_control_differs', 'dispatch_anchor_is_floor', 'ayah_checksum', 'sanah_checksum',
    'ayah_number_inside_ring', 'ayah_control_inside_ring', 'case_and_control_differ', 'ayah_scan_span_px'])
    assert.ok(asserted.has(k), `the arabic stage stopped asserting "${k}"`);
});
