import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { matchesRange } from '../compiler/audit/deps.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const run = (cwd, ...a) => spawnSync(process.execPath, [BIN, ...a], { cwd, encoding: 'utf8' });

// app (root project) -> util (path dependency, a sibling directory). `ruu run` creates the
// lock and deps/, exactly as a user would, and then the tests damage or inspect the result.
function project(utilSrc = 'pub fn one() -> int32 { return 1; }\n') {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-auddeps-'));
  const w = (rel, t) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), t); };
  w('util/ruu.json', JSON.stringify({ name: 'util', version: '1.0.0', entry: 'lib.ruu' }));
  w('util/lib.ruu', utilSrc);
  w('app/ruu.json', JSON.stringify({ name: 'app', version: '0.1.0', entry: 'main.ruu', dependencies: { util: { path: '../util' } } }));
  w('app/main.ruu', 'import util;\nfn main() { }\n');
  const app = join(dir, 'app');
  return { dir, app, w, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const vendored = () => { const p = project(); const r = run(p.app, 'run', 'main.ruu'); assert.equal(r.status, 0, r.stderr); return p; };
const audit = (p, ...extra) => run(p.app, 'audit', '--deps-only', 'main.ruu', ...extra);
const codes = (r) => [...r.stderr.matchAll(/\[(E-D\d+)\]/g)].map((m) => m[1]);

test('version ranges', () => {
  assert.equal(matchesRange('1.0.2', '>=1.0.0 <1.0.3'), true);
  assert.equal(matchesRange('1.0.3', '>=1.0.0 <1.0.3'), false);
  assert.equal(matchesRange('1.2.0', '1.2.0'), true);
  assert.equal(matchesRange('1.2.0', '=1.2.1'), false);
  assert.equal(matchesRange('10.0.0', '>9.9.9'), true);
  assert.throws(() => matchesRange('1.0.0', '^1.0.0'));
});

test('a clean vendored project has no errors', () => {
  const p = vendored();
  const r = audit(p);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 locked package\(s\) checked against ruu\.lock/);
  assert.match(r.stdout, /none supplied \(no advisory data was consulted\)/);
  p.done();
});

test('the audit never writes: no lock is created, deps/ is not restored', () => {
  const p = project();
  const r = audit(p);
  assert.equal(r.status, 1);
  assert.deepEqual(codes(r), ['E-D001']);
  assert.equal(existsSync(join(p.app, 'ruu.lock')), false);
  assert.equal(existsSync(join(p.app, 'deps')), false);
  p.done();
  const q = vendored();
  rmSync(join(q.app, 'deps', 'util'), { recursive: true });
  const r2 = audit(q);
  assert.equal(r2.status, 1);
  assert.ok(codes(r2).includes('E-D004'));
  assert.equal(existsSync(join(q.app, 'deps', 'util')), false);
  q.done();
});

test('a tampered vendored file is E-D003', () => {
  const p = vendored();
  writeFileSync(join(p.app, 'deps', 'util', 'lib.ruu'), 'pub fn one() -> int32 { return 2; }\n');
  const r = audit(p);
  assert.equal(r.status, 1);
  assert.ok(codes(r).includes('E-D003'), r.stderr);
  p.done();
});

test('an unlisted vendored directory is E-D005', () => {
  const p = vendored();
  mkdirSync(join(p.app, 'deps', 'sneaky'));
  writeFileSync(join(p.app, 'deps', 'sneaky', 'x.ruu'), 'fn f() { }\n');
  const r = audit(p);
  assert.ok(codes(r).includes('E-D005'), r.stderr);
  assert.equal(r.status, 1);
  p.done();
});

test('ruu.json and ruu.lock disagreeing is E-D002', () => {
  const p = vendored();
  const m = JSON.parse(readFileSync(join(p.app, 'ruu.json'), 'utf8'));
  m.dependencies.extra = { path: '../util' };
  writeFileSync(join(p.app, 'ruu.json'), JSON.stringify(m));
  const r = audit(p);
  assert.ok(codes(r).includes('E-D002'), r.stderr);
  assert.equal(r.status, 1);
  p.done();
});

