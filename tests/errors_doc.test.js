// docs/ERRORS.md is generated from the compiler's own source by tools/gen-errors.mjs, and this
// test is what keeps it generated: a code added, a message reworded or a code removed without
// regenerating the page fails here instead of shipping a reference that describes a compiler
// that no longer exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('docs/ERRORS.md matches the compiler it describes', () => {
  const r = spawnSync(process.execPath, [join(root, 'tools', 'gen-errors.mjs'), '--check'], { encoding: 'utf8', cwd: root });
  assert.equal(r.status, 0, `${r.stderr}${r.stdout}`);
  assert.match(r.stdout, /matches the compiler: \d+ codes, \d+ trap kinds/);
});
