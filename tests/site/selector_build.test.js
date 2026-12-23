// RATIO-INDEPENDENT: the selector compiler against a fake document - which nodes a selector matches,
// and what the build emits. There is no canvas and no browser, so no ratio applies.
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Selectors used while prerendering a site: real results in the built html, loud failure otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
function site(body) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-sel-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'site.json'), '{ "title": "Sel", "lang": "en" }');
  writeFileSync(join(dir, 'src/main.ruu'), `import web;
import ui;
fn main() {
  let r = ui::mount();
  let routes = Vec::from([ui::route("/", "Home", |p: web::Node| {
${body}
  })]);
  ui::outlet(r, routes, |p: web::Node| { ui::h1(p, "Not found"); });
}
`);
  const out = join(dir, 'out');
  const res = spawnSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', dir, `--out=${out}`], { encoding: 'utf8' });
  return { res, out, log: res.stdout + res.stderr };
}
test('query_all / query / closest / matches work during prerender', () => {
  const { res, out, log } = site(`
    ui::h1(p, "Title");
    ui::h1(p, "Second");
    let hs = web::query_all("h1");
    let n = hs.len();
    ui::p(p, "h1s: {n}");
    let first = web::query("h1");
    match first { some(f) => { ui::p(p, "first: {f.text()}"); }, none => { ui::p(p, "no first"); } }
    let c = hs[1].closest("main");
    match c { some(m) => { ui::p(p, "has main"); }, none => { ui::p(p, "no main"); } }
    ui::p(p, "matches: {hs[0].matches("h1")} {hs[0].matches("p")}");
  `);
  assert.equal(res.status, 0, log);
  assert.ok(!/warning/.test(log), log);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, /Title/);
  assert.match(html, /h1s: 2/);
  assert.match(html, /first: Title/);
  assert.match(html, /matches: true false/);
});
test('an unsupported selector fails the build loudly', () => {
  const { res, log } = site(`
    ui::h1(p, "Title");
    let hs = web::query_all("h1:hover");
    ui::p(p, "after");
  `);
  assert.notEqual(res.status, 0, log);
  assert.match(log, /unsupported selector "h1:hover"/);
});
test('built page in Chrome: web::query and web::query_all use the real DOM', async (t) => {
  const { chromeBin, withPage } = await import('../chrome_driver.mjs');
  if (!chromeBin) return t.skip('no chrome');
  const { res, out, log } = site(`
    ui::h1(p, "Title");
    ui::h1(p, "Second");
    let hs = web::query_all("#ui h1, #ui > h1");
    let n = hs.len();
    ui::p(p, "h1s: {n}");
    match web::query("h1") { some(f) => { ui::p(p, "first: {f.text()}"); }, none => { ui::p(p, "no first"); } }
    match web::query(".nope") { some(f) => { ui::p(p, "bad"); }, none => { ui::p(p, "none ok"); } }
  `);
  assert.equal(res.status, 0, log);
  await withPage('file://' + join(out, 'index.html'), async (page) => {
    await new Promise((r) => setTimeout(r, 800));
    const txt = await page.ev('document.body.innerText');
    assert.match(txt, /h1s: 2/); assert.match(txt, /first: Title/); assert.match(txt, /none ok/);
    assert.deepEqual(page.errors, []);
  });
});
