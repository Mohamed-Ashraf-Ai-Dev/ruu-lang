// THE LIMIT, PINNED. A box with a background paints the rect the layout gave it and does NOT clip
// its children to it: a child bigger than its parent paints outside the parent. kit has no metrics
// and no overflow rule, so a box whose background has to grow with its content must be given the
// right box by the app - kitdraw is not going to measure it.
//
// A limit pinned by a test is a decision; a limit that is only written down is a note someone will
// contradict in a month. If someone teaches kitdraw to clip, this test fails and the header of
// kitdraw.ruu has to change with it.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
test('a child paints outside its parent, and the parent does not clip it', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitlimit-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kitdraw/overflow.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '220', SHIM_H: '220' } }).stdout);
  const num = (k) => Number(new RegExp(`${k}=(\\d+)`).exec(out)[1]);
  const page = num('page'), card = num('card_bg'), over = num('over');

  // the layout put the card where the test says it did
  assert.equal(num('card_x'), 20);
  assert.equal(num('card_y'), 20);
  assert.equal(num('card_w'), 100);
  assert.equal(num('card_h'), 100);

  // the card paints its own rect ...
  assert.equal(num('px_60_25'), card, 'the card did not paint inside its own rect');
  // ... respects its rounded corner ...
  assert.equal(num('px_22_22'), page, 'the rounded corner is filled');
  // ... and DOES NOT CLIP ITS CHILD: (150,150) is outside the card's 100x100 box and the child's
  // colour is there. This is the limit. If it ever stops being true, this line is the one to change.
  assert.equal(num('px_150_150'), over, 'the child is clipped to the parent: the documented limit changed');
});
