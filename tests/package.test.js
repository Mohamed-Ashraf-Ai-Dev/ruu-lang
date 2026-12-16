import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative, sep } from 'node:path';
import { spawnSync, spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cases, reportCases } from './helpers/cases.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;

// Each test builds its own little world so nothing is shared between them.
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-pkg-'));
  const write = (rel, text) => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  return { dir, write, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const manifest = (name, version, entry, dependencies = {}) =>
  JSON.stringify({ name, version, entry, dependencies }, null, 2);

const run = (cwd, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' });

// The same, without blocking the event loop: needed when the test itself is the server.
const runAsync = (cwd, ...args) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => done({ status, stdout, stderr }));
  });

// A three-package fixture: app -> acme -> util. `acme` and `util` are siblings of `app`,
// the way a checkout of several local packages looks.
function threePackages(w, { acmeDeps = { util: { path: '../util' } } } = {}) {
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('acme/ruu.json', manifest('acme', '2.1.0', 'acme.ruu', acmeDeps));
  w.write('acme/acme.ruu', 'import util;\npub fn grow(x: int32) -> int32 { return util::twice(x) + 1; }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
  w.write('app/main.ruu', 'import util;\nimport acme;\nfn main() { print(to_string(util::twice(3))); print(to_string(acme::grow(4))); }\n');
  return join(w.dir, 'app');
}

test('a dependency and its transitive dependency are vendored and resolve through import', () => {
  const w = world();
  const app = threePackages(w);
  const add = run(app, 'add', '../util');
  assert.equal(add.status, 0, add.stderr);
  assert.match(add.stdout, /added util@1\.0\.0 -> deps\/util/);

  const addAcme = run(app, 'add', '../acme');
  assert.equal(addAcme.status, 0, addAcme.stderr);
  assert.match(addAcme.stdout, /2 packages in the graph/);

  // Both packages are on disk, and the transitive one came along without being asked for.
  assert.ok(existsSync(join(app, 'deps/util/lib.ruu')));
  assert.ok(existsSync(join(app, 'deps/acme/acme.ruu')));

  const manifestNow = JSON.parse(readFileSync(join(app, 'ruu.json'), 'utf8'));
  assert.deepEqual(manifestNow.dependencies, { acme: { path: '../acme' }, util: { path: '../util' } });

  const lock = JSON.parse(readFileSync(join(app, 'ruu.lock'), 'utf8'));
  assert.deepEqual(lock.root, { acme: '2.1.0', util: '1.0.0' });
  assert.deepEqual(Object.keys(lock.packages), ['acme', 'util']);
  assert.deepEqual(lock.packages.acme.dependencies, { util: '1.0.0' });
  assert.match(lock.packages.util.integrity, /^sha256-[0-9a-f]{64}$/);

  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n'), ['6', '9']);
  w.done();
});

test('two versions of one package fail, and the error names every requirement', () => {
  const w = world();
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('util2/ruu.json', manifest('util', '2.0.0', 'lib.ruu'));
  w.write('util2/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('acme/ruu.json', manifest('acme', '1.0.0', 'acme.ruu', { util: { path: '../util2' } }));
  w.write('acme/acme.ruu', 'import util;\npub fn grow(x: int32) -> int32 { return util::twice(x); }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
  w.write('app/main.ruu', 'fn main() { print("x"); }\n');
  const app = join(w.dir, 'app');

  assert.equal(run(app, 'add', '../util').status, 0);
  const conflict = run(app, 'add', '../acme');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /error\[E-PKG-0004\]: two versions of 'util' are required: 1\.0\.0 and 2\.0\.0/);
  assert.match(conflict.stderr, /this package -> util@1\.0\.0/);
  assert.match(conflict.stderr, /acme -> util@2\.0\.0/);
  assert.match(conflict.stderr, /single flat namespace/);

  // Nothing was written: the manifest still holds only the dependency that resolved.
  const now = JSON.parse(readFileSync(join(app, 'ruu.json'), 'utf8'));
  assert.deepEqual(Object.keys(now.dependencies), ['util']);
  assert.ok(!existsSync(join(app, 'deps/acme')), 'a failed add must not vendor the package');
  w.done();
});

test('a version range is refused instead of being resolved to a nearest match', () => {
  const w = world();
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu', { util: { path: '../util', version: '^1.0.0' } }));
  w.write('app/main.ruu', 'fn main() { print("x"); }\n');
  const app = join(w.dir, 'app');

  const r = run(app, 'run', 'main.ruu');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /error\[E-PKG-0003\].*not an exact version/);
  assert.match(r.stderr, /exact versions only/);
  w.done();
});

test('an exact requirement that the package does not meet is an error, not a substitution', () => {
  const w = world();
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu', { util: { path: '../util', version: '1.0.1' } }));
  w.write('app/main.ruu', 'fn main() { print("x"); }\n');
  const app = join(w.dir, 'app');

  const r = run(app, 'run', 'main.ruu');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /error\[E-PKG-0005\]: util@1\.0\.0 does not satisfy the exact requirement util@1\.0\.1/);
  w.done();
});

