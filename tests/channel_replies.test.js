import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The wrapper's replies and the language's reading of them have to agree on the shape, and a
// device run is a bad place to discover they do not. A build answered "ok on" and the program
// reported "unexpected back_take reply: on", because channel::call already strips the "ok " and
// the check was looking for the word "ok" in what was left. The same mistake made every accepted
// work_enqueue, work_periodic and work_cancel fail. These tests answer with the exact strings the
// wrapper writes (see MainActivity's handlers and Work.java) and check the language's verdict.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-chanreply-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import channel;

fn show(name: string, r: Result<bool>) {
  match r {
    Ok(b) => {
      var s = "false";
      if b { s = "true"; }
      print(name + " ok " + s);
    }
    Err(e) => { print(name + " err " + e.code + " " + e.message); }
  }
}

fn main() {
  show("back_on", channel::back_take(true));
  show("back_off", channel::back_take(false));
  show("work_enqueue", channel::work_enqueue("job1", 1000));
  show("work_periodic", channel::work_periodic("run", 15));
  show("work_cancel", channel::work_cancel("job1"));
}
`;

// The replies the wrapper actually writes, taken from its handlers: back_take answers the state,
// work_enqueue and work_cancel answer "ok" alone, work_periodic answers "<name> <minutes>m".
const GOOD = {
  'back_take on': 'ok on',
  'back_take off': 'ok off',
  'work_enqueue job1|1000': 'ok',
  'work_periodic run|15': 'ok run 15m',
  'work_cancel job1': 'ok',
};

function runWithReplies(name, replies) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), PROGRAM);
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

test('the language reads the wrapper\'s real reply shapes as success', opts, () => {
  const lines = runWithReplies('good', GOOD);
  assert.deepEqual(lines, [
    'back_on ok true',
    'back_off ok true',
    'work_enqueue ok true',
    'work_periodic ok true',
    'work_cancel ok true',
  ]);
});

test('a reply that does not carry the state it asked for is an error, not a success', opts, () => {
  const lines = runWithReplies('bad', { ...GOOD, 'back_take on': 'ok yes', 'work_periodic run|15': 'ok' });
  assert.equal(lines[0], 'back_on err channel::protocol unexpected back_take reply: yes');
  assert.equal(lines[1], 'back_off ok true');
  assert.equal(lines[3], 'work_periodic err channel::work the wrapper accepted the job but did not say the period');
});
