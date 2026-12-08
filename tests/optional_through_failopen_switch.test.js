// A type position the checker's switch has no case for used to be skipped in silence. Once the switch
// stops instead of skipping, every type the checker can meet has to be one it has been taught to look
// inside - and an optional type is one it had never been taught. The program below was the first thing
// the loud switch found: it stopped compiling on the standard library, on a `?` in a signature.
//
// The test is named for the behaviour, not for the fix: an optional type reached through a fail-open
// switch still compiles. It does not assert how the walk handles the optional - the fuller case, with
// the diagnostic that proves the inner type is looked at, lands later in the chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');

const check = (args) => spawnSync(process.execPath, [ruu, ...args], { cwd: root, encoding: 'utf8' });

test('an optional type reached through a fail-open switch still compiles', () => {
  const r = check(['check', 'examples/lib/text_vecs.ruu']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
});
