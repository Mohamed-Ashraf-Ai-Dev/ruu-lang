// web::set_html / set_html_unsafe / append_html / prepend_html go through the web host's
// sanitizer, which parses with DOMParser, and through innerHTML for the unsafe variant. Node
// has no DOMParser, so the prerender DOM ships a small HTML parser (fake_dom.parseInto) plus a
// makeDOMParser stand-in. These tests pin the parser behaviors the sanitizer relies on and the
// fragment/innerHTML pieces the host calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDocument, serialize, parseInto, makeDOMParser } from '../../compiler/site/fake_dom.js';

const parse = (doc, html) => {
  const body = doc.createElement('body');
  parseInto(body, html, { text: (d) => doc.createTextNode(d), element: (t) => doc.createElement(t) });
  return body;
};

test('parses nested elements, attributes and text', () => {
  const doc = makeDocument();
  const b = parse(doc, `<div class="a b" data-x='1' disabled>hi <b>bold</b><img src=x.png></div>`);
  assert.equal(serialize(b), '<body><div class="a b" data-x="1" disabled>hi <b>bold</b><img src="x.png"></div></body>');
});

test('implied end tags match the browser for li, p and table cells', () => {
  const doc = makeDocument();
  const b = parse(doc, '<ul><li>one<li>two</ul><p>a<div>b</div><table><tr><td>1<td>2<tr><td>3</table>');
  assert.equal(serialize(b),
    '<body><ul><li>one</li><li>two</li></ul><p>a</p><div>b</div><table><tr><td>1</td><td>2</td></tr><tr><td>3</td></tr></table></body>');
});

test('character references decode, and a stray close tag is ignored', () => {
  const doc = makeDocument();
  const b = parse(doc, '<p>fish &amp; &lt;chips&gt; &#65;&#x42;</p></div><p title="a &quot;b&quot;">x</p>');
  assert.equal(serialize(b), '<body><p>fish &amp; &lt;chips&gt; AB</p><p title="a &quot;b&quot;">x</p></body>');
});

test('script content is raw text and unclosed elements close at the end', () => {
  const doc = makeDocument();
  const b = parse(doc, '<script>if (a < b) { x(); }</script><div><span>open');
  assert.equal(serialize(b), '<body><script>if (a < b) { x(); }</script><div><span>open</span></div></body>');
});

test('makeDOMParser folds the doctype/html/body wrapper the web host adds', () => {
  const doc = makeDocument();
  const parsed = new (makeDOMParser(doc))().parseFromString('<!doctype html><body><b>hi</b> there', 'text/html');
  assert.equal(parsed.body.localName, 'body');
  assert.equal(serialize(parsed.body), '<body><b>hi</b> there</body>');
});

test('innerHTML set parses, get serializes, and fragments move their children', () => {
  const doc = makeDocument();
  const d = doc.createElement('div');
  d.innerHTML = '<ul><li>a<li>b</ul>';
  assert.equal(d.innerHTML, '<ul><li>a</li><li>b</li></ul>');
  const f = doc.createDocumentFragment();
  const x = doc.createElement('i'); x.textContent = 'x';
  const y = doc.createElement('u'); y.textContent = 'y';
  f.appendChild(x); f.appendChild(y);
  d.prepend(f);
  assert.equal(f.childNodes.length, 0); // the fragment is empty after the move
  assert.equal(d.innerHTML, '<i>x</i><u>y</u><ul><li>a</li><li>b</li></ul>');
  // insertBefore with a fragment inserts at the right spot.
  const g = doc.createDocumentFragment();
  const z = doc.createElement('b'); z.textContent = 'z';
  g.appendChild(z);
  d.insertBefore(g, d.childNodes[1]);
  assert.equal(d.innerHTML, '<i>x</i><b>z</b><u>y</u><ul><li>a</li><li>b</li></ul>');
  // attributes view for the sanitizer's walk
  const el = d.querySelector('ul');
  el.setAttribute('data-k', 'v');
  assert.deepEqual(el.attributes, [{ name: 'data-k', value: 'v' }]);
});
