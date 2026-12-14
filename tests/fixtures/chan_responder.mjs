// A stand-in for the wrapper's side of the platform channel, for host tests.
//
// Watches <dir>/chan_req.txt and answers <dir>/chan_resp.txt with "<id> ok 1" about `delayMs`
// after the request appears, renamed into place so a reader never sees a half written file.
// The real wrapper answers in single-digit milliseconds, so the default matches that and a test
// measures the client's poll loop rather than the responder.
//
// Runs as its own process (spawn it, do not import it) because the tests block the event loop
// while the program under test runs.
//
// It also records HOW LONG IT TOOK TO ANSWER, in <dir>/chan_service_ms.txt: from the moment this
// process saw the request to the moment the answer was in place. A test that measures the client's
// round trip can then subtract the responder's own service time and judge the polling overhead
// against the service measured in the same run, instead of against a constant chosen on a quiet
// machine. Nothing writes that file when there is no answer, so a test that needs it must fail
// rather than compare against a missing value.
//
//   node tests/fixtures/chan_responder.mjs <dir> [lifetimeMs] [delayMs]
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const lifetimeMs = Number(process.argv[3] ?? 10000);
const delayMs = Number(process.argv[4] ?? 2);
const req = join(dir, 'chan_req.txt');
const resp = join(dir, 'chan_resp.txt');
const tmp = join(dir, 'chan_resp.tmp');
const until = Date.now() + lifetimeMs;
// Ready marker: node takes tens of milliseconds to boot, and a test that starts the program
// before this file exists would be measuring the responder's startup, not the client's poll.
writeFileSync(join(dir, 'chan_ready.txt'), '1');
let last = null;

function tick() {
  if (Date.now() > until) process.exit(0);
  let text = null;
  try { text = readFileSync(req, 'utf8').trim(); } catch { /* not written yet */ }
  if (text && text !== last) {
    last = text;
    const id = text.split(' ')[0];
    const seenAt = Date.now();
    setTimeout(() => {
      writeFileSync(tmp, `${id} ok 1`);
      renameSync(tmp, resp);
      writeFileSync(join(dir, 'chan_service_ms.txt'), String(Date.now() - seenAt));
    }, delayMs);
  }
  setTimeout(tick, 1);
}
tick();