test('a lock whose version differs from the vendored manifest is E-D006', () => {
  const p = vendored();
  const lock = JSON.parse(readFileSync(join(p.app, 'ruu.lock'), 'utf8'));
  lock.packages.util.version = '9.9.9';
  writeFileSync(join(p.app, 'ruu.lock'), JSON.stringify(lock));
  const r = audit(p);
  assert.ok(codes(r).includes('E-D006'), r.stderr);
  p.done();
});

test('a symlink inside deps/ is E-D007', () => {
  const p = vendored();
  symlinkSync('/etc', join(p.app, 'deps', 'util', 'link'));
  const r = audit(p);
  assert.ok(codes(r).includes('E-D007'), r.stderr);
  assert.equal(r.status, 1);
  p.done();
});

test('a lock that is not valid JSON is reported, not crashed on', () => {
  const p = vendored();
  writeFileSync(join(p.app, 'ruu.lock'), '{ nope');
  const r = audit(p);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /internal/i);
  p.done();
});

test('advisories: a matching package version fails, a non-matching one passes, a bad file is E-D101', () => {
  const p = vendored();
  const adv = join(p.dir, 'adv.json');
  writeFileSync(adv, JSON.stringify({ advisories: [{ id: 'RUU-2026-1', package: 'util', versions: '<1.0.1', summary: 'test advisory' }] }));
  let r = audit(p, `--advisories=${adv}`);
  assert.equal(r.status, 1);
  assert.ok(codes(r).includes('E-D100'), r.stderr);
  assert.match(r.stderr, /RUU-2026-1/);
  assert.match(r.stdout, /1 entries, local file, no network/);
  writeFileSync(adv, JSON.stringify([{ id: 'X', package: 'util', versions: '>=2.0.0' }, { id: 'Y', package: 'other', versions: '>=0.0.0' }]));
  r = audit(p, `--advisories=${adv}`);
  assert.equal(r.status, 0, r.stderr);
  writeFileSync(adv, '{ bad');
  r = audit(p, `--advisories=${adv}`);
  assert.ok(codes(r).includes('E-D101'));
  assert.equal(r.status, 1);
  // ruu-advisories.json in the project root is picked up without a flag
  writeFileSync(join(p.app, 'ruu-advisories.json'), JSON.stringify({ advisories: [{ id: 'LOCAL-1', package: 'util', versions: '1.0.0' }] }));
  r = audit(p);
  assert.ok(codes(r).includes('E-D100'));
  p.done();
});

test('what a dependency can reach is reported (E-D110, E-D111)', () => {
  const p = project('extern fn dummy() -> int32;\npub fn w() { fs::write_text("x", "y"); }\n');
  const r0 = run(p.app, 'run', 'main.ruu');
  const r = audit(p);
  const seen = codes(r);
  // the fixture may fail to type check as a dependency; the audit still reads its source
  assert.ok(seen.includes('E-D110') && seen.includes('E-D111'), r0.stderr + r.stderr);
  assert.equal(r.status, 0, 'capability findings are info/warning, not errors');
  p.done();
});

test('file audit still runs by default and --deps-only outside a project is an error', () => {
  const p = vendored();
  const r = run(p.app, 'audit', 'main.ruu');
  assert.equal(r.status, 0, r.stderr);
  const lone = mkdtempSync(join(tmpdir(), 'ruu-lone-'));
  writeFileSync(join(lone, 'a.ruu'), 'fn main() { }\n');
  assert.equal(run(lone, 'audit', 'a.ruu').status, 0);
  assert.equal(run(lone, 'audit', '--deps-only', 'a.ruu').status, 2);
  rmSync(lone, { recursive: true, force: true });
  p.done();
});
