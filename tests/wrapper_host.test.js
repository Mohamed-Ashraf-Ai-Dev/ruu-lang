// Touches.java and Recs.java are the wrapper's two pure decisions: which pointer lines one
// MotionEvent produces, and where a recording is written. Neither imports android.*, so both can be
// compiled and run on a JVM with no phone and no android.jar, which is the point - each one carries
// a failure a device run reported, and neither should need a device to catch again.
//
//   Touches: the second finger's ACTION_POINTER_DOWN arrives as 0x0105, with the pointer index in
//   the high byte. The listener switched on the raw action, so no case matched for any finger after
//   the first: the device run showed two pointers never arriving and one never lifting.
//   Recs: MediaRecorder resolved "files/rec.m4a" against the process working directory, "/", and
//   the device answered FileNotFoundException "files/rec.m4a: open failed: ENOENT".
//
// It skips, with a reason, when there is no Java compiler here. The dex build in CI still needs
// javac, so a machine without one cannot build the wrapper either.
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

// javac when there is one, otherwise the ecj jar that tools/build-wrapper.sh also accepts.
function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

function runHarness(t, sources, mainClass) {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the wrapper harnesses');
  const out = mkdtempSync(join(tmpdir(), 'ruu-wrapper-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', out, ...sources,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling ${mainClass} failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', ['-Xmx192m', '-cp', out, mainClass], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `${mainClass} failed (status ${run.status}):\n${log.slice(-2000)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);
    return log;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test('two simultaneous pointers arrive and both lift', { timeout: 180000 }, (t) => {
  const log = runHarness(t, [
    join(app, 'Touches.java'), join(root, 'tests/bridge/TouchesHarness.java'),
  ], 'dev.ruu.app0.TouchesHarness');
  if (!log) return;
  // The two assertions a device run failed, named here so a regression says which one broke.
  assert.match(log, /PASS {2}both pointers arrived/);
  assert.match(log, /PASS {2}both pointers lifted/);
  assert.match(log, /PASS {2}finger 1 down {2}-> {2}down 1/);
});

test('a recording path names a directory that exists before the call', { timeout: 180000 }, (t) => {
  const log = runHarness(t, [
    join(app, 'Recs.java'), join(root, 'tests/bridge/RecsHarness.java'),
  ], 'dev.ruu.app0.RecsHarness');
  if (!log) return;
  assert.match(log, /PASS {2}the resolved path's directory exists before the call/);
  assert.match(log, /PASS {2}the language's files\/ prefix/);
});
