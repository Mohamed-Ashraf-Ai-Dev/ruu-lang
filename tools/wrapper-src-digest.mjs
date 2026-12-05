#!/usr/bin/env node
// The wrapper's Java sources, reduced to one hash, so a dex can say which Java it was built from.
//
// Why this exists: the guard it replaces compared the dex's mtime with the newest .java mtime.
// A git checkout stamps every file in the tree within the same second, so that comparison passed
// on every fresh checkout whether or not the dex had been rebuilt - it could never catch the
// defect it was written for (a Java change that ships the old dex). A content hash cannot be
// satisfied by a checkout: it changes the moment a byte of the Java changes.
//
// It is a sha256 over the sources, not git's blob ids, because the suite also runs from a tarball
// with no .git and from an installed package, where git cannot answer.
//
//   node tools/wrapper-src-digest.mjs          print the digest
//   node tools/wrapper-src-digest.mjs --write  write it beside the dex
//   node tools/wrapper-src-digest.mjs --check  exit 1 when the file and the sources disagree
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const javaDir = join(root, 'compiler/backend/apk/wrapper/dev');
export const digestPath = join(root, 'compiler/backend/apk/wrapper/classes.dex.java-sha256');

const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
  .filter((f) => f.endsWith('.java'));

const sources = (dir) => walk(dir)
  .map((f) => ({ f, rel: relative(dir, f).split('\\').join('/') }))
  .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

// Each source contributes its path and the hash of its bytes, so a rename or a move changes the
// digest even when no byte of any file changed.
export function sourceDigest(dir = javaDir) {
  const h = createHash('sha256');
  for (const { f, rel } of sources(dir)) {
    const bytes = readFileSync(f);
    h.update(rel); h.update('\0');
    h.update(createHash('sha256').update(bytes).digest('hex')); h.update('\n');
  }
  return h.digest('hex');
}

export function recordedDigest(path = digestPath) {
  if (!existsSync(path)) return null;
  const line = readFileSync(path, 'utf8').split('\n').map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#')).pop();
  return line || null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2] || '';
  const now = sourceDigest();
  if (mode === '--write') {
    writeFileSync(digestPath,
      '# sha256 over the wrapper Java sources (path and content, sorted by path), written by\n' +
      '# tools/build-wrapper.sh next to the dex it built. tests/apk_wrapper_dex.test.js recomputes\n' +
      '# this and fails when the dex in the tree was built from different Java.\n' + now + '\n');
    console.log(`wrote ${digestPath}`);
    console.log(now);
  } else if (mode === '--check') {
    const recorded = recordedDigest();
    if (recorded === now) { console.log(`wrapper source digest matches: ${now}`); process.exit(0); }
    console.error(`wrapper source digest MISMATCH: recorded ${recorded}, sources ${now}`);
    console.error('the dex in the tree was built from different Java: run bash tools/build-wrapper.sh');
    process.exit(1);
  } else {
    console.log(now);
  }
}
