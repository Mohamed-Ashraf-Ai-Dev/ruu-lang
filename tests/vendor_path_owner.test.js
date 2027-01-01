// A vendor include or shim path has one owner: the build script that passes it to the compiler.
//
// The class this closes is the one that cost a night: a check that exists to catch a moved path, with
// the path written into the check. When the per-library shim headers were folded into one shared
// bionic set, three hand-written test readers still pointed at vendor/<name>/shim and nothing said so.
// A list of vendor directories would have to be updated when a tenth is added; "derive the path from
// the build.sh that names it" does not, because the build script is already the thing that has to be
// right for the library to compile at all.
//
// Two directions:
//   - every vendor shim or include directory in the tree is named by some build script, so a reader
//     can derive it rather than write it down;
//   - no test file writes one of those paths as a literal, outside a comment. A hit is a second owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { includeDirsNamedByBuildScripts, vendorRoot, bionicIncludeDir } from './_vendor_paths.js';

const ROOT = new URL('..', import.meta.url).pathname;

// Strip comments so a path named in prose - which is how a test explains what moved - is not a hit.
// The strings in code are what a test actually reads files through.
function codeOnly(src) {
  let out = '';
  let i = 0;
  let mode = 'code';
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
      if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
      if (c === "'" || c === '"' || c === '`') { mode = c; out += c; i += 1; continue; }
      out += c; i += 1; continue;
    }
    if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c; } i += 1; continue; }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i += 2; continue; } i += 1; continue; }
    // inside a string: keep it, the regex looks for paths in strings on purpose
    if (c === '\\') { out += c + (n ?? ''); i += 2; continue; }
    if (c === mode) { mode = 'code'; out += c; i += 1; continue; }
    out += c; i += 1;
  }
  return out;
}

function testFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { out.push(...testFiles(p)); continue; }
    if (/\.(test\.)?js$/.test(name)) out.push(p);
  }
  return out;
}

test('the shared bionic header set is found through the build scripts that name it', () => {
  const { dir, namedBy } = bionicIncludeDir(ROOT);
  assert.ok(dir.endsWith(join('vendor', 'bionic', 'include')), `derived ${dir}`);
  assert.ok(namedBy.length >= 2,
    `expected the shared set to be named by more than one build script, found ${namedBy.length}: ${namedBy.join(', ')}. ` +
    'If it really is named by one, this test is wrong and the set is not shared.');
  for (const script of namedBy) assert.ok(existsSync(script), `a build script that named the set is gone: ${script}`);
});

test('every vendor shim or include directory is named by a build script, so a reader can derive it', () => {
  const named = includeDirsNamedByBuildScripts(ROOT);
  const namedDirs = new Set([...named.keys()]);
  const unowned = [];
  for (const name of readdirSync(vendorRoot(ROOT))) {
    for (const sub of ['shim', 'include']) {
      const dir = join(vendorRoot(ROOT), name, sub);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      if (!namedDirs.has(dir)) unowned.push(`${name}/${sub}`);
    }
  }
  assert.deepEqual(unowned, [],
    `these vendor directories are not named by any build script, so a test cannot derive them: ${unowned.join(', ')}. ` +
    'Either the build script lost its -I/-isystem line or the directory is dead.');
});

test('no test file writes a vendor shim or include path as a literal', () => {
  const hits = [];
  for (const file of testFiles(join(ROOT, 'tests'))) {
    const rel = file.slice(ROOT.length);
    if (rel.endsWith('_vendor_paths.js')) continue; // the one place the paths are derived
    const src = codeOnly(readFileSync(file, 'utf8'));
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      // A hit counts when the line is doing something with the path - joining it, reading through it,
      // passing it to a child. A path named inside a sentence is prose, and prose explaining what moved
      // is how these tests say why they exist.
      if (!/(join|resolve|readFileSync|readdirSync|existsSync|statSync|spawnSync|execFileSync)\(/.test(lines[i])) continue;
      for (const m of lines[i].matchAll(/vendor\/[A-Za-z0-9_.-]+\/(shim|include)/g)) {
        hits.push(`${rel}:${i + 1} ${m[0]}`);
      }
    }
  }
  assert.deepEqual(hits, [],
    'these test files name a vendor include or shim path themselves instead of deriving it from the build script that owns it:\n' +
    hits.join('\n') +
    '\nUse tests/_vendor_paths.js (bionicIncludeDir / includeDirsNamedByBuildScripts).');
});
