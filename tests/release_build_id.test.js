// The build id a release claims must be the build id its binary prints.
//
// v1.1.0's release page carried a build id that had been typed by hand, and v1.0.1 through v1.0.3 all
// shipped `1.0.0-235a777` - an id naming a 1.0.0 commit - because the only code that looked at the
// number lived inside a Release workflow step gated on `github.ref_type == 'tag'`. Its first real run
// was the tag. This test is the version of that check that runs on every pull request: it asks
// tools/build-id.mjs what the tree claims, asks the built CLI what it prints, and requires the two to
// be the same string.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const script = new URL('../tools/build-id.mjs', import.meta.url).pathname;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

const run = (args, opts = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', cwd: root, ...opts });

test('the build id the tree claims is the one the CLI prints', () => {
  const version = run([script, '--field', 'version']);
  const id = run([script]);
  assert.equal(version.status, 0, version.stderr);
  assert.equal(id.status, 0, id.stderr);
  const claimed = id.stdout.trim();
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/, 'the script must print a release version');
  assert.match(claimed, new RegExp(`^${version.stdout.trim().replace(/\./g, '\\.')}-[0-9a-f]{7,40}$`),
    `the build id ${claimed} must name the version the tree carries`);

  // The CLI is the other end of the same claim: `ruu --version` prints `ruu <version> (build <id>)`,
  // and a release page that states anything else is stating something nothing computed.
  const cli = run([ruu, '--version']);
  assert.equal(cli.status, 0, cli.stderr);
  const m = /^ruu (\d+\.\d+\.\d+) \(build (\S+)\)$/.exec(String(cli.stdout).trim());
  assert.ok(m, `ruu --version printed something this test cannot read: ${JSON.stringify(cli.stdout)}`);
  assert.equal(m[1], version.stdout.trim(), 'the CLI prints a different version from package.json');
  assert.equal(m[2], claimed, 'the CLI prints a different build id from the one the tree claims');
});

test('the script refuses a tree that is not sealed, and names what to run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-build-id-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ruu-lang', version: '1.1.0', buildId: '1.0.0-235a777' }, null, 2));
    const r = run([script, '--dir', dir]);
    assert.notEqual(r.status, 0, 'a build id naming another version must be refused');
    assert.match(r.stderr, /is not '1\.1\.0-<short sha>'/, r.stderr);
    assert.match(r.stderr, /tools\/seal-build-id\.mjs/, 'the refusal must name the command that fixes it');
    assert.equal(r.stdout, '', 'a refusal must not print an id to stdout');

    // The shape is checked, not just the prefix: `1.1.0-zzz` is a version with a word after it.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ruu-lang', version: '1.1.0', buildId: '1.1.0-zzz' }, null, 2));
    assert.notEqual(run([script, '--dir', dir]).status, 0, 'a build id that is not a sha must be refused');

    // A tree with no buildId at all is the state before the first seal.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ruu-lang', version: '1.1.0' }, null, 2));
    assert.notEqual(run([script, '--dir', dir]).status, 0, 'a tree with no build id must be refused');

    // And the version can be asserted against a tag without a tag existing.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ruu-lang', version: '1.1.0', buildId: '1.1.0-6166d468' }, null, 2));
    assert.equal(run([script, '--dir', dir, '--expect', '1.1.0']).status, 0, 'the matching version must pass');
    const wrong = run([script, '--dir', dir, '--expect', '1.2.0']);
    assert.notEqual(wrong.status, 0, 'a version that does not match --expect must be refused');
    assert.match(wrong.stderr, /not the 1\.2\.0 this was asked for/, wrong.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the script reads a tree other than the one it runs from', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-build-id-'));
  try {
    mkdirSync(join(dir, 'nested'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ruu-lang', version: '9.8.7', buildId: '9.8.7-abcdef0' }, null, 2));
    const r = run([script, '--dir', dir]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '9.8.7-abcdef0');
    assert.equal(run([script, '--dir', join(dir, 'nested')]).status, 1, 'a directory with no package.json must be refused');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
