// The emulator app stage can fail a run on a line the app prints, instead of only on a picture that
// looks plausible. This tests the checker, not the emulator: a gate whose own checker is untested is
// the shape of defect this repository keeps finding - a condition narrower than its claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('../tools/app_expect.py', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-app-expect-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PATTERN = 'labelwidth glyphs=[0-9]+ width=[0-9]+ one=[0-9]+ ok=(true|false)';
let n = 0;
function run(log, pattern = PATTERN) {
  const path = join(dir, `log-${n++}.txt`);
  writeFileSync(path, log);
  return spawnSync('python3', [script, path, pattern], { encoding: 'utf8' });
}

test('a required line that is present and correct passes, and is quoted back', () => {
  const r = run('kitface ok=true chain=roboto+noto\nlabelwidth glyphs=13 width=56576 one=4352 ok=true\n');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /labelwidth glyphs=13 width=56576 one=4352 ok=true/);
});

test('a required line that says ok=false fails, and the line is quoted', () => {
  const r = run('labelwidth glyphs=5 width=21760 one=4352 ok=false\n');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /said it is wrong/);
  assert.match(r.stdout, /glyphs=5 width=21760 one=4352 ok=false/, 'the failure must show the number the app printed, not just that it was wrong');
});

test('a missing line fails and quotes what the app did print', () => {
  const r = run('kitface ok=true chain=roboto face=Roboto px=16\nrender done\n');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no line matched/);
  assert.match(r.stdout, /kitface ok=true chain=roboto face=Roboto px=16/, 'the failure must quote the log it saw, so glyphs=5 and "printed nothing" are distinguishable');
  assert.match(r.stdout, /render done/);
});

test('the last matching line wins, so a later correction is not shadowed by an earlier print', () => {
  const r = run('labelwidth glyphs=5 width=21760 one=4352 ok=false\nlabelwidth glyphs=13 width=56576 one=4352 ok=true\n');
  assert.equal(r.status, 0, r.stdout);
});

test('an empty log fails rather than passing on nothing', () => {
  const r = run('');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no line matched/);
});

test('a pattern that is not a regex is refused, not silently matched', () => {
  const r = run('anything\n', 'labelwidth (');
  assert.equal(r.status, 2);
  assert.match(r.stdout, /not a valid regex/);
});
