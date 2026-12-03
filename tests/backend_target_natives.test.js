// The std namespaces that only the native llvm targets can serve: img:: (vendored stb_image) and
// text:: (FreeType + HarfBuzz + SheenBidi). A wasm build used to reach the linker and fail with
// "undefined symbol: ruu_std_img_decode", which reads like a broken toolchain rather than like a
// program that asked for something this target cannot do. The build now refuses at the call with
// the same shape sql:: and ffi:: already had, and the backends that keep the names (interpreter,
// js) trap with <ns>::unsupported_backend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getBackend } from '../compiler/backend/index.js';

const zig = getBackend('wasm').available().ok;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-tgt-'));
let n = 0;

const IMG = `fn main() {
  let b = binary::from_utf8("not an image");
  let h = img::decode(b);
  if h == 0 { print("zero"); } else { print("nonzero"); }
}
`;
const TEXT = `fn main() {
  let b = binary::from_utf8("not a font");
  let h = text::font_load(b);
  if h == 0 { print("zero"); } else { print("nonzero"); }
}
`;

function build(src, backend, extra = []) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const out = join(dir, `o${n++}`);
  const b = spawnSync('node', [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`, ...extra], { encoding: 'utf8', env: process.env });
  return { ...b, out };
}

for (const [name, src, cname, what] of [
  ['img::decode', IMG, 'img::decode', 'img:: decodes with the vendored stb_image'],
  ['text::font_load', TEXT, 'text::font_load', 'text:: shapes and rasterizes with vendored FreeType'],
]) {
  test(`wasm refuses ${name} at the call, not at the linker`, { skip: !zig }, () => {
    const b = build(src, 'wasm');
    assert.notEqual(b.status, 0, 'the build must fail');
    assert.match(b.stderr, new RegExp(`'${cname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' is not in this build target: ${what}`));
    assert.doesNotMatch(b.stderr, /undefined symbol/, 'no linker error should reach the user');
    assert.doesNotMatch(b.stderr, /wasm-ld/, 'no linker output should reach the user');
  });

  test(`${name}: the interpreter and the js backend trap with ${name.split('::')[0]}::unsupported_backend`, () => {
    const code = `${name.split('::')[0]}::unsupported_backend`;
    const p = join(dir, `t${n++}.ruu`);
    writeFileSync(p, src);
    const interp = spawnSync('node', [ruu, 'run', p], { encoding: 'utf8', env: process.env });
    assert.notEqual(interp.status, 0);
    assert.match(interp.stderr, new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const out = join(dir, `o${n++}`);
    const b = spawnSync('node', [ruu, 'build', p, '--backend=js', `--out=${out}`], { encoding: 'utf8', env: process.env });
    assert.equal(b.status, 0, b.stderr);
    const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.notEqual(js.status, 0);
    assert.match(js.stderr, new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
}
