// The arabic stage's assertion reader, and the controls that prove it can fail - without a device.
//
// Why this exists: on the first device run both controls printed CONTROL FAILED while the reader was
// working correctly, and the stage's own verdict line said its green would prove nothing. The cause
// was the control's shape, not the reader: `arabic_assertions file | grep -q message` under
// `set -o pipefail` reports the reader's own status, and when the reader prints more than one line
// grep -q closes the pipe, the reader takes SIGPIPE, and the pipeline exits 141 - so the control read
// as failed exactly when the instrument worked. A control that cannot pass is as useless as one that
// cannot fail, and it hides a red behind a false alarm.
//
// This test drives the real function out of tools/emu.sh against synthetic captures, so the
// instrument is checked by a machine instead of by the next device run. It covers both shapes a
// reader can be wrong in: a line that is MISSING from the capture, and a line that is present and
// FALSE. A reader that only looked for the line's existence would pass the second shape, which is
// the defect this item exists to remove.
//
// A READER AND ITS FIXTURE MOVE TOGETHER, and nothing enforced that until this file was the thing
// that broke: the ayah and U+0600 assertions took the reader from eleven lines to twenty, the fixture
// stayed at eleven, and CI failed on the reader firing at a capture that was by definition good. The
// failure was in the safe direction - the fixture caught a reader that had grown - but the same change
// with a laxer fixture would have gone green and left nine assertions in the device gate that no
// synthetic capture had ever exercised. So every line GOOD carries has a mutation below that removes
// or falsifies it and asserts the reader reports it, and the number of mutations is held to the number
// of assertions the reader makes: add an assertion without its control and this file names it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const emu = new URL('../tools/emu.sh', import.meta.url).pathname;

// the reader, exactly as the stage defines it
function readerSource() {
  const src = readFileSync(emu, 'utf8');
  const start = src.indexOf('arabic_assertions() {');
  assert.ok(start >= 0, 'tools/emu.sh no longer defines arabic_assertions');
  const end = src.indexOf('\n}\n', start) + 3;
  return src.slice(start, end);
}

// A capture that satisfies every assertion the reader makes, with the device's own numbers where the
// numbers are what the assertion reads: the ayah's ink at 61..94 inside the ring's 60..95, and the
// control - the number drawn beside the ring, the old defect - at 101..142.
const GOOD = `loaded true
shaped_checksum 2990572894
bitmap_checksum 509575666
checksums_differ true
shaped_checksum_again 2990572894
checksum_stable true
draw_rtl_checksum 2606023970
dispatch_equals_font_draw_right true
dispatch_control_differs true
dispatch_offset_fp 255
dispatch_anchor_is_floor true
ayah_checksum 463645985
ayah_checksums_differ true
ayah_checksum_stable true
sanah_checksum 2095915439
sanah_checksums_differ true
ayah_number_inside_ring true
ayah_ink_lo 61 ayah_ink_hi 94 ring_x 60 ring_w 35
ayah_control_ink_lo 101 ayah_control_ink_hi 142
ayah_control_inside_ring false
ayah_scan_span_px 35
case_and_control_differ true
`;

// Each case: the mutation, and the words the reader must use when it fires. A case whose mutation
// leaves the reader silent is an assertion with no control.
const CASES = [
  ['no-shaped', 'never printed shaped_checksum'],
  ['no-bitmap', 'never printed bitmap_checksum'],
  ['no-differ', 'the shaped canvas is the bitmap canvas'],
  ['no-dispatch', 'is not font::draw_right'],
  ['no-control', 'cannot tell draw from draw_right'],
  ['no-floor', 'is not the floor of the fixed-point width'],
  ['dispatch-false', 'is not font::draw_right'],
  ['floor-false', 'is not the floor of the fixed-point width'],
  ['no-ayah-checksum', 'never printed ayah_checksum'],
  ['ayah-differ-false', "the ayah string's shaped canvas is its bitmap canvas"],
  ['no-ayah-stable', 'the ayah checksum moved between two draws'],
  ['no-sanah-checksum', 'never printed sanah_checksum'],
  ['no-sanah-differ', "the U+0600 string's shaped canvas is its bitmap canvas"],
  ['ayah-outside-ring', "the ayah number's ink is not inside the ring's span"],
  ['no-ink-span', 'the ink assertion printed no numbers'],
  ['no-control-span', 'the ink assertion printed no control span'],
  ['control-inside-ring', 'the control (number beside the ring) passed the inside-the-ring test'],
  ['no-scan-span', 'the scan printed no span width'],
  ['scan-too-wide', 'the scan is reading the background as ink'],
  ['no-case-differ', 'the case and the control report the same ink span'],
];

