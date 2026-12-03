// ui::meta / ui::description / ui::css in the PRERENDERED html of a ui site (regression for the
// p4 move out of JS: the prerender host has no web_children, so main() threw and the build
// kept only the first route). Run: node --test tests/site/meta_prerender.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-meta-'));
mkdirSync(join(dir, 'src'));
writeFileSync(join(dir, 'site.json'), '{ "title": "Meta test", "lang": "en", "description": "from site.json" }');
writeFileSync(join(dir, 'src/main.ruu'), `import web;
import ui;
fn main() {
  ui::meta("x-custom", "first");
  ui::meta("x-custom", "second");
  ui::meta("x-quote", "say \\"hi\\" <b> & more");
  ui::meta("theme-color", "#112233");
  ui::description("from main");
  ui::css(".m{{color:red}}");
  ui::css(".m{{color:red}}");
  let r = ui::mount();
  let h = ui::el(r, "header");
  ui::link(h, "/", "Home");
  ui::link(h, "/two", "Two");
  let routes = Vec::from([
    ui::route("/", "Home", |p: web::Node| { ui::h1(p, "Home"); }),
    ui::route("/two", "Two", |p: web::Node| { ui::h1(p, "Two"); }),
  ]);
  ui::outlet(r, routes, |p: web::Node| { ui::h1(p, "Not found"); });
}
`);
test('prerender keeps every route and the meta tags set in main()', () => {
  const out = join(dir, 'out');
  const r = spawnSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', dir, `--out=${out}`], { encoding: 'utf8' });
  const log = r.stdout + r.stderr;
  assert.ok(!/warning/.test(log), 'build warned: ' + log);
  assert.ok(existsSync(join(out, 'two/index.html')), '/two was not prerendered: ' + log);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const count = (re) => (html.match(re) ?? []).length;
  assert.equal(count(/name="x-custom"/g), 1);
  assert.match(html, /name="x-custom" content="second"/);
  assert.match(html, /name="x-quote" content="say &quot;hi&quot; &lt;b&gt; &amp; more"/);
  assert.match(html, /name="theme-color" content="#112233"/);
  assert.equal(count(/name="description"/g), 1);
  assert.match(html, /name="description" content="from main"/);
  assert.equal(count(/\.m\{color:red\}/g), 1);
});
