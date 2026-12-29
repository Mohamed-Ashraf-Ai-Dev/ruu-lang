// The four browser tests read the page's output out of a chrome --dump-dom capture. The capture is
// serialized HTML, so the text in it is escaped. A name compared without unescaping is compared
// against a string the program never printed, and the test reports the name missing when it printed
// fine - which is exactly the red this helper was written after: `ok rotate 90 -> b=1` arrives as
// `ok rotate 90 -&gt; b=1`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { outText } from './helpers/dump-dom.mjs';

// Captured from chrome --headless=new --dump-dom on a page whose <pre id="out"> held these lines.
// It escapes <, > and & in a text node and leaves " and ' alone, so the ">" and "&" cases are the
// ones that bite today; the entity forms are covered below because a serializer may start escaping
// quotes and a name comparison must not silently break when it does.
const CAPTURED = '<html><body><pre id="out">ok rotate 90 -&gt; b=1\nok say "hi" &amp; bye\nok a &lt; b\n</pre></body></html>';

// The expression the four tests used before this helper, kept so the defect is pinned by a test
// rather than described in a comment. If a site is ever reverted to it, this is what it costs.
const beforeHelper = (html) => {
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(html);
  return (m ? m[1] : '').replace(/<[^>]+>/g, '');
};

test('a name with a > in it survives the trip through --dump-dom', () => {
  assert.match(outText(CAPTURED), /^ok rotate 90 -> b=1$/m);
});

test('a name with a & and a quote in it survives the trip', () => {
  assert.match(outText(CAPTURED), /^ok say "hi" & bye$/m);
  assert.match(outText(CAPTURED), /^ok a < b$/m);
});

test('the extraction used before this helper cannot see those names', () => {
  assert.ok(!/^ok rotate 90 -> b=1$/m.test(beforeHelper(CAPTURED)), 'the old expression must not match a name containing >');
  assert.ok(!/^ok say "hi" & bye$/m.test(beforeHelper(CAPTURED)), 'the old expression must not match a name containing &');
  assert.ok(!/^ok a < b$/m.test(beforeHelper(CAPTURED)), 'the old expression must not match a name containing <');
  // and the helper does, on the same input, so the two assertions are about the extraction and not
  // about the input
  assert.match(outText(CAPTURED), /^ok a < b$/m);
});

test('a quote entity is unescaped, in both directions', () => {
  const quoted = '<pre id="out">ok say &quot;hi&quot;</pre>';
  assert.match(outText(quoted), /^ok say "hi"$/m);
  assert.ok(!/^ok say "hi"$/m.test(beforeHelper(quoted)), 'the old expression leaves &quot; in place');
});

test('an ampersand that was already an entity is not unescaped twice', () => {
  assert.match(outText('<pre id="out">ok a &amp;gt; b</pre>'), /^ok a &gt; b$/m);
});

// THE CASE NO OTHER ONE REACHES, and the one a file in this tree got wrong: a page that PRINTS the
// five characters "&gt;". Chrome escapes the ampersand, so the dump holds "&amp;gt;". Correct
// unescaping returns what the page printed; unescaping &amp; first and then &gt; returns ">", a
// character the page never printed. canvas_ratio_units parsed this capture its own way with the
// wrong order and passed anyway, because no page printed a literal entity - so the order was a
// convention rather than a property, and nothing could have failed.
test('the unescape order is pinned, because the wrong order prints a character the page never did', () => {
  const printed = '<pre id="out">ok literal &amp;gt; b=1</pre>';
  const ampFirst = (html) => {
    const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(html);
    return (m ? m[1] : '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  };
  assert.match(outText(printed), /^ok literal &gt; b=1$/m, 'the helper returns what the page printed');
  assert.match(ampFirst(printed), /^ok literal > b=1$/m, 'and the wrong order is shown to be wrong, not described');
  assert.ok(!/^ok literal > b=1$/m.test(outText(printed)), 'the helper must never produce the character the page never printed');
});

test('a page with no output yields an empty string rather than throwing', () => {
  assert.equal(outText('<html><body><p>nothing</p></body></html>'), '');
  assert.equal(outText(''), '');
});
