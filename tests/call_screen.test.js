// CallScreen on a host JVM: the decisions behind call screening, compiled with the wrapper's own
// sources and no android.* on the classpath at all.
//
// What is here: the policy line and the three ways a program gets it wrong, the reply, the decision a
// given call gets (including a number written the way a person writes one), the event line the
// program reads, the bind's Intent check, and the lifecycle numbers that show a second bind replacing
// rather than stacking.
//
// What is not here, and cannot be: that the platform binds this service and calls onScreenCall. That
// is RuuCallScreen's bind, and it needs a phone - the same split the call watch has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const sources = [
  join(javaDir, 'Bridge.java'),
  join(javaDir, 'Net.java'),
  join(javaDir, 'ClassCallbackHost.java'),
  join(javaDir, 'CallScreen.java'),
  join(root, 'tests/bridge/CallScreenHarness.java'),
];

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('call screening answers the policy, the decision and the event the channel parses', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the call screening harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-callscreen-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn', '-d', out, ...sources,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the call screening host failed:\n${build.stdout}${build.stderr}`);
    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.CallScreenHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the call screening harness failed (status ${run.status}):\n${log.slice(-2500)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);
    // The cases that would otherwise be silent until a real call arrived on a phone.
    assert.match(log, /PASS {2}a listed number is blocked whatever the default {2}-> {2}block/);
    assert.match(log, /PASS {2}the punctuation a person types does not defeat the list {2}-> {2}block/);
    assert.match(log, /PASS {2}a call with no number is n, not an empty token {2}-> {2}7 L onScreenCall n sallow/);
    assert.match(log, /PASS {2}another app's action is refused {2}-> {2}false/);
    assert.match(log, /PASS {2}a second bind replaces instead of stacking {2}-> {2}ok bound live=1 binds=2/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
