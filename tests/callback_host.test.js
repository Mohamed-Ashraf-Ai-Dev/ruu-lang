// ClassCallbackHost on a host JVM: the four decisions every callback whose type is a class shares -
// how a value becomes one token in an event line, how a missing value is said, how a read answers, and
// how a request's first word and event id are read.
//
// The wrapper's own sources are compiled here - Bridge.java (for its escaping) and
// ClassCallbackHost.java - with no android.* on the classpath at all, which is the point: the decisions
// are in a file that cannot depend on the platform, so they can be tested on a host and the platform
// subclass (CallStateWatch) is the only part a device is needed for.
//
// What this does not prove: that any platform callback reaches the host, or that a value it delivers
// is the value Android documents. Those are the per-callback harness (tests/call_watch_host.test.js)
// and the device run.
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
  join(root, 'tests/bridge/CallbackHostHarness.java'),
];

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the class-callback host answers the shapes the channel parses', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the callback host harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-cbhost-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn', '-d', out, ...sources,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the callback host failed:\n${build.stdout}${build.stderr}`);
    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.CallbackHostHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the callback host harness failed (status ${run.status}):\n${log.slice(-2500)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);
    // The cases that would otherwise be silent until a callback arrived on a phone.
    assert.match(log, /PASS {2}a missing value is n, not an empty token {2}-> {2}42 L onX n s/);
    assert.match(log, /PASS {2}a value with a space stays one token {2}-> {2}1 L onX sJohn%20Doe/);
    assert.match(log, /PASS {2}a read answers fields, then seq and age {2}-> {2}ok ringing - 3 12/);
    assert.match(log, /PASS {2}a watch reply is the caller's own words after the channel's prefix {2}-> {2}ok watching ringing numbers=1/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
