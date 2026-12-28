// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE CHILD RUNNER FOR THE STD DIFFERENTIAL, and it records the SIGNAL as well as the exit code.
// A process killed by a signal exits with code null and whatever it had printed so far - often
// nothing - and a runner that keeps only the code reports that as an output difference. The
// message then names the CASE the runner was on rather than the thing that killed it, which is how
// `binary::zero big` came to be blamed for a kill it had nothing to do with: that case allocates
// nothing (64 MB peak, the string is never materialised) and prints its answer on every run.
//
// Kept in a file of its own so the reporting can be tested by running a child that really is killed,
// instead of by reading the code and believing it.
import { spawn } from 'node:child_process';

export function runChild(args, opts = {}) {
  return new Promise((res) => {
    const c = spawn(process.execPath, args, opts);
    let o = '', e = '';
    c.stdout.on('data', (d) => { o += d; });
    c.stderr.on('data', (d) => { e += d; });
    c.on('close', (code, signal) => res({ code, signal: signal ?? null, o, e }));
  });
}

// THE SIGNAL FIRST, THEN THE CASE. A reader has to see what killed the process before they see
// which case it was on; the other order is how a case gets blamed for a kill. When neither a code
// nor a signal came back, say that in words rather than leaving the field empty.
export function describeExit(r) {
  if (r && r.signal) return `killed by ${r.signal}`;
  if (!r || r.code === null || r.code === undefined) return 'exited with no code';
  return `exited with code ${r.code}`;
}
