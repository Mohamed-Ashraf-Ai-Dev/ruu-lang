// No fixture may carry a machine path.
//
// A fixture that hardcodes /tmp/realfont/... measures whatever happens to be there: it is wrong from
// another cwd, wrong from a packaged copy, and wrong the day the tree moves. The fixtures that need a
// reference face carry @@REFACE:<name>@@ and tests/reference-faces.mjs substitutes the path from the
// manifest at run time, so this test is the thing that keeps it that way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));

// An absolute path, as opposed to a fragment appended to a variable ("dir" + "/x.txt") or a URL
// path ("/ok"). These are the roots a fixture would use if it named the machine it runs on.
// /system/fonts is deliberately not here: that is the Android device's own font directory, and a
// fixture naming it is naming the target it is testing, not the machine it happens to run on.
const MACHINE_ROOTS = ['/tmp/', '/usr/', '/home/', '/root/', '/var/', '/opt/', '/mnt/'];
const LITERAL = /"([^"\n]*)"/g;

function fixtures(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) fixtures(p, acc);
    else if (e.endsWith('.ruu')) acc.push(p);
  }
  return acc;
}

test('no .ruu fixture carries a machine path', () => {
  const files = fixtures(join(repo, 'tests'));
  assert.ok(files.length > 100, `expected to scan the fixtures, found ${files.length}`);
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(LITERAL)) {
      const lit = m[1];
      if (MACHINE_ROOTS.some((r) => lit.startsWith(r))) {
        bad.push(`${f.slice(repo.length)}: "${lit}"`);
      }
    }
  }
  assert.deepEqual(bad, [], `fixtures must not name a machine path; use @@REFACE:<name>@@ and let the harness resolve it:\n${bad.join('\n')}`);
});

test('every @@REFACE token names a face the manifest records', () => {
  const known = new Set(JSON.parse(readFileSync(join(repo, 'tests/reference-faces/manifest.json'), 'utf8')).faces.map((f) => f.name));
  const bad = [];
  for (const f of fixtures(join(repo, 'tests'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/@@REFACE:([^@]+)@@/g)) {
      if (!known.has(m[1])) bad.push(`${f.slice(repo.length)}: @@REFACE:${m[1]}@@`);
    }
  }
  assert.deepEqual(bad, [], `unknown reference face in a fixture:\n${bad.join('\n')}`);
});
