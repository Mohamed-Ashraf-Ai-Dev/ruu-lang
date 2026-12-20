#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Read the build id out of a tree, in one place, so the release workflow is not the only thing that
// knows how.
//
//   node tools/build-id.mjs                  # the build id, e.g. 1.1.0-6166d468
//   node tools/build-id.mjs --field version   # just the version
//   node tools/build-id.mjs --field buildId   # the same as no flag
//   node tools/build-id.mjs --dir <tree>      # a tree other than this one
//   node tools/build-id.mjs --expect 1.1.0    # exit 1 unless the version is 1.1.0
//
// WHY THIS FILE EXISTS. The Release workflow used to hold the only copy of two facts: the tag must
// equal `v` + the version in package.json, and the build id must start with that version. Both lived
// inside a step gated on `github.ref_type == 'tag'`, so their first real execution was the tag - and
// v1.1.0 shipped a page whose build id had been typed by hand, because nothing had ever computed it
// outside that one step. A check whose first run is its only chance is not a check.
//
// The logic now lives here, where tests/release_build_id.test.js can run it on every pull request and
// assert that the id this prints is the id `ruu --version` prints for a build from the same tree. The
// workflow keeps three lines: call this, compare the version to the tag, and refuse.
//
// It reads and validates; it does not write. `node tools/seal-build-id.mjs` is the writer, and the
// split is deliberate: the thing that decides what a release claims should not also be able to change
// what it claims.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const USAGE = 'usage: node tools/build-id.mjs [--dir <tree>] [--field version|buildId] [--expect <version>]';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) {
    console.error(`${USAGE}\n--${name} needs a value`);
    process.exit(2);
  }
  return v;
}

const dir = resolve(arg('dir') ?? new URL('..', import.meta.url).pathname);
const field = arg('field') ?? 'buildId';
const expect = arg('expect');

if (!['version', 'buildId'].includes(field)) {
  console.error(`${USAGE}\n--field takes version or buildId, not '${field}'`);
  process.exit(2);
}

let pkg;
try {
  pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
} catch (e) {
  console.error(`${dir}: cannot read package.json (${e.code ?? e.message})`);
  process.exit(1);
}

const version = typeof pkg.version === 'string' ? pkg.version : '';
const buildId = typeof pkg.buildId === 'string' ? pkg.buildId : '';

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`${dir}: package.json version is '${version}', which is not a release version`);
  process.exit(1);
}

if (expect !== undefined && version !== expect) {
  console.error(`${dir}: package.json version is ${version}, not the ${expect} this was asked for`);
  process.exit(1);
}

// The id the seal writes is `<version>-<short sha>`. A tree that has not been sealed is a tree whose
// binary will report whatever the last seal wrote, which is how v1.0.1 through v1.0.3 shipped a build
// id naming a 1.0.0 commit.
if (!new RegExp(`^${version.replace(/\./g, '\\.')}-[0-9a-f]{7,40}$`).test(buildId)) {
  console.error(
    `${dir}: build id is '${buildId}', which is not '${version}-<short sha>'; ` +
      'run node tools/seal-build-id.mjs before a tag names this tree',
  );
  process.exit(1);
}

process.stdout.write(`${field === 'version' ? version : buildId}\n`);
