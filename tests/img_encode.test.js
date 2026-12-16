// img::encode_png: the pixels a program sets come back as a PNG that the module's own decoder reads, byte
// for byte in the same packed order. The round trip is the assertion, not the PNG bytes: stb_image_write's
// output is its own business (a zlib stream at compression level 8), and pinning it would pin the encoder
// instead of our contract. The length is checked only as "a real PNG, not a stub".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-imgenc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROG = `fn main() {
  let h = img::create(2, 2);
  if h <= 0 { print("create failed"); return; }
  print(to_string(img::set_px(h, 0, 0, 0xFF0000FF)));
  print(to_string(img::set_px(h, 1, 0, 0x00FF00FF)));
  print(to_string(img::set_px(h, 0, 1, 0x0000FFFF)));
  print(to_string(img::set_px(h, 1, 1, 0xFFFFFFFF)));
  print(to_string(img::set_px(h, 9, 9, 0xFFFFFFFF)));
  print("|");
  match img::encode_png(h) {
    Ok(b) => {
      print(to_string(binary::len(b)));
      print("|");
      let d = img::decode(b);
      print(to_string(img::width(d)) + "x" + to_string(img::height(d)));
      print("|");
      print(to_string(img::px(d, 0, 0)) + " " + to_string(img::px(d, 1, 0)) + " " + to_string(img::px(d, 0, 1)) + " " + to_string(img::px(d, 1, 1)));
      img::free(d);
    }
    Err(e) => { print("err " + e.code); }
  }
  img::free(h);
}
`;

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'set RUU_ZIG to the zig binary';

test('a created image encodes to a PNG its own decoder reads back pixel for pixel', { skip, timeout: 180000 }, () => {
  const file = join(dir, 'enc.ruu');
  writeFileSync(file, PROG);
  const out = join(dir, 'llvm');
  const built = spawnSync(process.execPath, [ruu, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const parts = r.stdout.split('|').map((x) => x.trim());
  const [sets, len, dims, pixels] = parts;
  assert.equal(sets, '1\n1\n1\n1\n0', 'four in-range pixels set, the out-of-range one refused');
  assert.ok(Number(len) > 60, `a real PNG, not a stub: ${len} bytes`);
  assert.equal(dims, '2x2', 'the encoder wrote the image the handle held');
  assert.equal(pixels, '4278190335 16711935 65535 4294967295', 'every pixel survives encode and decode');
});

test('encode_png refuses a handle that is not live, and the refusal is a named Err', { skip, timeout: 180000 }, () => {
  const file = join(dir, 'bad.ruu');
  writeFileSync(file, `fn main() {
  match img::encode_png(0) {
    Ok(b) => { print("ok " + to_string(binary::len(b))); }
    Err(e) => { print("err " + e.code); }
  }
}
`);
  const out = join(dir, 'llvm2');
  const built = spawnSync(process.execPath, [ruu, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), 'err img::bad_handle');
});
