// gfx::draw_text is renamed, and the old name is refused by name rather than aliased.
//
// Two things this holds:
//   1. A program that calls gfx::draw_text does not compile, and the error names BOTH
//      gfx::draw_text_bitmap and font::draw. An alias would keep the trap and hide it behind a
//      deprecation nobody reads; the point of the rename is that the mistake costs one compile and
//      teaches the fix.
//   2. The bitmap path itself is unchanged: the same program drawing through draw_text_bitmap
//      produces the same frame it produced before the rename, pinned by checksum. A rename that
//      quietly changed the pixels would be a different change wearing this one's name.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;

const OLD = `import gfx;

fn main() {
  var c = gfx::new_canvas(80, 24);
  gfx::draw_text(&mut c, "hi", 2, 2, 1, gfx::rgb(0, 0, 0));
}
`;

const NEW = `import gfx;

fn main() {
  var c = gfx::new_canvas(80, 24);
  gfx::clear(&mut c, gfx::rgb(255, 255, 255));
  gfx::draw_text_bitmap(&mut c, "Hello 123", 2, 2, 2, gfx::rgb(0, 0, 0));
  print("checksum=" + to_string(gfx::checksum(&c)));
}
`;

function dir(src) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rename-'));
  writeFileSync(join(d, 'p.ruu'), src);
  return { d, file: join(d, 'p.ruu') };
}

test('the old name is refused, and the error names the new one and the text call', () => {
  const { d, file } = dir(OLD);
  const r = spawnSync('node', [ruu, 'check', file, `--module-root=${gpu}`], { encoding: 'utf8', cwd: d });
  assert.notEqual(r.status, 0, 'a program calling gfx::draw_text must not compile');
  const out = String(r.stderr) + String(r.stdout);
  assert.match(out, /'gfx::draw_text' was renamed to 'gfx::draw_text_bitmap'/, out);
  assert.match(out, /font::draw/, 'the message must name the text call, not only the new bitmap name');
});

test('the bitmap path draws the frame it drew before the rename', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const { d, file } = dir(NEW);
  const b = spawnSync('node', [ruu, 'build', file, '-o', join(d, 'b'), '--backend=llvm', `--link=${SHIM}`, `--module-root=${gpu}`],
    { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'b', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '80', SHIM_H: '24' } }).stdout);
  // The value the same program printed through draw_text before the rename.
  assert.match(out, /checksum=3274296623\b/, `the bitmap frame changed:\n${out}`);
});
