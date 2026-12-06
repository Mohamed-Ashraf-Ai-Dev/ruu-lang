import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The android-emulator workflow reads each APK's lib/<abi>/libprogram.so and refuses it unless
// e_machine is the number for that ABI. e_machine is two little-endian bytes at offset 18, so the
// hex the check has to expect is the low byte first: 183 (EM_AARCH64) is "b700", 62 (EM_X86_64) is
// "3e00". The workflow's comment says exactly that, and its case table said "c701" for arm64-v8a,
// which is not a machine any APK can carry: every correct build failed the check and the device lane
// stopped before the emulator started (run 47706915879, "lib/arm64-v8a/libprogram.so is machine
// b700, not the ELF machine for arm64-v8a"). A comment and a table that must agree will disagree,
// so this compares the table with the numbers instead of trusting either.
const MACHINE = { 'arm64-v8a': 183, 'x86_64': 62 };

function littleEndianHex(n) {
  return [n & 0xff, (n >> 8) & 0xff].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const workflow = readFileSync(
  fileURLToPath(new URL('../.github/workflows/android-emulator.yml', import.meta.url)), 'utf8');

// Two shapes are read, because the step has carried both and this test has to survive the step
// being rewritten around it: the named constants the step now uses ("want_arm64=b700"), and the
// case arms it used before ("arm64-v8a:c701) ;;"). Whichever is there, the value it declares is
// what the APK is checked against, so that is what this compares with the number.
const arms = new Map();
for (const m of workflow.matchAll(/\bwant_(arm64|x86_64)=([0-9a-fA-F]{4})\b/g)) {
  arms.set(m[1] === 'arm64' ? 'arm64-v8a' : 'x86_64', m[2].toLowerCase());
}
if (arms.size === 0) {
  for (const m of workflow.matchAll(/\b(arm64-v8a|x86_64):([0-9a-fA-F]{4})\)\s*;;/g)) {
    arms.set(m[1], m[2].toLowerCase());
  }
}

test('the ABI check reads both ABIs', () => {
  assert.match(workflow, /for abi in arm64-v8a x86_64;/, 'the loop no longer covers both ABIs');
  assert.equal(arms.size, 2, `expected one case arm per ABI, found ${JSON.stringify([...arms])}`);
});

for (const [abi, machine] of Object.entries(MACHINE)) {
  test(`${abi} is matched against its own ELF machine (${machine})`, () => {
    assert.ok(arms.has(abi), `the case table has no arm for ${abi}, so no APK can pass it`);
    assert.equal(arms.get(abi), littleEndianHex(machine),
      `${abi} is matched against ${arms.get(abi)}, but e_machine ${machine} is ${littleEndianHex(machine)} little-endian`);
  });
}

test('the two arms are different, so one ABI cannot pass on the other\'s library', () => {
  assert.notEqual(arms.get('arm64-v8a'), arms.get('x86_64'));
});
