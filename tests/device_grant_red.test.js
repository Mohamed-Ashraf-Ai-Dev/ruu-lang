// A refused `pm grant` decides whether the notify and record capabilities can be asserted at all. It is
// a defect in the APK this lane installs, not something the screen can explain, so it must be a red:
// a skip there turns a missing capability into a quiet run.
//
// It must also not go through fail(), which turns a red into a SKIP when our activity is not in front or
// another window holds input focus - both true before any stage has run. Hence fail_no_screen().
//
// A source-level check: the branch needs a refused grant to enter, and no run has entered it (the status
// comment above the grants says which run would).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const bridge = fs.readFileSync(path.join(here, '..', 'tools', 'device-tests-bridge.sh'), 'utf8');

test('a refused grant is a red the screen cannot explain, not a skip', () => {
  assert.match(bridge, /fail_no_screen\(\) \{/);
  assert.match(bridge, /fail_no_screen "grant: POST_NOTIFICATIONS was refused for \$PKG/);
  assert.match(bridge, /fail_no_screen "grant: RECORD_AUDIO was refused for \$PKG/);
  assert.doesNotMatch(bridge, /say "grant: POST_NOTIFICATIONS was refused/);
  assert.doesNotMatch(bridge, /say "grant: RECORD_AUDIO was refused/);
});
