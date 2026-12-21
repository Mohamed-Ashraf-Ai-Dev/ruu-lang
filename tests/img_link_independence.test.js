// A program with no image code must not carry the image encoder's link dependency.
//
// The runtime object is one object every program links. When img::encode_png/encode_jpg entered it
// unconditionally, ruu_rt.o referenced stbi_write_png_to_func and stbi_write_jpg_to_func even for a
// program that never mentions img::, and anything that linked that object without libstb stopped
// linking - the string probe in tests/string_second_store.test.js was the first to say so. The fix
// is a real conditional (RUU_IMG, defined only when the program's IR calls a ruu_std_img_* native),
// not a stub: the encoder is absent from a non-image program's object, not present and failing later.
//
// Both directions are asserted, because a gate that never opens is also a bug: the negative control
// would pass if img:: were simply broken for everybody. So a non-image program's object has no stbi
// symbol at all and links on its own, and an image program's object does reference the writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = ZIG ? false : 'needs RUU_ZIG';
const dir = mkdtempSync(join(tmpdir(), 'ruu-imgindep-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PLAIN = resolve('tests/string-second-store/one.ruu');
const IMAGE = resolve('tests/img/roundtrip.ruu');

function build(file, out) {
  const b = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG, RUU_KEEP_RT: '1' }, timeout: 240000,
  });
  assert.equal(b.status, 0, `build failed for ${file}: ${b.stderr || b.stdout}`);
  return join(out, 'ruu_rt.o');
}

function undefinedSymbols(obj) {
  const nm = spawnSync('nm', ['-u', obj], { encoding: 'utf8' });
  assert.equal(nm.status, 0, `nm -u ${obj}: ${nm.stderr}`);
  return nm.stdout.split('\n').map((l) => l.trim().replace(/^U\s+/, '')).filter(Boolean);
}

test('a program with no image code: its runtime object references no stb symbol and links alone', { skip }, () => {
  const obj = build(PLAIN, join(dir, 'plain'));
  const stbi = undefinedSymbols(obj).filter((s) => /^stbi_/.test(s));
  assert.deepEqual(stbi, [], `ruu_rt.o for a program with no image code still references ${stbi.join(', ')}`);
  // It links and runs with nothing but libc: no libstb on the command line, which is the whole point.
  const main = join(dir, 'main.c');
  writeFileSync(main, 'int main(void) { return 0; }\n');
  const exe = join(dir, 'plain-link');
  const cc = spawnSync(ZIG, ['cc', '-O1', main, obj, '-o', exe], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `linking ruu_rt.o without libstb failed: ${cc.stderr}`);
  const r = spawnSync(exe, [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('the gate opens: a program that uses img:: still carries the encoder', { skip }, () => {
  const obj = build(IMAGE, join(dir, 'image'));
  const undef = undefinedSymbols(obj);
  for (const sym of ['stbi_write_png_to_func', 'stbi_write_jpg_to_func', 'stbi_load_from_memory']) {
    assert.ok(undef.includes(sym), `an image program's runtime object must reference ${sym}; RUU_IMG did not turn the encoder on`);
  }
});
