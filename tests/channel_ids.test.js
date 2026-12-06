import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// Every channel request carries an id, the wrapper echoes it back, and channel::call accepts a reply
// only when its id is the one it sent. The id used to be the clock alone, which is not unique: a
// device run set the clipboard and read it back, and the read returned the setter's answer,
// "ok set", because both requests were written inside the same millisecond and the second call
// matched the first call's reply. The same mistake makes any two adjacent calls lie, and it lies in
// the worst way - it looks like a working feature.
//
// Two checks here: the property that matters (two ids from one clock reading differ) which is pure
// and deterministic, and the device's own sequence against a stand-in wrapper whose read returns
// something different from what was set, so a read that echoes the setter fails immediately.
//
// Keep both, and do not delete the property test as redundant with the end-to-end one. The
// end-to-end test PASSES on the old code, because the stand-in's own latency puts the two calls in
// different milliseconds; the property test is the only one of the two that fails, and it fails
// loudly - 494 duplicate ids out of 500 - when the id goes back to the clock alone.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-chanids-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function build(name, program) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), program);
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  return d;
}

test('two ids from the same clock reading are different ids', opts, () => {
  const d = build('ids', `import channel;

fn main() {
  let a = channel::id_from(1754000000000, 1);
  let b = channel::id_from(1754000000000, 2);
  var verdict = "differ";
  if a == b { verdict = "SAME"; }
  print("same_clock " + verdict + " " + a + " " + b);
  // The real clock, in a tight loop: an id that is only the clock repeats here, and the wrapper's
  // echo then cannot tell one request's answer from another's.
  var all = "|";
  var dups: int64 = 0;
  var i: int64 = 0;
  while i < 500 {
    let id = channel::next_id();
    if string::contains(all, "|" + id + "|") { dups = dups + 1; }
    all = all + id + "|";
    i = i + 1;
  }
  print("loop dups " + to_string(dups));
}
`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim().split('\n');
  assert.match(out[0], /^same_clock differ 1754000000000\.1 1754000000000\.2$/, out[0]);
  assert.equal(out[1], 'loop dups 0', 'two calls in the same millisecond must still get different ids');
});

test('a clipboard read returns the clipboard, not the setter\'s answer', opts, () => {
  // The stand-in answers the set with "stored-elsewhere" - deliberately not the text that was set -
  // and the read with the text. A read that comes back as "stored-elsewhere" is the setter's answer
  // read twice, which is what the device did.
  const replies = {
    'clipset ruu-clipboard-roundtrip': 'ok stored-elsewhere',
    'clipget': 'ok ruu-clipboard-roundtrip',
  };
  const d = build('clip', `import channel;

fn main() {
  match channel::clipboard_set("ruu-clipboard-roundtrip") {
    Ok(v1) => {
      print("set " + v1);
      match channel::clipboard_get() {
        Ok(v2) => { print("get " + v2); }
        Err(e) => { print("get err " + e.message); }
      }
    }
    Err(e) => { print("set err " + e.message); }
  }
}
`);
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify(replies));
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '20000'], { stdio: 'ignore' });
  try {
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.trim().split('\n');
    assert.equal(out[0], 'set stored-elsewhere', out.join(' | '));
    assert.equal(out[1], 'get ruu-clipboard-roundtrip',
      'the read must be the answer to the read: the setter\'s reply means the id was not unique');
  } finally { p.kill(); }
});
