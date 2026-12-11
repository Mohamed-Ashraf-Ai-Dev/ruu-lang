// The leak check's text report makes two claims that no assertion held until this file: the peak
// columns name the iteration count each one came from, and a row the pair cannot resolve prints no
// number at all. Both are claims about output a reader quotes, so both are read here rather than
// trusted. n=1000 is chosen because the claims are about the report's shape and not about a rate:
// at that count the readings are page noise and several rows read over the bar, which is why this
// test asserts nothing about pass or fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the leak report names its iteration counts and prints no number it cannot resolve', { skip: !zig, timeout: 300000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--backend=llvm', '--n=1000'], { encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  // The header, not a note elsewhere: the count has to be in the column it belongs to.
  assert.match(out, /peak\(1000\)\s+peak\(2000\)/, `the header must name both iteration counts, and it reads:\n${out.split('\n').slice(0, 24).join('\n')}`);
  const rows = out.split('\n').filter((l) => /^llvm\s+\S+\s+(freed|leaks)\s/.test(l));
  assert.ok(rows.length >= 10, `expected the llvm rows to be present, found ${rows.length}`);
  const unresolved = rows.filter((l) => l.includes('not resolvable'));
  // A rule that no row exercises is a green that measures nothing, so at least one row must be in
  // the unresolvable state for the assertion below to mean anything.
  assert.ok(unresolved.length > 0, `no row was unresolvable, so the no-number rule was not exercised:\n${rows.join('\n')}`);
  for (const line of unresolved) {
    const cols = line.split(/\s{2,}/);
    const figure = cols[cols.length - 2].trim();
    assert.equal(figure, '-', `an unresolvable row printed a number instead of saying it cannot resolve: ${line}`);
  }
});
