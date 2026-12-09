// The logcat capture is the evidence every Ruu-side assertion reads. If the stream never showed the
// harness's own marker, the file may be missing the program's first lines, and the lines the checks
// read are not the whole stream - so that state is UNPROVEN, never a warning next to a PASS or a FAIL.
//
// A source-level check: the branch itself needs a device to enter, and no run has entered it (the
// status comment above the branch says which run would). This pins the verdict so it cannot go back to
// `say` while nobody is looking.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const bridge = fs.readFileSync(path.join(here, '..', 'tools', 'device-tests-bridge.sh'), 'utf8');

test('a logcat stream that never showed its marker is unproven, not a warning', () => {
  assert.match(bridge, /unproven "ruu_side: the logcat stream never showed the harness marker/);
  assert.doesNotMatch(bridge, /say "ruu_side: the logcat stream never showed the harness marker/);
});
