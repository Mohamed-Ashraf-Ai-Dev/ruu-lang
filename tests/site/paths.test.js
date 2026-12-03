// site.json "paths": concrete URLs of :param routes get their own prerendered page.
// Run: node --test tests/site/paths.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const mk = (paths) => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-paths-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'Paths', paths }));
  writeFileSync(join(dir, 'src/main.ruu'), `import web;
import ui;
fn item_page(p: web::Node) { ui::h1(p, "Item " + ui::param("id")); }
fn main() {
  let r = ui::mount();
  let routes = Vec::from([
    ui::route("/", "Home", |p: web::Node| { ui::h1(p, "Home"); }),
    ui::route("/item/:id", "Item", |p: web::Node| { item_page(p); }),
  ]);
  ui::outlet(r, routes, |p: web::Node| { ui::h1(p, "Not found"); });
}
`);
  const out = join(dir, 'out');
  const r = spawnSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', dir, `--out=${out}`], { encoding: 'utf8' });
  return { out, log: r.stdout + r.stderr, status: r.status };
};
test('listed concrete paths are prerendered with their params', () => {
  const { out, log } = mk(['/item/7', '/item/abc']);
  assert.ok(existsSync(join(out, 'item/7/index.html')), log);
  assert.match(readFileSync(join(out, 'item/7/index.html'), 'utf8'), /Item 7/);
  assert.match(readFileSync(join(out, 'item/abc/index.html'), 'utf8'), /Item abc/);
  assert.match(readFileSync(join(out, 'item/7/index.html'), 'utf8'), /<title>Item<\/title>/);
  assert.ok(!/warning/.test(log), log);
});
test('a listed path no route matches warns; a bad entry is rejected', () => {
  assert.match(mk(['/nope/1']).log, /no route matches/);
  const bad = mk(['item/7']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.log, /"paths"/);
});
