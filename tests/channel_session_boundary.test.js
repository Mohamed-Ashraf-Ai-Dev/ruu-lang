// What a program is allowed to see when it starts, and what it must never see again.
//
// The wrapper writes one marker line at each activity start - "0 session-start <epoch> <pid>" - and
// truncates the file in the same atomic write, so the marker and the truncation cannot be seen apart.
// The reader delivers everything after the last marker it finds, which includes events written before
// the program's first read: a gesture that began while the app was starting is still the app's
// gesture, and a program that never sees the down has no pointer at all. A file with content and no
// marker at all belongs to no known session, so none of it is delivered, and one line says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARK = '0 session-start 1700000000 4242\n';

function run(program, content) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-session-'));
  writeFileSync(join(d, 'chan_evt.txt'), content);
  const r = spawnSync(process.execPath,
    [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle', program), '--fs-open', '--cap=env'],
    { encoding: 'utf8', env: { ...process.env, GFX_DIR: d }, timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return { out: r.stdout, dir: d };
}

test('one event written before the first read is delivered, once, in order', () => {
  const { out } = run('chan_session.ruu', MARK + '1 ptouch down 0 200 672\n');
  assert.match(out, /^pointers=1$/m, 'the pre-read event reached the program');
  assert.match(out, /^count=1$/m, 'and it is one pointer, not none');
  assert.match(out, /^second=\[\]$/m, 'and it is not delivered twice');
});

test('five events written before the first read are delivered in order, once each', () => {
  const { out } = run('chan_session.ruu',
    MARK + '1 ptouch down 0 200 672\n3 ptouch move 0 210 672\n5 ptouch move 0 220 672\n'
    + '7 ptouch move 0 230 672\n9 ptouch move 0 240 672\n');
  assert.match(out, /^pointers=5$/m, 'all five arrived, in the order the wrapper wrote them');
  assert.match(out, /^count=1$/m, 'and the down was absorbed once: idx_of makes the second feed a position update');
  assert.match(out, /^second=\[\]$/m);
});

test('a stale session behind a newer marker is not delivered at all', () => {
  const { out } = run('chan_session_claim.ruu',
    MARK + '38 share text/plain old\n39 pick image/png\n'
    + '0 session-start 1700000001 4242\n1 share text/plain new\n');
  assert.match(out, /^first=\[1 share text\/plain new\]$/m,
    'only the events after the last marker, and none of the previous session');
  assert.match(out, /^second=\[\]$/m);
});

test('a marker-only file delivers nothing', () => {
  const { out } = run('chan_session_claim.ruu', MARK);
  assert.match(out, /^first=\[\]$/m);
  assert.match(out, /^second=\[\]$/m);
});

test('an unmarked log with content delivers nothing and says so once', () => {
  const { out, dir } = run('chan_session_claim.ruu', '38 share text/plain old\n41 pick image/png\n');
  assert.match(out, /^first=\[\]$/m, 'a log that belongs to no known session is not delivered');
  const log = readFileSync(join(dir, 'crashlog.txt'), 'utf8');
  const hits = log.split('\n').filter((l) => l.includes('no session-start marker'));
  assert.equal(hits.length, 1, `one diagnostic line, not one per poll: ${JSON.stringify(log)}`);
});
