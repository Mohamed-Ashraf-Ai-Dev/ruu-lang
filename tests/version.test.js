// The version, and the sha that says which tree printed it.
//
// `ruu --version` prints `<version>` and, when the package directory is the top of its own git
// checkout, `+<short sha>`: semver build metadata. The sha is read from git at run time. There
// used to be a committed build id in package.json and it had drifted into naming a commit that
// does not exist in this repository, so the tests below check both directions of the rule rather
// than the happy path: a checkout must not print bare, a tree that is not a checkout must not
// print a suffix, and a package sitting inside someone else's repository must not borrow that
// repository's sha.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, cpSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const binPath = join(root, 'bin', 'ruu.js');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const haveGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const gitSha = (cwd) => {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};
const printed = (bin) => execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' }).trim();

// The smallest copy of the package that can answer `--version`: the entry point, everything the
// import graph reaches, and package.json. No .git, so no checkout to name.
const NEEDED = ['bin', 'compiler', 'std', 'crypto', 'engine', 'fb'];
function copyPackage(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of NEEDED) cpSync(join(root, name), join(dir, name), { recursive: true });
  copyFileSync(join(root, 'package.json'), join(dir, 'package.json'));
  return join(dir, 'bin', 'ruu.js');
}

test('in this checkout, --version prints the version and this tree\'s own sha', () => {
  const sha = gitSha(root);
  if (!sha) return; // not a checkout here; the next test covers what must happen then
  // The sha must be git's answer for this very tree, not a well-formed value of its own: that was
  // the 602b863 failure. The dirty flag is checked exactly in its own test below, because a test
  // run may itself leave the tree dirty and this one must not depend on that.
  const out = printed(binPath);
  assert.ok(out === `ruu ${version}+${sha}` || out === `ruu ${version}+${sha}-dirty`, `expected ruu ${version}+${sha}[-dirty], got ${out}`);
});

test('uncommitted changes in the running tree show up as -dirty', () => {
  if (!haveGit) return;
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dirty-'));
  try {
    const pkgDir = join(dir, 'pkg');
    const bin = copyPackage(pkgDir);
    for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'x']]) {
      const r = spawnSync('git', ['-C', pkgDir, ...args], { encoding: 'utf8' });
      assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    }
    const sha = gitSha(pkgDir);
    assert.equal(printed(bin), `ruu ${version}+${sha}`, 'a clean checkout prints the sha and no -dirty');
    writeFileSync(join(pkgDir, 'uncommitted.txt'), 'x');
    assert.equal(printed(bin), `ruu ${version}+${sha}-dirty`, 'an uncommitted change must be visible in the suffix');
    rmSync(join(pkgDir, 'uncommitted.txt'));
    assert.equal(printed(bin), `ruu ${version}+${sha}`, 'putting the tree back removes -dirty');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a tree that is not a repository prints the bare version, with no suffix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-norepo-'));
  try {
    const bin = copyPackage(dir);
    assert.equal(printed(bin), `ruu ${version}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a package inside someone else\'s repository prints the bare version, not that repo\'s sha', () => {
  if (!haveGit) return;
  const outer = mkdtempSync(join(tmpdir(), 'ruu-outerrepo-'));
  try {
    assert.equal(spawnSync('git', ['init', '-q', outer], { stdio: 'ignore' }).status, 0);
    const bin = copyPackage(join(outer, 'node_modules', 'ruu-lang'));
    // The enclosing repository has a HEAD only after a commit; either way its sha is not ours.
    spawnSync('git', ['-C', outer, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'], { stdio: 'ignore' });
    assert.equal(printed(bin), `ruu ${version}`, 'an installed package must not name the project it is installed into');
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test('the install docs print the version and the tarball name of this tree', () => {
  // Both shapes are checked: a `ruu <x.y.z>` line that shows the version output, and any
  // `ruu-lang-<x.y.z>` tarball name. A bump that misses one of these pages is red here.
  const files = ['README.md', 'RUU-CURRENT.md', 'docs/QUICKSTART.md', 'docs/RELEASING.md', 'docs/RELEASE_NOTES_TREE.md', 'CONTRIBUTING.md'];
  const bad = [];
  for (const f of files) {
    const text = readFileSync(join(root, f), 'utf8');
    for (const line of text.split('\n')) {
      const show = /^\s*\$?\s*ruu (\d+\.\d+\.\d+)\s*$/.exec(line);
      if (show && show[1] !== version) bad.push(`${f}: prints ruu ${show[1]} -- ${line.trim()}`);
      for (const m of line.matchAll(/ruu-lang-(\d+\.\d+\.\d+)/g)) {
        if (m[1] !== version) bad.push(`${f}: names a ruu-lang-${m[1]} tarball -- ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(bad, [], `these lines are not ${version}:\n${bad.join('\n')}`);
});
