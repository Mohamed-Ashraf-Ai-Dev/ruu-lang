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
// HOST paths: the machine the test happens to run on. These are forbidden outright.
const HOST_ROOTS = ['/tmp/', '/usr/', '/home/', '/root/', '/var/', '/opt/', '/mnt/'];

// DEVICE paths: the target the fixture tests. A fixture naming one is naming Android's own file
// system, which is legitimate - but only in a fixture a device lane reaches, and only if adding one
// is visible rather than silent. So they are enumerated below and the enumeration is asserted: the
// next fixture that names a device path changes that list, and changing it is a diff a reviewer sees.
const DEVICE_ROOTS = ['/system/', '/data/'];
const KNOWN_DEVICE_PATHS = ['tests/fontprobe/probe.ruu: "/system/fonts"'];
const LITERAL = /"([^"\n]*)"/g;

function fixtures(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) fixtures(p, acc);
    else if (e.endsWith('.ruu')) acc.push(p);
  }
  return acc;
}

test('no .ruu fixture names a host path', () => {
  const files = fixtures(join(repo, 'tests'));
  assert.ok(files.length > 100, `expected to scan the fixtures, found ${files.length}`);
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(LITERAL)) {
      const lit = m[1];
      if (HOST_ROOTS.some((r) => lit.startsWith(r))) {
        bad.push(`${f.slice(repo.length)}: "${lit}"`);
      }
    }
  }
  assert.deepEqual(bad, [], `fixtures must not name a host path; use @@REFACE:<name>@@ and let the harness resolve it:\n${bad.join('\n')}`);
});

test('the fixtures that name a device path are exactly the known ones', () => {
  const seen = [];
  for (const f of fixtures(join(repo, 'tests'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(LITERAL)) {
      const lit = m[1];
      if (DEVICE_ROOTS.some((r) => lit.startsWith(r))) seen.push(`${f.slice(repo.length)}: "${lit}"`);
    }
  }
  // A device path in a fixture is legitimate, and a new one is a decision: this list is the place
  // that decision is recorded, so it shows up in the diff instead of arriving silently.
  assert.deepEqual(seen, KNOWN_DEVICE_PATHS, 'a fixture names a device path that is not on the known list');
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
