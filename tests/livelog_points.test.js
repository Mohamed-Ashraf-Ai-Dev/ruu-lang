// tools/leak/points.mjs reads the three points a closure's drop has to be judged at - created,
// called, dropped - out of a livelog.c event log. It is the reader behind the closure fixtures, so
// its controls are here rather than in the fixtures: a log whose environment is freed must report a
// drop, and a log whose environment is never freed must report none rather than a number that would
// read like one.
//
// The logs are synthetic on purpose. What is being tested is the reading, not the compiler: a real
// run needs a build, and a reader that only works on today's build is not a reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const reader = join(root, 'tools/leak/points.mjs');

// kind, usable bytes, live blocks, live bytes - the shape livelog.c writes.
const log = (lines) => lines.map((l) => l.join(' ')).join('\n') + '\n';

function read(lines, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-points-'));
  const file = join(dir, 'events.log');
  writeFileSync(file, log(lines));
  const r = spawnSync(process.execPath, [reader, file, ...args, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// A closure with a 56-byte environment and a 1032-byte captured buffer, dropped at a return, then
// unrelated work. The environment is allocated at live 7 and freed at live 6; the buffer goes last.
// The unrelated allocation after the drop is what makes this log able to catch an exit-total reader:
// the drop point is 4 blocks and the end of the log is 5.
const dropped = [
  ['C', 296, 1, 296],
  ['M', 24, 2, 320],
  ['M', 24, 3, 344],
  ['M', 24, 4, 368],
  ['M', 1032, 5, 1400],
  ['M', 24, 6, 1424],
  ['M', 56, 7, 1480],
  ['F', 56, 6, 1424],
  ['F', 24, 5, 1400],
  ['F', 1032, 4, 368],
  ['M', 264, 5, 632],
];

test('the reader places the create, call and drop points on a log where the closure is freed', () => {
  assert.ok(existsSync(reader), `missing ${reader}`);
  const p = read(dropped, '--env', '56', '--buffer', '1032');
  assert.equal(p.envAllocations, 1);
  assert.equal(p.envFrees, 1);
  assert.deepEqual(p.create, { blocks: 7, bytes: 1480 }, 'create is the environment allocation');
  assert.deepEqual(p.call, { blocks: 7, bytes: 1480 }, 'call is the state just before the environment is freed');
  assert.deepEqual(p.drop, { blocks: 4, bytes: 368 }, 'drop is after the captured buffer is freed');
  assert.deepEqual(p.end, { blocks: 5, bytes: 632 }, 'the end is not the drop: work happened after it');
  assert.equal(p.bufferAllocations, 1);
  assert.equal(p.bufferFrees, 1);
});

test('the reader reports no drop, rather than a number, when the environment is never freed', () => {
  const leaked = dropped.filter(([kind, bytes]) => !(kind === 'F' && (bytes === 56 || bytes === 1032 || bytes === 24)));
  const p = read(leaked, '--env', '56', '--buffer', '1032');
  assert.equal(p.envAllocations, 1);
  assert.equal(p.envFrees, 0);
  assert.equal(p.call, null, 'there is no call point to report without a free');
  assert.equal(p.drop, null, 'a closure that is never freed has no drop point');
  assert.equal(p.bufferFrees, 0, 'the captured buffer never came back');
  // The counts on each line are what the shim recorded, so a log with its frees removed keeps the
  // numbers it had: the reader must report them, not recompute a story from the lines it kept.
  assert.deepEqual(p.end, { blocks: 5, bytes: 632 }, 'the environment is still counted at the end, not subtracted');
});
