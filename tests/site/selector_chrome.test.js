// RATIO-INDEPENDENT: the same selectors against a real DOM in Chrome, comparing matches rather than
// pixels. It runs at the driver's default ratio and would give the same answer at any ratio, because
// what it reads is which elements matched.
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The selector engine against headless Chrome: same DOM, same selectors, same matches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeDocument, serialize } from '../../compiler/site/fake_dom.js';
import { withPage, chromeBin } from '../chrome_driver.mjs';

const doc = makeDocument();
const mk = (tag, attrs = {}, kids = []) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of kids) e.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
  return e;
};
const tree = mk('main', { id: 'app' }, [
  mk('h1', { class: 'title big' }, ['Hi']),
  mk('ul', { class: 'list' }, [
    mk('li', { 'data-k': 'a' }, ['one']), mk('li', { 'data-k': 'b', class: 'sel' }, ['two']), mk('li', { 'data-k': 'c', lang: 'en-US' }, ['three']),
    mk('li', { 'data-k': 'd', class: 'x sel' }, [mk('b', {}, ['bold'])]),
  ]),
  mk('p', { title: 'a b c' }, [mk('a', { href: '/x/1' }, ['x']), mk('a', { href: 'http://e.com' }, ['e'])]),
  mk('div', {}), mk('div', { class: 'u', 'data-n': '' }, [mk('span', {})]),
]);
doc.ui.appendChild(tree);
const sels = ['li', '#app', '.sel', 'li.sel', '.x.sel', '[data-k]', '[data-k=b]', '[data-k="c"]', 'p[title~=b]', 'li[lang|=en]', 'a[href^="/"]',
  'a[href$=".com"]', 'a[href*="e.c"]', 'main li', 'main > li', 'ul > li', '#app > ul > li.sel', 'h1 + ul', 'h1 ~ div', 'li + li', 'li ~ li',
  'h1, a', 'li:first-child', 'li:last-child', 'li:only-child', 'span:only-child', 'li:nth-child(2)', 'li:nth-child(odd)', 'li:nth-child(2n+1)',
  'div:empty', 'li:not(.sel)', '*', 'ul *', 'li b', '[data-n]', '[data-n=""]', 'nothing', 'LI'];

test('fake_dom selectors give the same elements as Chrome', { skip: !chromeBin }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-selchr-'));
  writeFileSync(join(dir, 'p.html'), `<!doctype html><html><body>${serialize(tree)}</body></html>`);
  // identify elements by document order index
  const ours = {};
  const all = tree.querySelectorAll('*');
  for (const s of sels) ours[s] = tree.querySelectorAll(s).map((e) => all.indexOf(e)).join(',');
  let theirs;
  await withPage('file://' + join(dir, 'p.html'), async (page) => {
    theirs = await page.ev(`(() => { const all = [...document.querySelectorAll('*')].filter(e => e.closest('#app')); const o = {};
      for (const s of ${JSON.stringify(sels)}) o[s] = [...document.getElementById('app').querySelectorAll(s)].map(e => all.indexOf(e)).join(','); return o; })()`);
  });
  // Chrome's #app subtree order starts at main (index 0); ours: querySelectorAll('*') on tree excludes main.
  for (const s of sels) {
    const ch = theirs[s].split(',').filter(Boolean).map(Number);
    // Chrome's own scoped query: shift by one because 'all' includes main itself
    const mine = ours[s].split(',').filter(Boolean).map((n) => Number(n) + 1);
    assert.deepEqual(mine, ch, `selector ${s}`);
  }
});
