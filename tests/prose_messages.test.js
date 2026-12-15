// A diagnostic quoted in prose is a message the documentation suite cannot run, so it can drift
// silently when the compiler changes its wording - which is what happened to a ruu-fail block during
// the ease work, and would have happened to these without anyone noticing.
//
// This is an inventory, not a ban: the messages below exist inside sentences and table cells where a
// fence would break the page. The count is pinned so that a NEW one fails the build and the author is
// told to quote it in a fence instead. When a message here changes wording, update it and the count
// stays the same; when one is removed, lower the number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// file -> how many prose lines carry a message (`error[CODE]: something`), as of this commit.
const KNOWN = {
  'docs/REFERENCE.md': 7,
  'docs/QUICKSTART.md': 2,
  'docs/SECURITY.md': 1,
  'docs/INSTALL.md': 2,
};

const FENCE = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;
const MESSAGE = /error\[(?:E-[A-Z0-9]+|E\d{4})\]:\s*\S/;

function proseLines(file) {
  const text = readFileSync(join(root, file), 'utf8');
  const prose = [];
  let last = 0;
  let m;
  while ((m = FENCE.exec(text))) {
    prose.push(text.slice(last, m.index));
    last = m.index + m[0].length;
  }
  prose.push(text.slice(last));
  return prose.join('\n').split('\n').filter((line) => MESSAGE.test(line)).map((l) => l.trim());
}

test('the prose-quoted diagnostics are exactly the ones on the list', () => {
  const found = {};
  for (const file of Object.keys(KNOWN)) {
    const lines = proseLines(file);
    if (lines.length) found[file] = lines.length;
  }
  assert.deepEqual(found, KNOWN,
    'a message quoted outside a fence changed: quote the diagnostic in a ruu-fail block so the suite '
    + 'runs it, or update this list if the message itself was reworded');
});
