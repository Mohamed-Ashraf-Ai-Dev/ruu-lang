// The wrapper's answered-id guard: which request ids it has already taken up, and why that is a set.
//
// The guard used to be one equality against one remembered id (chan_last.txt). Run 47649896363
// planted request 167 and the answer that came back was "100 ok replay-me" - a request left in the
// app's files directory by an earlier run - because 100 was not equal to the one id the file held.
// Comparing ids as an order does not fix it: the device harness counts from 101 on every run of its
// script while a Ruu program stamps "<epochms>.<seq>", so either scheme's "newer" drops the other's
// live request. ChanAnswered keeps the last 64 answered ids and asks membership.
//
// ChanAnswered.java imports nothing from android.*, so it compiles and runs on a JVM with no phone,
// which is the point: the case that failed on a device in a 20-minute run is a file operation here.
// It skips, with a reason, when there is no Java compiler - the dex build in CI needs one anyway.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the answered-id guard remembers a set of ids, not the last one', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the wrapper harnesses');
  const out = mkdtempSync(join(tmpdir(), 'ruu-chan-answered-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, join(app, 'ChanAnswered.java'), join(root, 'tests/bridge/ChanAnsweredHarness.java'),
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling ChanAnsweredHarness failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.ChanAnsweredHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the harness failed (status ${run.status}):\n${log.slice(-2000)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);

    // Each case is named, so a regression says which one broke rather than that the guard is wrong.
    assert.match(log, /PASS {2}case 1: an id answered before the last one is not executed again after a restart/);
    assert.match(log, /PASS {2}case 2: a request written while the process is starting is executed/);
    assert.match(log, /PASS {2}case 3: a request written to a live process is executed once, then remembered/);
    assert.match(log, /PASS {2}case 4: a fresh run's 101 is executed even though the set holds 167/);
    assert.match(log, /PASS {2}case 5: after 65 answers the first id is evicted and treated as new/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
