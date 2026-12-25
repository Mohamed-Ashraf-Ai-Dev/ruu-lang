// A face that arrives through sysfont must carry GSUB and GDEF: they hold Arabic's positional forms,
// and without them a letter can only be drawn in its base shape - every word reads as its letters
// standing apart. The module kept head/maxp/hhea/hmtx/cmap/OS/2 and dropped both, so every device
// face had no substitutions, and a phone drew a prayer screen with every letter isolated while a demo
// with a bundled Amiri joined correctly. This row is what would have caught it before the phone did.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/sysfont_tables.ruu', import.meta.url).pathname;

test('sysfont: GSUB and GDEF survive the table filter, outlines stay opt-in', () => {
  const r = spawnSync('node', [ruu, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const o = String(r.stdout);
  assert.match(o, /keeps GSUB=true GDEF=true/);
  assert.match(o, /keeps cmap=true hmtx=true/);
  // metrics must not drag a 15 MB CFF table in, and asking for outlines must
  assert.match(o, /keeps CFF=false glyf=false/);
  assert.match(o, /outlines keeps CFF=true glyf=true/);
});
