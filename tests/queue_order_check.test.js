// A QUEUE ENTRY THAT IS NOT IN THE ORDER IS NOT A QUEUE POSITION, IT IS A NOTE. canvas-units was
// routed, written into QUEUE.md and then sat below the fold while 65 commits went past, because the
// list the lane executes from is the ORDER line and the entry was not on it. So the two lists are
// checked against each other, and the check is proved in both directions here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'queue-order-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function check(text) {
  const file = join(dir, `q-${n++}.md`);
  writeFileSync(file, text);
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/queue-order-check.mjs'), '--file', file], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const live = (order, entries) => `# Queue\n\nORDER: ${order}\n\n${entries}\n\n## History from 25 Dec (below)\n- feat/already-landed 1234abcd\n`;

test('RED when a live entry is not in the ORDER line, and the message names it', () => {
  const v = check(live('fix/aaa -> fix/bbb', '- READY: fix/aaa 1111aaaa\n- READY: fix/bbb 2222bbbb\n- READY: fix/canvas-units-recut 2af650eb'));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /1 of 3 live entries/);
  assert.match(v.out, /fix\/canvas-units-recut/);
});

test('GREEN when every live entry appears in the ORDER line', () => {
  const v = check(live('fix/aaa -> fix/bbb -> fix/canvas-units-recut', '- READY: fix/aaa\n- READY: fix/bbb\n- READY: fix/canvas-units-recut'));
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /OK - all 3 live entries/);
});

test('GREEN on an entry matched by its sha, and on a landed or held one, because neither is an omission', () => {
  const v = check(live('fix/aaa 1111aaaa1111', '- READY: fix/aaa 1111aaaa1111bbbb\n- LANDED 26 Dec: fix/zzz\n- HELD BY THE PARENT: guard/nope, do not open'));
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /settled {2}fix\/zzz/);
});

test('RED when there is no ORDER line at all, because then every entry is a note', () => {
  const v = check(`# Queue\n\n- READY: fix/aaa\n`);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /no ORDER line/);
});

test('RED when it cannot see any entries, because that is not the same as the queue being empty', () => {
  const v = check(`# Queue\n\nORDER: nothing\n\nNo bullets here.\n`);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /no entries found/);
});

test('RED on a branch name with no prefix, because the pattern is not the arbiter of what exists', () => {
  // canvas-units-recut was a live branch with no prefix and a special case in the pattern that kept it
  // alive. The clause is deleted and the branch renamed fix/canvas-units-recut, so an unprefixed name
  // now fails loudly instead of vanishing - the matcher can only make an entry loud, never invisible.
  const v = check(live('fix/aaa', '- READY: fix/aaa\n- READY: unprefixed-branch 2af650eb'));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /could not examine them/);
  assert.match(v.out, /unprefixed-branch/);
});

test('RED when a live entry names no branch ref and no .patch/.bundle, because a note is not a position', () => {
  // The check cannot tell whether the ORDER names something it cannot see, so it must say so rather
  // than skip it. This is the defect that let an entry called "tools/identity-check" go unexamined.
  const v = check(live('fix/aaa', '- READY: fix/aaa\n- READY: the identity rule at branch-cut time'));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /could not examine them/);
  assert.match(v.out, /the identity rule at branch-cut time/);
});

test('RED when the ORDER names a ref that no live entry names, because that is a ghost position', () => {
  const v = check(live('fix/aaa -> fix/ghost', '- READY: fix/aaa'));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /ghost position/);
  assert.match(v.out, /fix\/ghost/);
});

test('GREEN when an OWED block names work that has no branch yet, because owed is not a position', () => {
  const v = check(`${live('fix/aaa', '- READY: fix/aaa')}\nOWED, NO REF YET:\n- a thing nobody has cut yet\n\nBASE CHECK: fine\n`);
  assert.equal(v.status, 0, v.out);
});

test('RED when a segment of the ORDER names no live entry, whatever the name looks like', () => {
  // A ghost whose name matches no pattern is invisible to the ref comparison, so the segment itself is
  // the unit: the ORDER must point at something the queue carries, and the question needs no vocabulary.
  const v = check(live('fix/aaa -> some-position-nobody-wrote', '- READY: fix/aaa'));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /name no live entry/);
  assert.match(v.out, /some-position-nobody-wrote/);
});

test('an arrow inside a parenthesis does not split the ORDER, because that is prose', () => {
  const v = check(live('fix/aaa (the route string -> binary::from_utf8 -> binary::get) -> fix/bbb', '- READY: fix/aaa\n- READY: fix/bbb'));
  assert.equal(v.status, 0, v.out);
});
