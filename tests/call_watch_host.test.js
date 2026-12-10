// The call watch on a host JVM: CallWatch's decisions, and the class-typed callback (CallStateWatch)
// end to end through the bridge's own event buffer. The wrapper's own sources are compiled here -
// CallWatch.java, CallStateWatch.java and Bridge.java, the files the dex is built from - against a
// stand-in for android.telephony in tests/call_watch_stubs.
//
// This is the capability class the language did not have: a callback whose type is a class.
// PhoneStateListener is not an interface, so Bridge.makeProxy cannot make one; the wrapper
// subclasses it and posts into the same 4096-event ring buffer a proxied listener writes to, which
// the harness drains with the same "q" op the program's androidapi::next_event uses.
//
// What this proves: both documented callback shapes produce the documented event line, one change
// is one event (a second start replaces the listener instead of stacking one), the watch/read/stop
// replies are exactly the strings channel.ruu parses, and a stopped watch posts nothing.
// What it does not prove: that Android dispatches PhoneStateListener that way, and that an incoming
// call reaches this class on a device. The platform's own words are quoted in CallStateWatch.java;
// a device run is the record that would close the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const stubs = join(root, 'tests/call_watch_stubs');
const harness = join(root, 'tests/bridge/CallWatchHarness.java');

const sources = [
  join(javaDir, 'Bridge.java'),
  join(javaDir, 'Net.java'),
  join(javaDir, 'ClassCallbackHost.java'),
  join(javaDir, 'CallWatch.java'),
  join(javaDir, 'CallStateWatch.java'),
  harness,
  ...walkJava(stubs),
];

function walkJava(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walkJava(join(dir, e.name)) : [join(dir, e.name)]))
    .filter((f) => f.endsWith('.java'))
    .sort();
}

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the call watch posts, reads and stops the way the channel says', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the call watch harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-callwatch-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, ...sources,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the call watch failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.CallWatchHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the call watch harness failed (status ${run.status}):\n${log.slice(-2500)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // The cases that would be silent on a phone until a real call arrived, asserted by name.
    assert.match(log, /PASS {2}a ring is one event, with the number {2}-> {2}42 L onCallStateChanged sringing s\+15551234567/);
    assert.match(log, /PASS {2}offhook with no number is one event too {2}-> {2}42 L onCallStateChanged soffhook n/);
    assert.match(log, /PASS {2}one listener, one event {2}-> {2}5 L onCallStateChanged sidle n/);
    assert.match(log, /PASS {2}start {2}-> {2}ok watching idle numbers=1/);
    assert.match(log, /PASS {2}a stopped watch posts nothing/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
