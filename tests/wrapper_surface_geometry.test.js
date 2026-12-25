// The wrapper prints the surface geometry WITH ITS ORIGIN at surface creation, and the origin it
// prints is the one it maps taps with.
//
// Why this exists: a device harness can only tap correctly if it knows where the surface sits on
// screen. It used to have the size and nothing else - the origin appeared only in the app's input
// line, after a tap - so it fell back to the panel size and a zero inset, and on the mawaqit run it
// tapped 132 px below a settings button that was 51 px higher, into the navigation bar, and reported
// the app as unresponsive. The button was fine.
//
// The assertion that matters is not "a line is printed" but "there is ONE computation of the origin":
// a printed origin recomputed beside the mapping one would eventually disagree with it, and the
// disagreement would look like a harness bug.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const java = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');

test('every getLocationOnScreen in the wrapper is inside surfaceOrigin', () => {
  const start = java.indexOf('private void surfaceOrigin(');
  assert.ok(start > 0, 'surfaceOrigin is missing: the origin has no single implementation');
  const end = java.indexOf('\n  }', start);
  const body = java.slice(start, end);
  assert.match(body, /getLocationOnScreen/, 'surfaceOrigin does not call getLocationOnScreen');
  const all = [...java.matchAll(/getLocationOnScreen/g)].length;
  const inside = [...body.matchAll(/getLocationOnScreen/g)].length;
  assert.equal(inside, all, `${all - inside} getLocationOnScreen call(s) live outside surfaceOrigin, so the printed origin and the mapped origin are two computations`);
});

test('the surface line carries raw size, origin, drawn size and the density scale', () => {
  assert.match(java, /step\("surface raw=" \+ w \+ "x" \+ ht \+ " origin=" \+ sw\[0\] \+ "," \+ sw\[1\] \+ " draw=" \+ dw \+ "x" \+ dh \+ " k=" \+ ks \+ " window=" \+ win\)/,
    'the geometry line is missing or no longer carries origin/draw/k/window');
  assert.match(java, /surfaceGeometryLogged/, 'the geometry line is not printed once: a later surfaceChanged would overwrite what the first surface reported');
});

test('the origin is the surface\'s screen position, and the window frame is labelled separately', () => {
  // origin must come from surfaceOrigin, which reads sv.getLocationOnScreen - the surface, not the
  // window. The window frame is printed as its own field so nobody substitutes one for the other.
  const start = java.indexOf('surfaceGeometryLogged = true');
  const body = java.slice(start, start + 1400);
  assert.match(body, /origin=" \+ sw\[0\]/, 'origin is not taken from the surface location array');
  assert.match(body, /window=" \+ win/, 'the window frame is not printed under its own name');
  assert.match(java, /getRealMetrics\(dm\)/, 'the window frame is not read from the display metrics');
});

test('the input line and the geometry line read the same origin', () => {
  assert.match(java, /surfaceOrigin\(on, sw\);\n\s*String ins/, 'the input line no longer goes through surfaceOrigin');
  const geometry = java.slice(java.indexOf('surfaceGeometryLogged = true'));
  assert.match(geometry.slice(0, 600), /surfaceOrigin\(on, sw\);/, 'the geometry line does not go through surfaceOrigin');
});
