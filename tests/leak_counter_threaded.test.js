// A threaded program must start under the leak counter, at every optimization level the counter is
// built with.
//
// This exists because a counter once hung every program on the tree and nothing said so. Its calloc
// was written as malloc + memset, and at -O2 the compiler folds that pattern into a call to calloc -
// which was the function being written - so the shim tail-called itself with no stack growth, no
// crash and no output. The program simply stopped, one core pinned, and the blame landed on thread
// creation, on glibc, and on the fixtures before anyone read the assembly.
//
// The fixture is plain C with no Ruu in it: a pthread with an explicit stack size, which is the
// first thing in a program that calls calloc. It compiles in a second and it proves the property
// without building the compiler, which is why it is here rather than among the Ruu tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'ruu-leakcounter-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const cc = (args) => {
  for (const c of [process.env.CC || 'cc', 'cc', 'gcc']) {
    const r = spawnSync(c, args, { encoding: 'utf8' });
    if (r.status === 0) return true;
  }
  return false;
};

// Build the counter at the level that used to break (-O2) and the level the leak harness uses (-O1).
const shims = {};
for (const opt of ['-O1', '-O2']) {
  const so = join(dir, `mtrack${opt}.so`);
  if (!cc(['-shared', '-fPIC', opt, '-o', so, join(root, 'tools/leak/mtrack_live.c')])) {
    assert.fail(`no C compiler could build tools/leak/mtrack_live.c at ${opt}`);
  }
  shims[opt] = so;
}

const fixture = join(dir, 'bigthread');
if (!cc(['-O2', '-o', fixture, join(root, 'tools/leak/fixtures/bigthread.c')])) {
  assert.fail('no C compiler could build tools/leak/fixtures/bigthread.c');
}

for (const [opt, so] of Object.entries(shims)) {
  test(`a threaded program starts under the counter built at ${opt}`, () => {
    const r = spawnSync(fixture, [], {
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, LD_PRELOAD: so },
    });
    // A hang is the failure this test exists for: spawnSync kills at the timeout and status is null.
    assert.equal(r.signal, null, `killed by ${r.signal} at ${opt}: the counter did not let the program start`);
    assert.equal(r.status, 0, `exit ${r.status} at ${opt}: ${r.stderr || ''}`);
    assert.match(r.stdout, /hello/, `the program did not run to its print at ${opt}`);
    // And it must have measured, not merely survived: one thread descriptor is live at exit.
    // The line's SHAPE is not pinned here on purpose. This guard is about the program starting under
    // the counter, and the fields after total/bytes belong to the counter's implementation: #487
    // removes load/lost_insert/lost_chain when it moves the accounting onto the block, and a regex
    // that names them would turn that change into a red in a test that has nothing to say about it.
    assert.match(r.stderr, /LIVE total=\d+ bytes=\d+/, `no counter line at ${opt}: ${r.stderr}`);
  });
}
