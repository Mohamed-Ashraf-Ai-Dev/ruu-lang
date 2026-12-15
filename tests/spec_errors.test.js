// The specification's refusal table is generated, so it can only be wrong in one way: out of date
// with the compiler or with the advice data. This test is that check, plus the one thing the
// generator cannot see - that every code the error reference lists has a row in the specification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the specification refusal table matches the compiler and the advice data', () => {
  const r = spawnSync(process.execPath, [join(root, 'tools', 'gen-spec-errors.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}\nrun: node tools/gen-spec-errors.mjs`);
});

test('every code in the error reference has a row in the specification', () => {
  const spec = readFileSync(join(root, 'docs', 'SPEC.md'), 'utf8');
  const errors = readFileSync(join(root, 'docs', 'ERRORS.md'), 'utf8');
  const inSpec = new Set([...spec.matchAll(/^\| `(E-[A-Za-z0-9]+)` \|/gm)].map((m) => m[1]));
  const inErrors = new Set([...errors.matchAll(/^#### `(E-[A-Za-z0-9]+)`$/gm)].map((m) => m[1]));
  const missing = [...inErrors].filter((c) => !inSpec.has(c)).sort();
  assert.deepEqual(missing, [], `codes in docs/ERRORS.md with no row in docs/SPEC.md section 14: ${missing.join(', ')}`);
});