// The hash of every file in a tree, so two vendored trees can be compared exactly.
function treeHash(dir) {
  const parts = [];
  const walk = (d) => {
    for (const entry of cases('package', readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else parts.push(`${relative(dir, full).split(sep).join('/')}:${readFileSync(full, 'base64')}`);
    }
  };
  walk(dir);
  return parts.join('|');
}

test('the lock round trip rebuilds the same tree and rewrites the same lock', () => {
  const w = world();
  const app = threePackages(w);
  assert.equal(run(app, 'add', '../util').status, 0);
  assert.equal(run(app, 'add', '../acme').status, 0);

  const lockBefore = readFileSync(join(app, 'ruu.lock'), 'utf8');
  const treeBefore = treeHash(join(app, 'deps'));

  rmSync(join(app, 'deps'), { recursive: true, force: true });
  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n'), ['6', '9']);
  assert.match(out.stderr, /ruu: restored util@1\.0\.0 into deps\/util/);
  assert.match(out.stderr, /ruu: restored acme@2\.1\.0 into deps\/acme/);

  assert.equal(treeHash(join(app, 'deps')), treeBefore, 'the restored tree must be byte-identical');
  assert.equal(readFileSync(join(app, 'ruu.lock'), 'utf8'), lockBefore, 'a build must not rewrite the lock');
  w.done();
});

test('a vendored file that no longer matches the lock stops the build', () => {
  const w = world();
  const app = threePackages(w);
  assert.equal(run(app, 'add', '../util').status, 0);

  writeFileSync(join(app, 'deps/util/lib.ruu'), 'pub fn twice(x: int32) -> int32 { return x * 3; }\n');
  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /error\[E-PKG-0012\]: deps\/util does not match ruu\.lock/);
  assert.match(out.stderr, /ruu\.lock records sha256-[0-9a-f]{64}/);
  w.done();
});

test('a package cannot import a package it never declared', () => {
  const w = world();
  const app = threePackages(w, { acmeDeps: {} });
  assert.equal(run(app, 'add', '../util').status, 0);
  assert.equal(run(app, 'add', '../acme').status, 0);

  const check = run(app, 'check', 'main.ruu');
  assert.equal(check.status, 1);
  assert.match(check.stderr, /deps\/acme\/acme\.ruu:1:1: error\[E0405\]: package 'acme' imports 'util' but does not list it in its own ruu\.json dependencies/);
  w.done();
});

test('a git source is pinned to the commit it was added at', () => {
  const w = world();
  w.write('gitpkg/ruu.json', manifest('gitpkg', '3.0.0', 'g.ruu'));
  w.write('gitpkg/g.ruu', 'pub fn triple(x: int32) -> int32 { return x * 3; }\n');
  const repo = join(w.dir, 'gitpkg');
  execFileSync('git', ['init', '-q', '.'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'one'], { cwd: repo });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
  w.write('app/main.ruu', 'import gitpkg;\nfn main() { print(to_string(gitpkg::triple(7))); }\n');
  const app = join(w.dir, 'app');

  const add = run(app, 'add', `git+${repo}#${commit}`);
  assert.equal(add.status, 0, add.stderr);
  assert.match(add.stdout, /added gitpkg@3\.0\.0/);
  const lock = JSON.parse(readFileSync(join(app, 'ruu.lock'), 'utf8'));
  assert.deepEqual(lock.packages.gitpkg.source, { kind: 'git', git: repo, rev: commit });

  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), '21');
  w.done();
});

test('a git source without a revision is refused', () => {
  const w = world();
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
  w.write('app/main.ruu', 'fn main() { print("x"); }\n');
  const r = run(join(w.dir, 'app'), 'add', 'git+/somewhere/repo');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs an exact revision/);
  w.done();
});

