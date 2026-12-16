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
`;

function run(dir, capture, mutate) {
  const f = join(dir, `${mutate ?? 'good'}.log`);
  const lines = capture.split('\n');
  const kept = lines.filter((l) => {
    if (mutate === 'no-shaped') return !/^shaped_checksum [0-9]+/.test(l);
    if (mutate === 'no-differ') return l !== 'checksums_differ true';
    if (mutate === 'no-dispatch') return l !== 'dispatch_equals_font_draw_right true';
    if (mutate === 'no-control') return l !== 'dispatch_control_differs true';
    if (mutate === 'no-floor') return l !== 'dispatch_anchor_is_floor true';
    if (mutate === 'dispatch-false') return l !== 'dispatch_equals_font_draw_right true';
    if (mutate === 'floor-false') return l !== 'dispatch_anchor_is_floor true';
    return true;
  });
  let body = kept.join('\n');
  if (mutate === 'dispatch-false') body = body + '\ndispatch_equals_font_draw_right false\n';
  if (mutate === 'floor-false') body = body + '\ndispatch_anchor_is_floor false\n';
  writeFileSync(f, body);
  const script = `${readerSource()}\nout=$(arabic_assertions "$1")\nprintf '%s\\n' "$out"\n`;
  writeFileSync(join(dir, 'r.sh'), script);
  const r = spawnSync('bash', [join(dir, 'r.sh'), f], { encoding: 'utf8' });
  return String(r.stdout);
}

test('the reader is silent on a real capture and fires on each missing line', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-arabic-reader-'));
  assert.equal(run(d, GOOD).trim(), '', 'a good capture must not fire an assertion');
  const cases = [
    ['no-shaped', 'never printed shaped_checksum'],
    ['no-differ', 'the shaped canvas is the bitmap canvas'],
    ['no-dispatch', 'is not font::draw_right'],
    ['no-control', 'cannot tell draw from draw_right'],
    ['no-floor', 'is not the floor of the fixed-point width'],
    ['dispatch-false', 'is not font::draw_right'],
    ['floor-false', 'is not the floor of the fixed-point width'],
  ];
  for (const [mutate, want] of cases) {
    const out = run(d, GOOD, mutate);
    assert.ok(out.includes(want), `deleting that line must make the reader report "${want}"; it said: ${out || '<nothing>'}`);
  }
});
