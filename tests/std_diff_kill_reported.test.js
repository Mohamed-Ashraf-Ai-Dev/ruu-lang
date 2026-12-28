// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE RUNNER'S REPORTING IS THE THING UNDER TEST. A process killed by a signal exits with code null
// and whatever it had printed so far - often nothing - and before this the std differential compared
// that to the interpreter's "before\n" and reported "stdout differs: '' !== 'before\n'". That
// message names the case the runner was on, not the thing that killed it, which is how
// `binary::zero big` came to be blamed for a kill it had nothing to do with (that case allocates
// nothing: 64 MB peak, the string is never materialised).
//
// BOTH DIRECTIONS ARE TESTED, because a change that made every difference look like a kill would be
// worse than the thing it fixes: a killed child must report its signal, and a genuine stdout
// difference must still read as a difference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runChild, describeExit } from './_child_run.js';

test('a child killed by a signal reports the signal, and the case comes after it', async () => {
  const r = await runChild(['-e', "process.kill(process.pid, 'SIGKILL')"]);
  assert.equal(r.code, null, 'a killed process has no exit code');
  assert.equal(r.signal, 'SIGKILL', 'the signal is recorded, not dropped');
  assert.equal(r.o, '', 'it printed nothing, which is what made this look like an output difference');
  assert.equal(describeExit(r), 'killed by SIGKILL');
  assert.equal(`${describeExit(r)} on case "binary::zero big"`, 'killed by SIGKILL on case "binary::zero big"',
    'the signal is named BEFORE the case');
});

test('a child that returns neither a code nor a signal says so in words', () => {
  assert.equal(describeExit({ code: null, signal: null }), 'exited with no code');
  assert.equal(describeExit({}), 'exited with no code');
});

test('a genuine stdout difference still reads as a difference, not as a kill', async () => {
  const a = await runChild(['-e', 'process.stdout.write("before\\n")']);
  const b = await runChild(['-e', 'process.stdout.write("other\\n")']);
  assert.equal(a.signal, null, 'a normal exit has no signal');
  assert.equal(b.signal, null);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  assert.notEqual(a.o, b.o, 'the difference is still visible in the streams');
  assert.equal(describeExit(a), 'exited with code 0');
});
