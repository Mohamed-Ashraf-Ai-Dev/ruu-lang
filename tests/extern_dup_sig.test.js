// Two modules may declare the same C symbol if the signatures match (one declare is emitted);
// if they disagree the build is refused, never compiled into a wrong-ABI call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('../compiler/stdruu', import.meta.url).pathname;

function build(sig) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-dupext-'));
  writeFileSync(join(d, 's.c'), '#include <time.h>\nvoid ruu_gfx_sleep(long long ms){struct timespec t={ms/1000,(ms%1000)*1000000L};nanosleep(&t,0);}\n');
  assert.equal(spawnSync(ZIG, ['cc', '-c', join(d, 's.c'), '-o', join(d, 's.o')]).status, 0);
  writeFileSync(join(d, 'm.ruu'), `import android;\nextern "C" fn ruu_gfx_sleep${sig};\nfn main() { unsafe { ruu_gfx_sleep(1); } android::sleep_ms(1); print("ok"); }\n`);
  const b = spawnSync('node', [ruu, 'build', join(d, 'm.ruu'), '-o', join(d, 'p'), '--backend=llvm', `--module-root=${root}`, `--link=${join(d, 's.o')}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  return { d, b };
}

test('an app declaring the same extern as the android module builds and runs', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { d, b } = build('(ms: int64)');
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'));
  assert.equal(String(r.stdout).trim(), 'ok');
});

test('a different signature for the same C symbol is refused with both signatures named', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { d, b } = build('(ms: int64) -> int64');
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /ruu_gfx_sleep is declared twice with different signatures/);
  assert.ok(!existsSync(join(d, 'p', 'program')));
});

// The refusal is about a construct in this program, so it carries the position of the
// declaration that disagrees, the way every other diagnostic does: the file:line:col prefix the
// CLI writes and the " at line:col" the message itself names. Asserting the sentence alone let
// this refusal ship with no position at all.
test('the duplicate-extern refusal names the line and column of the declaration', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { b } = build('(ms: int64) -> int64');
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /m\.ruu:2:\d+: error\[E-BACKEND\]/);
  assert.match(out, /cannot compile Fn at 2:\d+:/);
});

// The other direction, so a later sweep does not "fix" a build-level refusal into a nonsense
// position: no source node stands behind a bad --target, and the message must stay positionless.
test('a build-level refusal keeps its message and has no location', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-dupext-'));
  writeFileSync(join(d, 'm.ruu'), 'fn main() { print("ok"); }\n');
  const b = spawnSync('node', [ruu, 'build', join(d, 'm.ruu'), '-o', join(d, 'p'), '--backend=llvm', '--target=nonsense'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.notEqual(b.status, 0);
  const out = String(b.stdout) + String(b.stderr);
  assert.match(out, /unknown --target 'nonsense'/);
  assert.doesNotMatch(out, /:\d+:\d+: error\[E-BACKEND\]/);
  assert.doesNotMatch(out, / at \d+:\d+:/);
});
