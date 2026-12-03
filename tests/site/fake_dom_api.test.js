// The prerender DOM supports the DOM calls the web host exposes to Ruu programs:
// insertBefore, prepend, replaceWith, cloneNode, createElementNS and dataset. Without them a
// site calling web::insert_before / web::replace / web::clone / web::dataset_* during
// prerendering failed the route with "x is not a function".
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDocument, serialize } from '../../compiler/site/fake_dom.js';

test('insertBefore, prepend and replaceWith keep child order', () => {
  const doc = makeDocument();
  const ul = doc.createElement('ul');
  const a = doc.createElement('li'); a.textContent = 'a';
  const b = doc.createElement('li'); b.textContent = 'b';
  const c = doc.createElement('li'); c.textContent = 'c';
  ul.appendChild(a); ul.appendChild(c);
  ul.insertBefore(b, c);
  assert.deepEqual(ul.children.map((x) => x.textContent), ['a', 'b', 'c']);
  const z = doc.createElement('li'); z.textContent = 'z';
  ul.prepend(z);
  assert.deepEqual(ul.children.map((x) => x.textContent), ['z', 'a', 'b', 'c']);
  const bb = doc.createElement('li'); bb.textContent = 'B';
  b.replaceWith(bb);
  assert.deepEqual(ul.children.map((x) => x.textContent), ['z', 'a', 'B', 'c']);
  assert.equal(b.parentNode, null);
  assert.equal(serialize(ul), '<ul><li>z</li><li>a</li><li>B</li><li>c</li></ul>');
});

test('cloneNode(deep) copies attrs, styles, props and the subtree', () => {
  const doc = makeDocument();
  const d = doc.createElement('div');
  d.setAttribute('class', 'card');
  d.style.setProperty('color', 'red');
  d.value = 'v1';
  const s = doc.createElement('span'); s.textContent = 'inside';
  d.appendChild(s);
  const shallow = d.cloneNode(false);
  assert.equal(shallow.childNodes.length, 0);
  assert.equal(shallow.getAttribute('class'), 'card');
  const deep = d.cloneNode(true);
  assert.equal(deep.childNodes.length, 1);
  assert.equal(deep.firstChild.textContent, 'inside');
  assert.notEqual(deep.firstChild, s, 'the clone is a copy, not the same node');
  assert.equal(deep.style.getPropertyValue('color'), 'red');
  assert.equal(deep.value, 'v1');
  // Mutating the copy leaves the original alone.
  deep.firstChild.textContent = 'changed';
  assert.equal(s.textContent, 'inside');
});

test('dataset maps camelCase to data-kebab-case attributes both ways', () => {
  const doc = makeDocument();
  const d = doc.createElement('div');
  d.dataset.userId = '42';
  assert.equal(d.getAttribute('data-user-id'), '42');
  assert.equal(d.dataset.userId, '42');
  d.setAttribute('data-role', 'admin');
  assert.equal(d.dataset.role, 'admin');
  assert.equal(d.dataset.missing, undefined);
  delete d.dataset.userId;
  assert.equal(d.getAttribute('data-user-id'), null);
  assert.equal(serialize(d), '<div data-role="admin"></div>');
});

test('createElementNS makes a normal serializable element', () => {
  const doc = makeDocument();
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M0 0L1 1');
  svg.appendChild(path);
  assert.equal(serialize(svg), '<svg><path d="M0 0L1 1"></path></svg>');
});

test('insertBefore with a foreign reference node throws, append order survives', () => {
  const doc = makeDocument();
  const p = doc.createElement('div');
  const other = doc.createElement('div');
  const c = doc.createElement('span');
  assert.throws(() => p.insertBefore(c, other));
  assert.equal(p.childNodes.length, 0);
});