test('a registry source resolves one exact version over HTTP', async () => {
  const w = world();
  const bundle = {
    name: 'regpkg',
    version: '1.2.0',
    entry: 'r.ruu',
    dependencies: {},
    files: {
      'ruu.json': manifest('regpkg', '1.2.0', 'r.ruu'),
      'r.ruu': 'pub fn shout(x: int32) -> int32 { return x * 10; }\n',
    },
  };
  const server = createServer((req, res) => {
    if (req.url === '/regpkg/1.2.0.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(bundle));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('no such package');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const registry = `http://127.0.0.1:${server.address().port}`;

  try {
    w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu'));
    w.write('app/main.ruu', 'import regpkg;\nfn main() { print(to_string(regpkg::shout(4))); }\n');
    const app = join(w.dir, 'app');

    const add = await runAsync(app, 'add', 'regpkg@1.2.0', `--registry=${registry}`);
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /added regpkg@1\.2\.0/);
    assert.equal(readFileSync(join(app, 'deps/regpkg/r.ruu'), 'utf8'), bundle.files['r.ruu']);

    const out = await runAsync(app, 'run', 'main.ruu');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout.trim(), '40');

    // A version the registry does not publish is an error, never another version.
    const missing = await runAsync(app, 'add', 'regpkg@9.9.9', `--registry=${registry}`);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /error\[E-PKG-0010\].*returned 404/);
    assert.match(missing.stderr, /not a reason to pick another version/);
  } finally {
    await new Promise((done) => server.close(done));
    w.done();
  }
});

test('a program outside any package still compiles as one tree', () => {
  const w = world();
  w.write('plain/main.ruu', 'fn main() { print("plain"); }\n');
  const r = run(join(w.dir, 'plain'), 'run', 'main.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'plain');
  assert.ok(!existsSync(join(w.dir, 'plain/ruu.lock')));
  w.done();
});

test('a manifest that does not match the lock is reported instead of being re-resolved', () => {
  const w = world();
  const app = threePackages(w);
  assert.equal(run(app, 'add', '../util').status, 0);

  // Hand-edit the manifest: the lock no longer describes it.
  const m = JSON.parse(readFileSync(join(app, 'ruu.json'), 'utf8'));
  m.dependencies.acme = { path: '../acme' };
  writeFileSync(join(app, 'ruu.json'), JSON.stringify(m, null, 2));

  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /error\[E-PKG-0007\]: ruu\.json and ruu\.lock disagree/);
  assert.match(out.stderr, /in ruu\.json but not in ruu\.lock: acme/);
  w.done();
});

test('the dependency name must be the package\'s own name', () => {
  const w = world();
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu', { helper: { path: '../util' } }));
  w.write('app/main.ruu', 'fn main() { print("x"); }\n');
  const r = run(join(w.dir, 'app'), 'run', 'main.ruu');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /error\[E-PKG-0002\]: dependency 'helper' is the package 'util'/);
  w.done();
});

test('ruu build resolves imports through deps and the artifact runs on its own', () => {
  const w = world();
  const app = threePackages(w);
  assert.equal(run(app, 'add', '../util').status, 0);
  assert.equal(run(app, 'add', '../acme').status, 0);

  const built = run(app, 'build', 'main.ruu', `--out=${join(app, 'build')}`);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /wrote .*program\.mjs/);

  const js = spawnSync(process.execPath, [join(app, 'build/program.mjs')], { encoding: 'utf8' });
  assert.equal(js.status, 0, js.stderr);
  assert.deepEqual(js.stdout.trim().split('\n'), ['6', '9']);
  w.done();
});

test('a file in the project tree wins over a package of the same name', () => {
  const w = world();
  w.write('util/ruu.json', manifest('util', '1.0.0', 'lib.ruu'));
  w.write('util/lib.ruu', 'pub fn twice(x: int32) -> int32 { return x * 2; }\n');
  w.write('app/ruu.json', manifest('app', '1.0.0', 'main.ruu', { util: { path: '../util' } }));
  w.write('app/util.ruu', 'pub fn twice(x: int32) -> int32 { return x * 111; }\n');
  w.write('app/main.ruu', 'import util;\nfn main() { print(to_string(util::twice(3))); }\n');
  const app = join(w.dir, 'app');

  const out = run(app, 'run', 'main.ruu');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), '333');
  w.done();
});
test.after(() => reportCases('package'));
