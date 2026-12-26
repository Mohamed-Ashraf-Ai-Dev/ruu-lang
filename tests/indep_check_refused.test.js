// A CHECK REFUSAL IS AN EXPECTATION, NOT AN INVALID CORPUS ENTRY.
//
// The checker refuses `==` on a trait object with E0301. Until this expectation existed, the harness
// classified that located refusal as `invalid` - a defect in the generated corpus - so every checker
// guard in the tree was invisible to the differential set: it could report "a backend was declared to
// refuse and built it" and could not report "the checker was supposed to refuse and let it through".
//
// The unit declares the CODE, so a refusal for a different reason is a finding rather than a pass.
// The three outcomes, all measured on this tree before this test existed:
//   declared code fires        -> "check-refused E0301 as declared", no finding
//   a different code fires     -> FINDING check-refused-wrong-code
//   the check passes           -> FINDING check-refused-missing
// This test pins the first; the other two are in the commit that added the feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a unit that declares a check refusal is counted as refused, not as invalid and not as clean', () => {
  assert.ok(zigOk, 'zig is missing: this is the only test that the check-refused expectation is wired end to end, and it must not be skipped silently');
  const r = spawnSync(process.execPath, [join(root, 'tools/indep/run.mjs'), '--seed', '1', '--count', '1', '--units', '1', '--only', 'dyneq', '--backends', 'js,llvm,wasm'],
    { encoding: 'utf8', cwd: root, env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG || 'zig' } });
  const out = `${r.stdout}${r.stderr}`;
  assert.match(out, /check-refused E0301 as declared/, `the declared refusal did not fire as declared:\n${out.slice(-800)}`);
  assert.match(out, /check-refused as declared 1/, 'the summary must count it as a declared check refusal');
  assert.match(out, /invalid 0/, 'a declared check refusal must not be counted as an invalid corpus entry');
  assert.match(out, /findings 0 occurrence/, 'the declared refusal must not be a finding');
});