// KEEP-predicates: a line stays in the capture unless its predicate says otherwise.
const DROP = {
  'no-shaped': (l) => !/^shaped_checksum [0-9]+/.test(l),
  'no-bitmap': (l) => !/^bitmap_checksum [0-9]+/.test(l),
  'no-differ': (l) => l !== 'checksums_differ true',
  'no-dispatch': (l) => l !== 'dispatch_equals_font_draw_right true',
  'no-control': (l) => l !== 'dispatch_control_differs true',
  'no-floor': (l) => l !== 'dispatch_anchor_is_floor true',
  'dispatch-false': (l) => l !== 'dispatch_equals_font_draw_right true',
  'floor-false': (l) => l !== 'dispatch_anchor_is_floor true',
  'no-ayah-checksum': (l) => !/^ayah_checksum [0-9]+/.test(l),
  'ayah-differ-false': (l) => l !== 'ayah_checksums_differ true',
  'no-ayah-stable': (l) => l !== 'ayah_checksum_stable true',
  'no-sanah-checksum': (l) => !/^sanah_checksum [0-9]+/.test(l),
  'no-sanah-differ': (l) => l !== 'sanah_checksums_differ true',
  'ayah-outside-ring': (l) => l !== 'ayah_number_inside_ring true',
  'no-ink-span': (l) => !/^ayah_ink_lo /.test(l),
  'no-control-span': (l) => !/^ayah_control_ink_lo /.test(l),
  'control-inside-ring': (l) => l !== 'ayah_control_inside_ring false',
  'no-scan-span': (l) => !/^ayah_scan_span_px /.test(l),
  'scan-too-wide': (l) => !/^ayah_scan_span_px /.test(l),
  'no-case-differ': (l) => l !== 'case_and_control_differ true',
};

function run(dir, capture, mutate) {
  const f = join(dir, `${mutate ?? 'good'}.log`);
  const drop = mutate ? DROP[mutate] : null;
  let body = capture.split('\n').filter((l) => (drop ? drop(l) : true)).join('\n');
  // The present-and-FALSE shape: the line is there, its value is the one that must not happen.
  if (mutate === 'dispatch-false') body += '\ndispatch_equals_font_draw_right false\n';
  if (mutate === 'floor-false') body += '\ndispatch_anchor_is_floor false\n';
  if (mutate === 'control-inside-ring') body += '\nayah_control_inside_ring true\n';
  if (mutate === 'scan-too-wide') body += '\nayah_scan_span_px 201\n';
  writeFileSync(f, body);
  const script = `${readerSource()}\nout=$(arabic_assertions "$1")\nprintf '%s\\n' "$out"\n`;
  writeFileSync(join(dir, 'r.sh'), script);
  const r = spawnSync('bash', [join(dir, 'r.sh'), f], { encoding: 'utf8' });
  return String(r.stdout);
}

test('the reader is silent on a real capture and fires on each missing line', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-arabic-reader-'));
  assert.equal(run(d, GOOD).trim(), '', 'a good capture must not fire an assertion');
  for (const [mutate, want] of CASES) {
    const out = run(d, GOOD, mutate);
    assert.ok(out.includes(want), `deleting or falsifying that line must make the reader report "${want}"; it said: ${out || '<nothing>'}`);
  }
});

test('every assertion the reader makes has a mutation above it', () => {
  // The guard on the guard: count what the reader can fire on - one `grep -q...|| echo "::error::arabic:`
  // or one awk that prints one - and hold it to the number of cases. A new assertion without its
  // control is exactly what this file was created to prevent, one level up.
  const src = readerSource();
  const greps = (src.match(/grep -q[xE] /g) ?? []).length;
  const awkErrors = (src.match(/print "::error::arabic:/g) ?? []).length;
  assert.equal(greps + awkErrors, CASES.length,
    `the reader makes ${greps + awkErrors} assertions (${greps} greps + ${awkErrors} awk) and this file controls ${CASES.length}; add a case for the new one`);
});
