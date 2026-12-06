// A stand-in for the wrapper that answers each request with a canned reply, so a test can pin the
// exact reply shapes the wrapper produces without a device.
//
//   node tests/fixtures/chan_reply_map.mjs <dir> <mapJsonFile> [lifetimeMs]
//
// The map is keyed by the request without its id ("back_take on") and the value is the reply
// without its id ("ok on"). A value may be an array, in which case the replies are handed out in
// order and the last one repeats: a permission asked twice answers differently the second time
// (denied, then denied_permanently), and a fake that could only say one thing could not model that.
// A request with no entry is answered "error unknown_service", which is what the real wrapper does,
// so a missing entry shows up as a failure instead of a silent pass.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const mapFile = process.argv[3];
const lifetimeMs = Number(process.argv[4] ?? 10000);
const map = JSON.parse(readFileSync(mapFile, 'utf8'));
const taken = new Map();
const req = join(dir, 'chan_req.txt');
const resp = join(dir, 'chan_resp.txt');
const tmp = join(dir, 'chan_resp.tmp');
const until = Date.now() + lifetimeMs;
writeFileSync(join(dir, 'chan_ready.txt'), '1');
let last = null;

function tick() {
  if (Date.now() > until) process.exit(0);
  let text = null;
  try { text = readFileSync(req, 'utf8').trim(); } catch { /* not written yet */ }
  if (text && text !== last) {
    last = text;
    const sp = text.indexOf(' ');
    const id = sp < 0 ? text : text.slice(0, sp);
    const key = sp < 0 ? '' : text.slice(sp + 1);
    let reply = 'error unknown_service';
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      const v = map[key];
      if (Array.isArray(v)) {
        const n = taken.get(key) ?? 0;
        reply = v[Math.min(n, v.length - 1)];
        taken.set(key, n + 1);
      } else {
        reply = v;
      }
    }
    writeFileSync(tmp, `${id} ${reply}`);
    renameSync(tmp, resp);
  }
  setTimeout(tick, 1);
}
tick();
