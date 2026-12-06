// The emulator workflow's native-library check compared e_machine against a hex table whose
// arm64-v8a entry, c701, is not an ELF machine at all, so that arm of the check could never pass
// and the nightly emulator run went red on an APK that was correct. The numbers and the comparison
// live in tools/apk-abi-check.sh now, and its self-test - the right machine accepted, the other
// ABI's and an unassigned value refused - runs here as well as in the workflow, so the table cannot
// drift back without a red run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('apk-abi-check: AArch64 is 183, x86-64 is 62, and neither passes for the other', () => {
  const r = spawnSync('bash', ['tools/apk-abi-check.sh', '--self-test'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /self-test: 2 accepted, 4 refused/);
});
