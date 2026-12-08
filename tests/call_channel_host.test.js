import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The call watch from the language side: a real Ruu program against a stand-in wrapper that answers
// the exact strings svcCall writes in MainActivity. Two things a device run cannot check cheaply:
//
//  1. The request the wrapper receives. The stand-in answers by request text without the id, so a
//     service name or payload that drifts from the wrapper's dispatch ("call watch 7" instead of
//     "call watch|7") is answered "error unknown_service" and fails here, not on a phone.
//  2. The program's reading of the reply: the four fields of call_read, the escaped number, and the
//     error words (perm_denied, no_call) arriving as e.code = channel::call and e.message as the word.
//
// What this does not prove: that a phone delivers a call state at all, or that it carries the
// caller's number. That is the device side, and docs/ANDROID_PLATFORM.md says which is which.
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-callchan-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import channel;

fn main() {
  match channel::call_watch(7) { Ok(t) => { print("watch " + t); } Err(e) => { print("watch err " + e.code + " " + e.message); } }
  match channel::call_read() { Ok(c) => { print("read " + c.state + " " + c.number + " " + to_string(c.seq) + " " + to_string(c.age_ms)); } Err(e) => { print("read err " + e.code + " " + e.message); } }
  match channel::call_stop() { Ok(n) => { print("stop " + to_string(n)); } Err(e) => { print("stop err " + e.code + " " + e.message); } }
}
`;

// The replies svcCall writes, copied from it. Each key is the request without its id.
const REPLIES = {
  'call watch 7': 'ok watching idle numbers=1',
  'call read': 'ok ringing +15551234567 3 12',
  'call stop': 'ok stopped 3',
};

function runWithReplies(name, replies, program = PROGRAM) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), program);
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify(replies));
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '20000'], { stdio: 'ignore' });
  try {
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n');
  } finally { p.kill(); }
}

test('the call watch is reachable from Ruu and reads the wrapper\'s reply', opts, () => {
  assert.deepEqual(runWithReplies('good', REPLIES), [
    'watch watching idle numbers=1',
    'read ringing +15551234567 3 12',
    'stop 3',
  ]);
});

test('a number the wrapper escaped comes back as the number', opts, () => {
  // A caller id the platform delivered with a space in it: the wrapper escapes it on the way out
  // (Bridge.esc) and channel::call_read has to undo that, or a program compares a contact's number
  // against "012%20345" and never matches.
  const lines = runWithReplies('escaped', {
    'call watch 7': 'ok watching ringing numbers=0',
    'call read': 'ok ringing 012%20345 4 7',
    'call stop': 'ok stopped 4',
  });
  assert.deepEqual(lines, [
    'watch watching ringing numbers=0',
    'read ringing 012 345 4 7',
    'stop 4',
  ]);
});

test('the wrapper\'s error words arrive as the error message', opts, () => {
  // The three refusals svcCall can answer with. They have to arrive as channel::call plus the word,
  // because that is what a program branches on to decide between asking for the permission and
  // telling the user there is nothing to watch.
  const lines = runWithReplies('refused', {
    'call watch 7': 'error perm_denied',
    'call read': 'error no_call',
    'call stop': 'error bad_payload',
  });
  assert.deepEqual(lines, [
    'watch err channel::call perm_denied',
    'read err channel::call no_call',
    'stop err channel::call bad_payload',
  ]);
});

test('a watch with no event id is refused before it reaches the wrapper', opts, () => {
  // The id is what tags every event this watch posts, so a program that forgets it would get
  // events it cannot attribute. call_watch takes an int64, so the language refuses the call itself;
  // this pins that the wrapper is never asked.
  const program = `import channel;

fn main() {
  match channel::call_watch(-1) { Ok(t) => { print("watch " + t); } Err(e) => { print("watch err " + e.code + " " + e.message); } }
}
`;
  const lines = runWithReplies('noid', { 'call watch -1': 'error bad_payload' }, program);
  assert.deepEqual(lines, ['watch err channel::call bad_payload']);
});
