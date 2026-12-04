// Coordinates you draw at are coordinates you hit at. kit::layout assigns every box a rect in the
// program's own space, kitdraw paints at that rect, and kit::hit takes a point in that same space,
// so a widget at (x, y) is hit at (x, y) with no arithmetic. A tap device owner reported having to tap
// "above the button"; the cause was an app that subtracted a margin by hand. This pins the contract:
// a hit at the centre of a laid-out button finds it, and a hit 40 px above its top edge does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-hitspace-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a widget laid out at (x, y) is hit at (x, y), and 40 px above it is not', () => {
  const app = join(dir, 'main.ruu');
  // Built through kitbutton::button, so the test uses the same box a real app does.
  writeFileSync(app, `import kit;
import kitbutton;

fn main() {
  var root = kit::box_col(24, kit::pad(48));
  kit::add(&mut root, kitbutton::button("Run", 7, kit::fill(1), kit::fixed(120), &kitbutton::default_style()));
  kit::layout(&mut root, 1080, 2123);
  let r = root.children[0].rect;
  let cx = r.x + r.w / 2;
  let cy = r.y + r.h / 2;
  print("rect " + to_string(r.x) + " " + to_string(r.y) + " " + to_string(r.w) + " " + to_string(r.h));
  print("centre " + to_string(kit::hit(&root, cx, cy)));
  print("top-left " + to_string(kit::hit(&root, r.x, r.y)));
  print("bottom-right-inside " + to_string(kit::hit(&root, r.x + r.w - 1, r.y + r.h - 1)));
  print("40 above " + to_string(kit::hit(&root, cx, r.y - 40)));
  print("40 below " + to_string(kit::hit(&root, cx, r.y + r.h + 40)));
}
`);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', '--module-root=compiler/stdruu', app], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = Object.fromEntries(r.stdout.trim().split('\n').map((l) => [l.slice(0, l.lastIndexOf(' ')), l.slice(l.lastIndexOf(' ') + 1)]));
  assert.equal(lines['centre'], '7', r.stdout);
  assert.equal(lines['top-left'], '7', r.stdout);
  assert.equal(lines['bottom-right-inside'], '7', r.stdout);
  assert.equal(lines['40 above'], '0', r.stdout);
  assert.equal(lines['40 below'], '0', r.stdout);
});
