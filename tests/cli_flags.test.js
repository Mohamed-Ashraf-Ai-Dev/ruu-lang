// The usage text is the contract. Every flag a usage block advertises must parse: the class of bug
// this test closes is a switch that the help offers and the parser answers "unknown option" to, so
// the feature is unreachable from the command line and only a config file can set it. Five android
// switches sat in exactly that state for three releases.
//
// The test reads the usage blocks the CLI prints, so a flag added to a usage line is covered without
// anyone remembering to add it here. It asserts both directions per flag: the documented form is
// accepted, and the wrong form is refused by name (`--flag` for a value flag, `--flag=x` for a
// switch) instead of being swallowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'ruu-flags-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8' });
// A path that does not exist: the parser runs before the file is read, so every check below stops
// at the flag without needing a program, a toolchain or a keystore.
const missing = join(dir, 'no-such-program.ruu');

// Each entry makes the CLI print one of its usage blocks.
function usageBlocks() {
  const bare = run();
  const help = run('--help');
  return [bare.stderr, help.stderr, help.stdout, run('cache', 'nonsense').stderr, run('site', 'build').stderr, run('build', 'android').stderr];
}

// `--flag` is a switch, `--flag=<x>` or `--flag=word|word` is a value flag. Prose in the help uses
// the same shapes, which is the point: the flags are described in running text.
export function advertisedFlags(text) {
  const found = new Map();
  for (const m of text.matchAll(/(?:^|[\s,([|])(--[a-z][a-z0-9-]*)(=[^\s)\]]+)?/g)) {
    const name = m[1];
    const rec = found.get(name) ?? { bare: false, samples: new Set() };
    if (m[2] === undefined) rec.bare = true;
    else {
      // `--type=debug-apk|release-apk` is three spellings; `--allow=<cap,cap>` is one placeholder.
      for (const alt of m[2].slice(1).split('|')) {
        const clean = alt.replace(/^</, '').replace(/>$/, '');
        if (clean) rec.samples.add(clean);
      }
    }
    found.set(name, rec);
  }
  return found;
}

test('every flag a usage block advertises is accepted, and its wrong form is refused by name', () => {
  const text = usageBlocks().join('\n');
  const flags = advertisedFlags(text);
  // The extraction has to see the flags we know are documented, or the test is vacuous.
  for (const must of ['--allow-backup', '--large-heap', '--soft-input', '--package', '--out', '--net-allow']) {
    assert.ok(flags.has(must), `the usage text extraction missed ${must}`);
  }
  assert.ok(flags.size > 30, `only ${flags.size} flags found in the usage text`);

  for (const [name, { bare, samples }] of flags) {
    for (const sample of samples) {
      const r = run('check', missing, `${name}=${sample}`);
      assert.doesNotMatch(r.stderr, /unknown option/, `${name}=${sample} is documented but was rejected`);
      assert.doesNotMatch(r.stderr, /needs a value|takes no value/, `${name}=${sample} is documented but the parser refused its form`);
    }
    if (bare) {
      const r = run('check', missing, name);
      assert.doesNotMatch(r.stderr, /unknown option/, `${name} is documented but was rejected`);
      // A switch takes no value, so any value is refused by name rather than swallowed.
      const valued = run('check', missing, `${name}=__nonsense__`);
      assert.equal(valued.status, 2, `${name}=__nonsense__ must be a usage error`);
      assert.match(valued.stderr, new RegExp(`${name} takes no value`), `${name} must be refused by name`);
    } else {
      // A value flag written bare loses its value, so it is refused by name.
      const r = run('check', missing, name);
      assert.equal(r.status, 2, `${name} without a value must be a usage error`);
      assert.match(r.stderr, new RegExp(`${name} needs a value`), `${name} must be refused by name`);
    }
  }
});

test('the short forms the help documents parse too', () => {
  for (const [args, why] of [[['-v'], 'version'], [['-h'], 'help'], [['build', missing, '-o', dir], 'output dir']]) {
    const r = run(...args);
    assert.doesNotMatch(r.stderr, /unknown option/, `-${why} was rejected`);
  }
});

test('a flag that is not in any usage block is still refused by name', () => {
  const r = run('check', missing, '--alllow=io.stdout');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown option --alllow/);
});
