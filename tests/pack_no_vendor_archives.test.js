// A vendored archive is a build output (compiler/backend/vendor/*/lib*.a, gitignored), built by
// zig for the machine that needs it. Neither shipped artifact may carry one: the npm tarball or
// the standalone tarballs. This pins both mechanisms - the copy filter in tools/dist.mjs and the
// negation in package.json's files list, which is the one npm reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
