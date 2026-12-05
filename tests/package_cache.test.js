import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';

const sandbox = mkdtempSync(join(tmpdir(), 'ruu-pkgcache-'));
process.env.RUU_CACHE_DIR = join(sandbox, 'cache');
delete process.env.RUU_OFFLINE;
test.after(() => rmSync(sandbox, { recursive: true, force: true }));

const { addDependency, removeDependency, relock, verifyProject, renderTree, prepareEntry } = await import('../compiler/package/project.js');
const { cacheList, cacheClean, cacheVerify, cacheDir } = await import('../compiler/package/cache.js');

let n = 0;
const fresh = () => { const d = join(sandbox, `w${n++}`); mkdirSync(d, { recursive: true }); return d; };
const write = (root, rel, text) => { const f = join(root, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
const man = (name, version, entry, dependencies = {}) => JSON.stringify({ name, version, entry, dependencies });
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.email=t@e.x', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();

function gitRepo(root, version = '1.0.0') {
  write(root, 'ruu.json', man('gp', version, 'g.ruu'));
  write(root, 'g.ruu', `pub fn v() -> int32 { return ${version.split('.')[0]}; }\n`);
  if (!existsSync(join(root, '.git'))) git(root, 'init', '-q', '-b', 'main', '.');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', `v${version}`);
  return git(root, 'rev-parse', 'HEAD');
}
const project = () => { const d = fresh(); write(d, 'ruu.json', man('app', '1.0.0', 'main.ruu')); write(d, 'main.ruu', 'fn main() {}\n'); return d; };

test('a tag is pinned to its commit in the lock, and a moved tag is refused on restore', async () => {
  const repo = fresh();
  const c1 = gitRepo(repo);
  git(repo, 'tag', 'v1');
  const app = project();
  await addDependency(app, `git+${repo}#v1`);
  const lock = JSON.parse(readFileSync(join(app, 'ruu.lock'), 'utf8'));
  assert.deepEqual(lock.packages.gp.source, { kind: 'git', git: repo, rev: 'v1', commit: c1 });
  // move the tag, wipe deps and cache: restoring must not silently take the new commit
  write(repo, 'g.ruu', 'pub fn v() -> int32 { return 99; }\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'two'); git(repo, 'tag', '-f', 'v1');
  rmSync(join(app, 'deps'), { recursive: true });
  cacheClean();
  await assert.rejects(() => prepareEntry(join(app, 'main.ruu')), (e) => e.code === 'E-PKG-0015');
});

test('a branch name is refused as a rev', async () => {
  const repo = fresh();
  gitRepo(repo);
  const app = project();
  await assert.rejects(() => addDependency(app, `git+${repo}#main`), (e) => e.code === 'E-PKG-0014');
  assert.equal(existsSync(join(app, 'deps')), false);
});

test('a cached git package restores deps/ with the repository gone, and offline', async () => {
  const repo = fresh();
  const c1 = gitRepo(repo);
  const app = project();
  await addDependency(app, `git+${repo}#${c1}`);
  assert.equal(cacheList().length, 1);
  rmSync(repo, { recursive: true, force: true });
  rmSync(join(app, 'deps'), { recursive: true });
  process.env.RUU_OFFLINE = '1';
  try {
    const ctx = await prepareEntry(join(app, 'main.ruu'));
    assert.match(ctx.notes.join('\n'), /restored gp@1\.0\.0/);
    assert.ok(existsSync(join(app, 'deps/gp/g.ruu')));
    // with nothing cached, offline says so instead of trying the network
    cacheClean();
    rmSync(join(app, 'deps'), { recursive: true });
    await assert.rejects(() => prepareEntry(join(app, 'main.ruu')), (e) => e.code === 'E-PKG-0016');
  } finally { delete process.env.RUU_OFFLINE; }
});

test('a damaged cache entry is dropped and refetched, not trusted', async () => {
  const repo = fresh();
  const c1 = gitRepo(repo);
  const app = project();
  await addDependency(app, `git+${repo}#${c1}`);
  const entry = cacheList()[0];
  writeFileSync(join(cacheDir(), entry.key, 'tree', 'g.ruu'), 'pub fn v() -> int32 { return 666; }\n');
  assert.deepEqual(cacheVerify().removed, [entry.key]);
  assert.equal(cacheList().length, 0);
  rmSync(join(app, 'deps'), { recursive: true });
  await prepareEntry(join(app, 'main.ruu'));
  assert.match(readFileSync(join(app, 'deps/gp/g.ruu'), 'utf8'), /return 1;/);
});

test('a registry package is cached and restorable with the registry down', async () => {
  const bundle = { name: 'rp', version: '1.2.0', entry: 'r.ruu', dependencies: {}, files: { 'ruu.json': man('rp', '1.2.0', 'r.ruu'), 'r.ruu': 'pub fn r() -> int32 { return 1; }\n' } };
  let hits = 0;
  const srv = createServer((req, res) => { hits++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(bundle)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const app = project();
  await addDependency(app, 'rp@1.2.0', { registry: url });
  const after = hits;
  await new Promise((r) => srv.close(r));
  rmSync(join(app, 'deps'), { recursive: true });
  const ctx = await prepareEntry(join(app, 'main.ruu'));
  assert.match(ctx.notes.join('\n'), /restored rp@1\.2\.0/);
  assert.equal(hits, after);
});

test('removing a dependency drops it and what only it needed', async () => {
  const root = fresh();
  write(root, 'util/ruu.json', man('util', '1.0.0', 'u.ruu')); write(root, 'util/u.ruu', 'pub fn u() -> int32 { return 1; }\n');
  write(root, 'acme/ruu.json', man('acme', '1.0.0', 'a.ruu', { util: { path: '../util' } })); write(root, 'acme/a.ruu', 'import util;\npub fn a() -> int32 { return util::u(); }\n');
  write(root, 'app/ruu.json', man('app', '1.0.0', 'main.ruu')); write(root, 'app/main.ruu', 'fn main() {}\n');
  const app = join(root, 'app');
  await addDependency(app, '../acme');
  assert.match(renderTree(app), /acme@1\.0\.0\n.*util@1\.0\.0/);
  await assert.rejects(() => removeDependency(app, 'util'), (e) => e.code === 'E-PKG-0017');
  const r = await removeDependency(app, 'acme');
  assert.equal(r.packages, 0);
  assert.equal(existsSync(join(app, 'deps')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(app, 'ruu.lock'), 'utf8')).packages, {});
});

test('relock reports a changed package; verify finds a tampered deps/', async () => {
  const root = fresh();
  write(root, 'util/ruu.json', man('util', '1.0.0', 'u.ruu')); write(root, 'util/u.ruu', 'pub fn u() -> int32 { return 1; }\n');
  write(root, 'app/ruu.json', man('app', '1.0.0', 'main.ruu')); write(root, 'app/main.ruu', 'fn main() {}\n');
  const app = join(root, 'app');
  await addDependency(app, '../util');
  assert.deepEqual(verifyProject(app), { packages: 1, problems: [] });
  write(app, 'deps/util/u.ruu', 'tampered\n');
  assert.match(verifyProject(app).problems[0], /does not match ruu\.lock/);
  write(root, 'util/u.ruu', 'pub fn u() -> int32 { return 2; }\n');
  const r = await relock(app);
  assert.match(r.changes[0], /~ util 1\.0\.0 -> 1\.0\.0 \(content changed\)/);
  assert.deepEqual(verifyProject(app).problems, []);
});

test('changing a dependency source in ruu.json without the lock is an error', async () => {
  const root = fresh();
  for (const v of ['util', 'util2']) { write(root, `${v}/ruu.json`, man('util', '1.0.0', 'u.ruu')); write(root, `${v}/u.ruu`, 'pub fn u() -> int32 { return 1; }\n'); }
  write(root, 'app/ruu.json', man('app', '1.0.0', 'main.ruu')); write(root, 'app/main.ruu', 'fn main() {}\n');
  const app = join(root, 'app');
  await addDependency(app, '../util');
  write(app, 'ruu.json', man('app', '1.0.0', 'main.ruu', { util: { path: '../util2' } }));
  await assert.rejects(() => prepareEntry(join(app, 'main.ruu')), (e) => e.code === 'E-PKG-0007' && /changed the source/.test(e.message));
});

test('ruu add and remove keep the manifest "modules" list', async () => {
  const root = fresh();
  write(root, 'util/ruu.json', man('util', '1.0.0', 'u.ruu')); write(root, 'util/u.ruu', 'pub fn u() -> int32 { return 1; }\n');
  write(root, 'app/ruu.json', JSON.stringify({ name: 'app', version: '1.0.0', entry: 'main.ruu', modules: ['../shared'], dependencies: {} }));
  write(root, 'app/main.ruu', 'fn main() {}\n');
  const app = join(root, 'app');
  await addDependency(app, '../util');
  assert.deepEqual(JSON.parse(readFileSync(join(app, 'ruu.json'), 'utf8')).modules, ['../shared']);
  await removeDependency(app, 'util');
  assert.deepEqual(JSON.parse(readFileSync(join(app, 'ruu.json'), 'utf8')).modules, ['../shared']);
});
