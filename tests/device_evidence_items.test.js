import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const s = fs.readFileSync(new URL('../tools/device-tests-bridge.sh', import.meta.url), 'utf8');
test('a refused grant is a red, not a skip', () => {
  assert.match(s, /fail "grant: POST_NOTIFICATIONS was refused/);
  assert.match(s, /fail "grant: RECORD_AUDIO was refused/);
});
test('the denial is its own declared stage', () => {
  assert.match(s, /want_check permission_denial/);
  assert.match(s, /answered notify_denied/);
  assert.match(s, /answered perm_denied/);
});
test('a refused geo fix is a red', () => {
  assert.match(s, /adb emu geo fix was refused/);
});
test('the ptouch probe writes to the node, not through the framework', () => {
  assert.match(s, /sendevent "\$node" 0 0 0/);
  assert.doesNotMatch(s, /input tap \$\(\(sw \/ 2\)\)/);
});
test('the denial stage checks for a dead process with program_died', () => {
  assert.match(s, /program_died "\$OUT\/denial-steps\.txt"/);
});
test('a gps miss after a fix was sent is red, never unproven', () => {
  assert.doesNotMatch(s, /unproven "ruu_side: gps \(/);
  assert.match(s, /loc watch: \$w/);
});
test('the ptouch probe says it proves the capture pipe only', () => {
  assert.match(s, /CAPTURE PIPE only/);
});
test('the ptouch getevent capture has a terminal, so it is not block-buffered into a 0-byte file', () => {
  assert.match(s, /shell -tt getevent -lt "\$node"/);
});
test('the ruu_side gps red does not offer the bridge request timeout as an explanation', () => {
  assert.doesNotMatch(s, /gave neither implementation a fix/);
  assert.match(s, /a timeout there is no answer, not evidence about the platform/);
});
