// A vendored archive is a build output (compiler/backend/vendor/*/lib*.a, gitignored), built by
// zig for the machine that needs it. Neither shipped artifact may carry one: the npm tarball or
// the standalone tarballs. This pins both mechanisms - the copy filter in tools/dist.mjs and the
// negation in package.json's files list, which is the one npm reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packagePathIncluded } from '../tools/dist.mjs';

test('a vendored archive is not copied into a standalone tarball', () => {
  assert.equal(packagePathIncluded('compiler/backend/vendor/sqlite/libsqlite-host.a'), false);
  assert.equal(packagePathIncluded('compiler/backend/vendor/sqlite/libsqlite-android.a'), false);
  assert.equal(packagePathIncluded('compiler/backend/vendor/bearssl/libbearssl-android.a'), false);
  assert.equal(packagePathIncluded('compiler/backend/vendor/sqlite/libsqlite-host.a'.split('/').join('\\')), false);
});

test('the sources beside the archive still ship, because a program that needs them builds them', () => {
  assert.equal(packagePathIncluded('compiler/backend/vendor/sqlite/sqlite3.c'), true);
  assert.equal(packagePathIncluded('compiler/backend/vendor/sqlite/build.sh'), true);
  assert.equal(packagePathIncluded('compiler/backend/vendor/bearssl/inc/bearssl.h'), true);
  assert.equal(packagePathIncluded('compiler/backend/vendor/stb/stb_image.h'), true);
  assert.equal(packagePathIncluded('std/core.js'), true);
  assert.equal(packagePathIncluded('compiler/backend/vendor'), true);
});

test('the npm package excludes them too, because npm does not apply .gitignore to a listed directory', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('compiler/'), 'compiler/ is shipped');
  assert.ok(pkg.files.includes('!compiler/backend/vendor/**/*.a'), 'and the archives are excluded from it');
});

// The two assertions above pin the predicate and the string. Neither proves npm honours the
// negation, and npm is the one that decides what lands in the tarball. This packs a throwaway
// package with the same `files` entry and a planted archive, so the rule is measured by npm rather
// than assumed from the docs: a fixture, not this tree, because a real `npm pack` here takes a
// minute and this has to run on every change.
test('npm itself drops a planted archive from a package whose files list carries the negation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-pack-fixture-'));
  try {
    mkdirSync(join(dir, 'compiler', 'backend', 'vendor', 'sqlite'), { recursive: true });
    writeFileSync(join(dir, 'compiler', 'backend', 'vendor', 'sqlite', 'sqlite3.c'), '/* source */\n');
    writeFileSync(join(dir, 'compiler', 'backend', 'vendor', 'sqlite', 'libsqlite-host.a'), 'not an archive\n');
    writeFileSync(join(dir, 'index.js'), 'module.exports = 1;\n');
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'ruu-pack-negation-fixture',
      version: '0.0.0',
      files: ['compiler/', ...pkg.files.filter((e) => e.startsWith('!'))],
    }));
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--silent'], { cwd: dir, encoding: 'utf8' });
    const files = JSON.parse(out)[0].files.map((f) => f.path);
    assert.ok(files.includes('compiler/backend/vendor/sqlite/sqlite3.c'), 'the source beside the archive ships');
    assert.equal(files.filter((f) => f.endsWith('.a')).length, 0, 'and the planted archive does not');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The size is the proof, and it is the number the defect was measured in: on tag v1.1.0 a clean tree
// packed to 13,893,773 B and the same tree after the documented sqlite remedy packed to 21,530,836 B,
// because three archives had appeared under compiler/backend/vendor/sqlite. A tarball whose size
// depends on whether the build machine ever ran a sqlite program is a tarball whose contents depend
// on the machine. This packs the real tree twice, with and without a planted 2 MiB archive, and
// requires the same file count and the same size both times - so removing the negation from
// package.json makes it red by exactly the size of the planted archive.
const packSummary = (root) => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--silent'], { cwd: root, encoding: 'utf8' });
  const e = JSON.parse(out)[0];
  return { files: e.files.length, size: e.size, unpackedSize: e.unpackedSize };
};

test('a tarball is the same size on a machine that ran a sqlite program as on a clean tree', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const probe = join(root, 'compiler', 'backend', 'vendor', 'sqlite', 'libsize-probe.a');
  const clean = packSummary(root);
  writeFileSync(probe, Buffer.alloc(2 * 1024 * 1024, 0x41));
  try {
    assert.deepEqual(packSummary(root), clean,
      'a planted archive changed the package: the negation in package.json is not doing its job');
  } finally {
    rmSync(probe, { force: true });
  }
});
