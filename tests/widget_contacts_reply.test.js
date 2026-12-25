// The reply shapes channel::widget_set, widget_state and contacts_find parse, against a stand-in that
// answers exactly what MainActivity answers.
//
// This is the test the device run should have had in front of it: on a device, widget_set answered
// "unexpected widget reply: 0" - a wrapper reply that was correct, read one level too deep, because
// call() already strips "<id> ok " and the module still looked for an "ok" word. The same class of
// mistake is invisible on a host until something drives the parse, so this drives it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const here = new URL('.', import.meta.url).pathname;
const ruu = join(here, '..', 'bin', 'ruu.js');
const stub = join(here, 'channel_reply', 'chan_stub.js');
const probe = join(here, 'channel_reply', 'probe.ruu');

function run() {
  return new Promise((res) => {
    const d = mkdtempSync(join(tmpdir(), 'ruu-chan-'));
    const w = spawn('node', [stub, d]);
    let out = '';
    setTimeout(() => {
      const p = spawn('node', [ruu, 'run', probe, '--cap=env', '--fs-open'], { env: { ...process.env, GFX_DIR: d } });
      p.stdout.on('data', (x) => { out += x; });
      p.stderr.on('data', (x) => { out += x; });
      p.on('close', () => { w.kill(); res({ out, dir: d }); });
      setTimeout(() => { p.kill(); w.kill(); res({ out, dir: d }); }, 15000);
    }, 400);
  });
}

test('the widget count and the contacts rows parse from the replies the wrapper writes', async () => {
  const { out, dir } = await run();
  assert.match(out, /set=3/, out);
  assert.match(out, /state=2/, out);
  assert.match(out, /found=1/, out);
  assert.match(out, /row=ruu-probe\|%2B201000000001|row=ruu-probe\|\+201000000001/, out);
  assert.doesNotMatch(out, /protocol/, out);
  rmSync(dir, { recursive: true, force: true });
});
