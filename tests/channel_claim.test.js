// One event stream, two consumers, and neither can consume the other's events.
//
// The defect: touch::poll() called channel::poll(), got the whole stream and dropped every line it
// did not recognise. A program polling touch each frame - most of them - therefore lost its perm,
// share and pick events, and nothing said so. The fix is ownership: a module declares the services
// it delivers, and the shared poll() never returns those lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('touch and the channel each get their own events out of one stream', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-claim-'));
  // A previous activity's log (numbered 5), then this session's events numbered from 1 again, which
  // is what the wrapper does on every activity start.
  writeFileSync(join(d, 'chan_evt.txt'),
    '0 session-start 1000 11\n1 touch down 10 20 0 0\n2 share text hello\n3 ptouch down 1 30 40\n4 pick content://a\n');
  const r = spawnSync(process.execPath,
    [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle/chan_claim.ruu'), '--fs-open', '--cap=env'],
    { encoding: 'utf8', env: { ...process.env, GFX_DIR: d }, timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = r.stdout;
  assert.match(out, /^touch1=1$/m, 'touch took its own event: one pointer-down');
  assert.match(out, /^ptrs1=1$/m, 'and the per-pointer event came with it, from the same stream');
  assert.match(out, /^poll1=\[2 share text hello\n4 pick content:\/\/a\]$/m,
    'the channel got share and pick, and no touch line');
  assert.match(out, /^touch2=0$/m, 'and touch was not left with the channel\'s lines either');
  assert.match(out, /^poll2=\[\]$/m, 'both consumers drained the stream between them, losing nothing');
});
