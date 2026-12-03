// `ruu site build` must never write outside --out: routes (from site.json "paths" or
// ui::route declarations) with ".", ".." or empty inner segments are rejected with a
// SiteError before anything is written. Reviewer 3 patch R17.
// Run: node --test tests/site/route_safety.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const mk = (paths, route) => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-routesafe-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'Safety', paths }));
  writeFileSync(join(dir, 'src/main.ruu'), `import web;
import ui;
fn main() {
  let r = ui::mount();
  let routes = Vec::from([
    ui::route("/", "Home", |p: web::Node| { ui::h1(p, "Home"); }),
    ui::route(${JSON.stringify(route ?? '/item/:id')}, "Item", |p: web::Node| { ui::h1(p, "Item"); }),
  ]);
  ui::outlet(r, routes, |p: web::Node| { ui::h1(p, "Not found"); });
}
`);
  const out = join(dir, 'out');
  const r = spawnSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', dir, `--out=${out}`], { encoding: 'utf8' });
  return { dir, out, log: r.stdout + r.stderr, status: r.status };
};
test('a site.json path with ".." is rejected and nothing escapes --out', () => {
  const { dir, out, log, status } = mk(['/../escaped']);
  assert.notEqual(status, 0, log);
  assert.match(log, /not a safe output path/, log);
  assert.ok(!existsSync(join(dir, 'escaped')), 'no file written outside --out');
  assert.ok(!existsSync(out), 'a rejected site leaves no partial output at all');
});
test('a site.json path with "." or empty inner segments is rejected', () => {
  assert.match(mk(['/./dot']).log, /not a safe output path/);
  assert.match(mk(['/a//b']).log, /not a safe output path/);
});
test('a ui::route with ".." is rejected even when site.json paths are clean', () => {
  const { dir, log, status } = mk(['/item/7'], '/../evil');
  assert.notEqual(status, 0, log);
  assert.match(log, /not a safe output path/, log);
  assert.ok(!existsSync(join(dir, 'evil')), 'no file written outside --out');
});
test('normal routes and paths still build', () => {
  const { out, log, status } = mk(['/item/7']);
  assert.equal(status, 0, log);
  assert.ok(existsSync(join(out, 'item/7/index.html')), log);
});
