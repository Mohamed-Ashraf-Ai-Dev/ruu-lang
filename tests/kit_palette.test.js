// The kit ramp has to hit its own numbers. docs/PALETTE.md states a contrast ratio for every role;
// this row reads the values out of kit::light()/kit::dark() and measures them, so the doc and the
// tokens cannot drift apart. WCAG contrast, computed here rather than eyeballed, on the surface
// each role actually sits on (the card, except the card itself, which sits on the page).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/palette.ruu', import.meta.url).pathname;

function lum(hex) {
  const ch = [16, 8, 0].map((s) => ((hex >> s) & 0xff) / 255);
  const lin = ch.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function ratio(a, b) {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function ramp(name) {
  const r = spawnSync('node', [ruu, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const line = String(r.stdout).split('\n').find((l) => l.startsWith(name + ' '));
  assert.ok(line, `no ${name} line in the fixture output`);
  const out = {};
  for (const kv of line.trim().split(/\s+/).slice(1)) {
    const [k, v] = kv.split('=');
    out[k] = Number(v);
  }
  return out;
}

test('kit palette: every role hits the ratio docs/PALETTE.md states', () => {
  const light = ramp('light');
  const dark = ramp('dark');

  // The floors are the doc's, applied to both ramps.
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    const card = t.card;
    assert.ok(ratio(t.fg, card) >= 12, `${name} text ${ratio(t.fg, card).toFixed(2)}:1 is under 12`);
    assert.ok(ratio(t.muted, card) >= 6, `${name} muted ${ratio(t.muted, card).toFixed(2)}:1 is under 6`);
    assert.ok(ratio(t.hint, card) >= 4.5, `${name} hint ${ratio(t.hint, card).toFixed(2)}:1 is under 4.5`);
    assert.ok(ratio(t.accent, card) >= 6, `${name} accent ${ratio(t.accent, card).toFixed(2)}:1 is under 6`);
    assert.ok(ratio(t.control, card) >= 3, `${name} control ${ratio(t.control, card).toFixed(2)}:1 is under 3`);
    const b = ratio(t.border, card);
    assert.ok(b >= 1.45 && b <= 1.55, `${name} border ${b.toFixed(2)}:1 is outside 1.45-1.55`);
  }

  // The elevation rule: the dark card reaches the band by value. The light one cannot - it caps
  // at 1.11:1 - and that is why the light card carries the border instead. Both halves are
  // asserted, so a light card that tries to reach 1.25 by value would fail here.
  const darkCard = ratio(dark.card, dark.bg);
  assert.ok(darkCard >= 1.25 && darkCard <= 1.45, `dark card ${darkCard.toFixed(2)}:1 is outside 1.25-1.45`);
  const lightCard = ratio(light.card, light.bg);
  assert.ok(lightCard < 1.25, `light card ${lightCard.toFixed(2)}:1 claims a value step it cannot have`);
  assert.ok(ratio(light.border, light.card) >= 1.45, 'the light card has no border to stand on');

  // The doc's own numbers, so the table and the code are one thing.
  assert.equal(ratio(light.card, light.bg).toFixed(2), '1.11');
  assert.equal(ratio(light.border, light.card).toFixed(2), '1.54');
  assert.equal(ratio(dark.card, dark.bg).toFixed(2), '1.44');
  assert.equal(ratio(dark.border, dark.card).toFixed(2), '1.48');
  assert.equal(ratio(light.control, light.card).toFixed(2), '3.25');
});
