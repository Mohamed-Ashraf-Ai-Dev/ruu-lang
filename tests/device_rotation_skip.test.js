// tools/device-tests-lifecycle.sh has to tell "the app ignored the rotation" apart from "the emulator
// never rotated". Run 47599769263 read the second as the first: two FAILs about a resize that could
// not happen, because `settings put system user_rotation 1` silently did nothing while every
// screenshot stayed 1080x2400 and the platform's config said ROTATION_0.
//
// The decision lives in rotation_stuck(), and these tests take the script's own copy of it. The
// asymmetry is the point: only two reads that agree and are non-empty skip a check. An unreadable
// value proves nothing, so the resize assertions run unguarded rather than being waved through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-lifecycle.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-rotation-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/device-tests-lifecycle.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

function stuck(before, after) {
  const file = join(dir, `t-${Buffer.from(`${before}|${after}`).toString('hex')}.sh`);
  writeFileSync(file, ['set -uo pipefail', extract('rotation_stuck'), `rotation_stuck ${JSON.stringify(before)} ${JSON.stringify(after)} && echo STUCK || echo MOVED`].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return r.stdout.trim();
}

test('two reads that agree mean the display never rotated', () => {
  assert.equal(stuck('ROTATION_0', 'ROTATION_0'), 'STUCK');
  assert.equal(stuck('ROTATION_1', 'ROTATION_1'), 'STUCK');
});

test('a changed read means it did rotate, so the resize checks must run', () => {
  assert.equal(stuck('ROTATION_0', 'ROTATION_1'), 'MOVED');
  assert.equal(stuck('ROTATION_3', 'ROTATION_0'), 'MOVED');
});

test('an unreadable value never skips a check', () => {
  assert.equal(stuck('', ''), 'MOVED');
  assert.equal(stuck('ROTATION_0', ''), 'MOVED');
  assert.equal(stuck('', 'ROTATION_0'), 'MOVED');
});

test('the script actually asks the question, in both halves of the rotation section', () => {
  assert.equal(script.match(/rotation_stuck "\$ROT_START" "\$ROT_NOW"/g)?.length, 2);
  assert.match(script, /^ {2}skip "rotation to landscape: /m);
  assert.match(script, /^ {2}skip "rotation back to portrait: /m);
});

test('the display read comes from the platform config, not from the app', () => {
  const fn = extract('display_rotation');
  assert.match(fn, /dumpsys activity activities/);
  assert.match(fn, /mDisplayRotation=/);
  assert.doesNotMatch(fn, /app_report/);
});
