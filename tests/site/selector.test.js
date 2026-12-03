// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The prerender DOM's selector engine (compiler/site/selector.js and fake_dom.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDocument } from '../../compiler/site/fake_dom.js';
import { SelectorError } from '../../compiler/site/selector.js';

function page() {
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
      mk('li', { 'data-k': 'a' }, ['one']), mk('li', { 'data-k': 'b', class: 'sel' }, ['two']), mk('li', { 'data-k': 'c' }, ['three']),
    ]),
    mk('p', {}, [mk('a', { href: '/x/1' }, ['x']), mk('a', { href: 'http://e.com' }, ['e'])]),
    mk('div', {}),
  ]);
  doc.ui.appendChild(tree);
  return { doc, tree };
}
const tags = (l) => l.map((e) => e.localName + (e.getAttribute('data-k') ? ':' + e.getAttribute('data-k') : '')).join(' ');

test('element and document queries: tag, id, class, attribute, combinators, lists', () => {
  const { doc, tree } = page();
  assert.equal(tags(tree.querySelectorAll('li')), 'li:a li:b li:c');
  assert.equal(tags(doc.querySelectorAll('#app > ul > li.sel')), 'li:b');
  assert.equal(tags(tree.querySelectorAll('h1.title.big, p a')), 'h1 a a');
  assert.equal(tags(tree.querySelectorAll('a[href^="/"]')), 'a');
  assert.equal(tags(tree.querySelectorAll('a[href$=".com"]')), 'a');
  assert.equal(tags(tree.querySelectorAll('li[data-k=b] + li')), 'li:c');
  assert.equal(tags(tree.querySelectorAll('li.sel ~ li')), 'li:c');
  assert.equal(tags(tree.querySelectorAll('li:first-child, li:last-child')), 'li:a li:c');
  assert.equal(tags(tree.querySelectorAll('li:nth-child(2n+1)')), 'li:a li:c');
  assert.equal(tags(tree.querySelectorAll('li:not(.sel)')), 'li:a li:c');
  assert.equal(tags(tree.querySelectorAll('div:empty')), 'div');
  assert.equal(doc.querySelector('h1').textContent, 'Hi');
  assert.equal(doc.querySelector('nothing'), null);
});

test('closest and matches', () => {
  const { tree } = page();
  const li = tree.querySelector('li.sel');
  assert.equal(li.closest('ul').localName, 'ul');
  assert.equal(li.closest('#app').id, 'app');
  assert.equal(li.closest('table'), null);
  assert.equal(li.matches('ul > li[data-k="b"]'), true);
  assert.equal(li.matches('p li'), false);
});

test('an unsupported selector throws and is recorded on the document', () => {
  const { doc, tree } = page();
  for (const sel of ['li:hover', 'a::before', 'li[a="b" i]', 'svg|a', ':root', '>li']) {
    assert.throws(() => tree.querySelectorAll(sel), SelectorError, sel);
  }
  assert.ok(doc.selectorErrors.length >= 5);
  assert.match(doc.selectorErrors[0], /unsupported selector "li:hover"/);
});
