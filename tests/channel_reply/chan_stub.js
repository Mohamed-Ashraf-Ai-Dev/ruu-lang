// A stand-in for the wrapper's channel: it answers the two services this test is about with the exact
// replies MainActivity writes, so the module's parsing is measured without a phone.
//
//   node tests/channel_reply/chan_stub.js <app-dir>
//
// MainActivity writes "<id> ok <rest>" and channel.ruu's call() hands back <rest>. For the widget
// <rest> is a bare count ("3"); for contacts it is "found <n>" and the rows are in contacts.txt.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node chan_stub.js <app-dir>'); process.exit(2); }
const req = join(dir, 'chan_req.txt');
const resp = join(dir, 'chan_resp.txt');

function atomic(name, text) {
  const tmp = join(dir, `.${name}.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, join(dir, name));
}

let seen = '';
setInterval(() => {
  if (!existsSync(req)) return;
  const line = readFileSync(req, 'utf8').trim();
  if (line === seen || line.length === 0) return;
  seen = line;
  const parts = line.split(' ');
  const id = parts[0];
  const svc = parts[1];
  const payload = parts.slice(2).join(' ').trim();
  if (svc === 'widget') {
    if (payload === 'state') { atomic('chan_resp.txt', `${id} ok 2`); return; }
    if (payload.startsWith('set')) { atomic('chan_resp.txt', `${id} ok 3`); return; }
    atomic('chan_resp.txt', `${id} error bad_op widget`);
    return;
  }
  if (svc === 'contacts') {
    if (!payload.startsWith('find')) { atomic('chan_resp.txt', `${id} error bad_payload`); return; }
    // The wrapper writes the rows first, then answers: the module reads the file the reply names.
    atomic('contacts.txt', '1\nruu-probe|+201000000001\n');
    atomic('chan_resp.txt', `${id} ok found 1`);
    return;
  }
  atomic('chan_resp.txt', `${id} error unknown_service ${svc}`);
}, 15);
