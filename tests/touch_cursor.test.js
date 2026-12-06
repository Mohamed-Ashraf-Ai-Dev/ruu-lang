import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// A program can start while a finger is already on the screen: the wrapper restarts it on a
// rotation, and a user who taps the icon and keeps moving is touching before the first frame. The
// event cursor used to skip everything already in the file on the first poll, so that program never
// saw the down and could only ever read an up for a pointer it never knew was down - one pointer
// event, a count of zero, which is what a device run reported. These tests start the program into a
// gesture and check the pointer state is right from the first frame, and that history is not
// re-delivered as news.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-touchcursor-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = (hist, next) => `import touch;
import channel;

fn show(tag: string) {
  let evs = touch::poll();
  let ps = touch::pointers();
  print(tag + " events=" + to_string(evs.len() as int64) + " pointers=" + to_string(ps.len() as int64) + " count=" + to_string(touch::count()));
}

fn main() {
  let d = os::env("GFX_DIR") ?? "";
  fs::write_text(d + "/chan_evt.txt", "${hist}");
  show("first_frame");
  fs::write_text(d + "/chan_evt.txt", "${hist}${next}");
  show("next_frame");
}
`;

function runSource(name, source) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), source);
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n');
}

function run(name, hist, next) {
  return runSource(name, program(hist, next));
}

test('a program started mid-gesture knows the finger is already down, and is not handed the history', opts, () => {
  const lines = run('mid',
    '1 ptouch down 0 100 200\\n2 ptouch move 0 140 220\\n',
    '3 ptouch up 0 300 400\\n');
  assert.deepEqual(lines, [
    'first_frame events=0 pointers=0 count=1',
    'next_frame events=0 pointers=1 count=0',
  ]);
});

test('a gesture that finished before the program started leaves no finger down and no phantom event', opts, () => {
  const lines = run('done',
    '1 ptouch down 0 100 200\\n2 ptouch move 0 140 220\\n3 ptouch up 0 300 400\\n',
    '4 ptouch down 0 100 200\\n');
  assert.deepEqual(lines, [
    'first_frame events=0 pointers=0 count=0',
    'next_frame events=0 pointers=1 count=1',
  ]);
});

// The wrapper creates chan_evt.txt with its first event, so on a fresh install a program looks for
// a file that does not exist yet. The first successful read then held the whole file as a previous
// session's log and baselined the session's first event away - the down of the first gesture - so
// every move and the up arrived and touch::count() still answered 0 for the whole gesture. Run
// 47621934182's lifecycle lane reported exactly that: eight "pointer-events=3 count=0" lines and
// "FAIL: touch::count() never reported 1", on a stream whose own first line was "1 ptouch down 0".
test('a program that looked before the event file existed still sees the first event of the session', opts, () => {
  const lines = runSource('nofile', `import touch;
import channel;

fn show(tag: string) {
  let evs = touch::poll();
  let ps = touch::pointers();
  print(tag + " events=" + to_string(evs.len() as int64) + " pointers=" + to_string(ps.len() as int64) + " count=" + to_string(touch::count()));
}

fn main() {
  let d = os::env("GFX_DIR") ?? "";
  show("no_file");
  fs::write_text(d + "/chan_evt.txt", "1 ptouch down 0 200 672\\n2 touch down 200 672\\n3 ptouch move 0 213 672\\n");
  show("first");
  fs::write_text(d + "/chan_evt.txt", "1 ptouch down 0 200 672\\n2 touch down 200 672\\n3 ptouch move 0 213 672\\n4 ptouch move 0 234 672\\n5 ptouch up 0 600 672\\n");
  show("after_up");
}
`);
  assert.deepEqual(lines, [
    'no_file events=0 pointers=0 count=0',
    'first events=1 pointers=2 count=1',
    'after_up events=0 pointers=2 count=0',
  ]);
});
