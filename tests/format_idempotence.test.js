// Acceptance sweep for `ruu fmt`: over every .ruu file in examples/ and
// compiler/stdruu/,
//   1. idempotence: fmt(fmt(x)) === fmt(x),
//   2. meaning kept: the formatted text yields the same checker error count as the
//      original (the formatter only moves whitespace, so diagnostics must not change).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { format } from '../compiler/format/formatter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const ruuFiles = (dir) => {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...ruuFiles(path));
    else if (name.endsWith('.ruu')) out.push(path);
  }
  return out.sort();
};

const roots = ['examples', join('compiler', 'stdruu')];
const files = roots.flatMap((root) => ruuFiles(join(process.cwd(), root)));

test('fmt corpus sweep is non-empty', () => {
  assert.ok(files.length > 100, `expected over 100 corpus files, found ${files.length}`);
});

test('fmt is idempotent over the whole corpus', () => {
  const bad = [];
  for (const path of files) {
    const src = readFileSync(path, 'utf8');
    const once = format(src);
    if (format(once) !== once) bad.push(path);
  }
  assert.deepEqual(bad, []);
});

test('fmt never changes checker diagnostics over the corpus', () => {
  const bad = [];
  for (const path of files) {
    const src = readFileSync(path, 'utf8');
    const errors = (text) => checkSource(text).diagnostics.filter((d) => d.severity === 'error').length;
    const before = errors(src);
    const after = errors(format(src));
    if (before !== after) bad.push(`${path}: ${before} errors before, ${after} after`);
  }
  assert.deepEqual(bad, []);
});
