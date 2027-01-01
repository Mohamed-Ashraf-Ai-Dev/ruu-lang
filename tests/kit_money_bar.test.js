// kit::money and kit::bar_fill_rect: the amount an Arabic screen writes and the rect a right-to-left
// progress bar fills.
//
// Two defects this pins. First, every screen carried its own digit table and its own grouping, and
// one of them shipped an amount that overlapped the count line under it as soon as the total reached
// a thousand and carried a separator; the formatter now lives in the kit, so there is one answer.
// Second, a bar drawn as `x + w * n / total` fills from the LEFT on a screen whose labels are all
// right-aligned, which to an Arabic reader reads as a bar draining rather than filling. The fill rect
// is computed by the kit, which knows which end the direction starts from, and the ltr call below is
// the control: it must keep the old left-anchored numbers, so this cannot pass on a function that
// ignores the flag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit_money_bar.ruu', import.meta.url).pathname;

const run = () => {
  const r = spawnSync('node', [ruu, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return Object.fromEntries(String(r.stdout).trim().split('\n').map((l) => {
    const i = l.indexOf(' ');
    return [l.slice(0, i), l.slice(i + 1)];
  }));
};

test('kit::money writes an Arabic amount with Arabic-Indic digits, the Arabic separators and two decimals', () => {
  const v = run();
  assert.equal(v.m0, '٠٫٠٠');            // zero is ٠, not an empty string
  assert.equal(v.m5, '٠٫٠٥');            // a single-digit fraction keeps its leading zero
  assert.equal(v.m3200, '٣٢٫٠٠');
  assert.equal(v.m58425, '٥٨٤٫٢٥');
  assert.equal(v.m123456, '١٬٢٣٤٫٥٦');   // U+066C groups, U+066B is the decimal mark
  assert.equal(v.m12345678, '١٢٣٬٤٥٦٫٧٨'); // grouping repeats every three digits
  assert.equal(v.mneg, '-٣٢٫٠٠');        // the sign is the only Latin character in it
  assert.equal(v.mw, '٣٢٫٠٠ ج.م');
  // no Latin digit and no Latin comma may survive anywhere in the output
  for (const k of ['m0', 'm5', 'm3200', 'm58425', 'm123456', 'm12345678', 'mw']) {
    assert.doesNotMatch(v[k], /[0-9,]/, `${k} carries a Latin digit or comma: ${v[k]}`);
  }
});

test('kit::bar_fill_rect fills from the end the screen reads from, and clamps', () => {
  const v = run();
  // a 322-wide track at x=34, 2 of 7: 92 px of fill
  assert.equal(v.rtl, 'x=264 w=92 y=194 h=7'); // right-anchored: 34 + 322 - 92
  assert.equal(v.ltr, 'x=34 w=92');            // the control keeps the left-anchored rect
  assert.equal(v.clamp, 'x=34 w=322');         // part > total fills the whole track, anchored right
  assert.equal(v.empty, 'x=34 w=0');           // 0 of 7 fills nothing
  assert.equal(v.zero, 'w=0');                 // 0 of 0 fills nothing rather than dividing
});
