import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, appendFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shimKey, SHIM_HEADERS } from './_shim.js';

// THE SHIM'S CACHE KEY MUST COVER THE HEADER, AND THIS IS THE CASE THAT SAYS SO.
//
// On 25 Dec the coverage change edited compiler/backend/fbrow/blend_row.h and the key was taken from
// fb/shim_env.c alone, so every test that links the shim kept a cached object built from the OLD
// header and measured the tree before the change. It fails in the safe direction - the tree looks
// unchanged rather than broken - which is why it survived: a lane concludes its change did nothing
// instead of concluding its instrument is stale.
//
// The fix is one line; this is the line that keeps it. A header-only change must move the key, and a
// tree with nothing changed must not.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function copyTree() {
  const t = mkdtempSync(join(tmpdir(), 'ruu-shimkey-'));
  mkdirSync(join(t, 'fb'), { recursive: true });
  cpSync(join(root, 'fb', 'shim_env.c'), join(t, 'fb', 'shim_env.c'));
  for (const rel of SHIM_HEADERS) {
    mkdirSync(join(t, dirname(rel)), { recursive: true });
    cpSync(join(root, rel), join(t, rel));
  }
  return t;
}

test('a header change moves the shim cache key even when the .c does not', () => {
  const t = copyTree();
  const before = shimKey(t);
  assert.equal(shimKey(t), before, 'the same tree gives the same key');
  appendFileSync(join(t, SHIM_HEADERS[0]), '\n/* one comment is enough to change the object */\n');
  const after = shimKey(t);
  assert.notEqual(after, before,
    'the key must move when the header moves: the object compiled from this tree would differ, and a key that did not move would serve the old object to every test that links it. If you just added an #include to fb/shim_env.c, add that header to SHIM_HEADERS in tests/_shim.js - the key covers the files named there, and a header that is included but not named is a header whose edits nothing notices');
});

test('a .c change still moves the key, so the fix did not trade one blind spot for another', () => {
  const t = copyTree();
  const before = shimKey(t);
  appendFileSync(join(t, 'fb', 'shim_env.c'), '\n/* the .c is still in the key */\n');
  assert.notEqual(shimKey(t), before, 'the key must move when the .c moves');
});

test('the key names the header it covers, so a new include cannot be forgotten silently', () => {
  assert.ok(SHIM_HEADERS.includes('compiler/backend/fbrow/blend_row.h'),
    'blend_row.h is the header the coverage change edits; if it leaves this list the defect is back. Adding a header here is cheap; leaving one out costs a lane an hour of believing its change did nothing');
});
