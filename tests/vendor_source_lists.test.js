import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// THE DIRECTION THAT WAS MISSING: TREE -> LIST.
//
// tests/sdl3_vendor.test.js checks list -> tree ("every file the source list names is in the tree")
// and header <-> list. Nothing checked tree -> list, so a source that is IN the tree and MISSING
// from the list is silently not compiled: the archive is shorter, it still links, and every
// assertion in that file stays green. That is not hypothetical - dropping src/video/SDL_video.c,
// the core video file, from compiler/backend/vendor/sdl3/sources.txt left all six of its tests
// passing, which is the exact failure its own header says the guard exists to prevent.
//
// A vendored subset is a hardcoded list, and a hardcoded list can only be trusted if something
// compares it against the tree in BOTH directions. This file is that comparison for the three
// vendors that ship one: sdl3 (a sources.txt of 230 paths), PCRE2 (a SRCS line in build.sh), and
// miniz, which is a single amalgamation and so has no list to drift - and says so, so that a second
// file appearing there fails instead of quietly going uncompiled.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'compiler/backend/vendor');

// Every C source under `root`, as paths relative to it, sorted.
function cSources(root, dir = root, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { cSources(root, p, out); continue; }
    if (/\.(c|m|mm)$/.test(name)) out.push(relative(root, p).split('\\').join('/'));
  }
  return out.sort();
}

// The sources in the tree that `listed` does not name. `listed` is a set of relative paths.
function unlisted(root, listed) {
  return cSources(root).filter((f) => !listed.has(f));
}

// The vendored tree carries one C file that is not part of the library archive: a demonstration
// program SDL ships in its own tree. Named here with its reason rather than filtered out by a
// pattern.
//
// THE REASON IS A PROPERTY OF THE FILE, NOT A CLAIM ABOUT WHO RUNS IT. An earlier version of this
// entry said "the example program the driver proof runs" - and nothing in this repository ran
// example/drivers.c: `git grep example/drivers` returned the README, the file's own header comment
// and this entry, and nothing else. A reason that names a consumer goes stale the moment the
// consumer moves, and the staleness check below cannot catch it, because staleness here means "the
// file is still in the tree" and the file is. "It is a demonstration program, not a library source"
// is true today, true if a proof is added tomorrow, and true if one is deleted, so it needs no
// witness and there is nothing to police.
const SDL3_NOT_COMPILED = new Map([
  ['example/drivers.c', 'a demonstration program SDL ships in its tree, not a library source; the archive is the library, so it is not compiled into it'],
]);

test('every C source in the sdl3 vendor tree is named in sources.txt', () => {
  const root = join(VENDOR, 'sdl3');
  const listed = new Set(readFileSync(join(root, 'sources.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
  const missing = unlisted(root, listed).filter((f) => !SDL3_NOT_COMPILED.has(f));
  assert.deepEqual(missing, [],
    'these sources are in the vendor tree and not in sources.txt, so they are silently not compiled ' +
    'and the archive still links: ' + missing.join(', ') +
    '. Either add them to sources.txt, or delete them from the tree - a file that ships and is not built is a lie about the vendor.');
  const stale = [...SDL3_NOT_COMPILED.keys()].filter((f) => !cSources(root).includes(f));
  assert.deepEqual(stale, [], 'these are named as deliberately not compiled and are not in the tree any more: ' + stale.join(', '));
});

// PCRE2 keeps its list in build.sh as one SRCS line, and three files in the directory are
// deliberately not compiled. Each one is named here with its reason, and the test fails if a named
// exclusion stops existing, so the list cannot become furniture.
const PCRE2_NOT_COMPILED = new Map([
  ['pcre2_jit_match.c', 'JIT is not enabled (build.sh header): this file is JIT-only'],
  ['pcre2_jit_misc.c', 'JIT is not enabled (build.sh header): this file is JIT-only'],
  ['pcre2_ucptables.c', 'included by pcre2_tables.c as a translation unit of its own, not compiled separately'],
]);

test('every C source in the PCRE2 vendor tree is compiled or named as deliberately not compiled', () => {
  const root = join(VENDOR, 'pcre2');
  const build = readFileSync(join(root, 'build.sh'), 'utf8');
  const line = /^SRCS="([^"]*)"/m.exec(build);
  assert.ok(line, 'build.sh must carry a SRCS line; this test reads the list the build actually compiles');
  const listed = new Set(line[1].trim().split(/\s+/).map((n) => n + '.c'));
  const missing = unlisted(root, listed).filter((f) => !PCRE2_NOT_COMPILED.has(f));
  assert.deepEqual(missing, [],
    'these sources are in the PCRE2 tree, not in SRCS, and not named as deliberately not compiled: ' +
    missing.join(', ') + '. Add each to SRCS or to PCRE2_NOT_COMPILED with the reason it is not built.');
  const stale = [...PCRE2_NOT_COMPILED.keys()].filter((f) => !cSources(root).includes(f));
  assert.deepEqual(stale, [], 'these are named as deliberately not compiled and are not in the tree any more: ' + stale.join(', '));
});

test('miniz is a single amalgamation, so it has no list to drift - and a second file fails here', () => {
  const root = join(VENDOR, 'miniz');
  const sources = cSources(root);
  assert.deepEqual(sources, ['miniz.c'],
    'miniz ships one amalgamation and build.sh compiles it by name; if a second C file appears here it is not ' +
    'compiled by anything, so this vendor needs a source list and a tree-versus-list check of its own: ' + sources.join(', '));
});

// THE CHECK ITSELF HAS TO BE ABLE TO FAIL, in both vendor shapes: a tree with one file named and one
// not, read by the same code the tests above use.
test('the tree-versus-list check names a source the list has dropped', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-vendorlist-'));
  try {
    mkdirSync(join(d, 'src', 'video'), { recursive: true });
    writeFileSync(join(d, 'src', 'kept.c'), '');
    writeFileSync(join(d, 'src', 'video', 'dropped.c'), '');
    writeFileSync(join(d, 'sources.txt'), 'src/kept.c\n');
    const listed = new Set(readFileSync(join(d, 'sources.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
    assert.deepEqual(unlisted(d, listed), ['src/video/dropped.c'],
      'a source in the tree and not in the list must be named, or the guard cannot see a vendor that lost a file');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
