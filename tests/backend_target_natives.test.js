// The std namespaces that only the native llvm targets can serve: img:: (vendored stb_image) and
// text:: (FreeType + HarfBuzz + SheenBidi). A wasm build used to reach the linker and fail with
// "undefined symbol: ruu_std_img_decode", which reads like a broken toolchain rather than like a
// program that asked for something this target cannot do. The build now refuses at the call with
// the same shape sql:: and ffi:: already had, and the backends that keep the names (interpreter,
// js) trap with <ns>::unsupported_backend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getBackend } from '../compiler/backend/index.js';
// The reason sentences come from the std modules, not from a copy here. This file asserts what the
// js build says when it refuses a trap-class call, and the whole point of std_refusals.js is that
// there is one sentence per module; a second copy in a test would drift from it exactly the way the
// hand-kept trap lists did.
import { UNAVAILABLE_REASON as IMG_REASON } from '../std/image.js';
import { UNAVAILABLE_REASON as TEXT_REASON } from '../std/text.js';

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

for (const [name, src, cname, what, reason] of [
  ['img::decode', IMG, 'img::decode', 'img:: decodes with the vendored stb_image', IMG_REASON],
  ['text::font_load', TEXT, 'text::font_load', 'text:: shapes and rasterizes with vendored FreeType', TEXT_REASON],
]) {
  test(`wasm refuses ${name} at the call, not at the linker`, { skip: !zig }, () => {
    const b = build(src, 'wasm');
    assert.notEqual(b.status, 0, 'the build must fail');
    assert.match(b.stderr, new RegExp(`'${cname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' is not in this build target: ${what}`));
    assert.doesNotMatch(b.stderr, /undefined symbol/, 'no linker error should reach the user');
    assert.doesNotMatch(b.stderr, /wasm-ld/, 'no linker output should reach the user');
  });

  // TWO ANSWERS, AND THEY ARE DIFFERENT ON PURPOSE. The interpreter traps at the call with
  // <ns>::unsupported_backend, because it has a registry native that throws. The js backend REFUSES
  // THE BUILD, because this is the trap class - a plain return type, so the only possible outcome
  // there is a trap - and a program whose every run ends in a trap should not build. The sentence the
  // refusal carries is the module's own, read through std_refusals.js, so it cannot drift from the
  // trap's text. Until this row was updated it still asserted the js trap, which is how two rows kept
  // passing judgement on behaviour the ruling had already changed.
  test(`${name}: the interpreter traps with ${name.split('::')[0]}::unsupported_backend, and the js backend refuses the build`, () => {
    const code = `${name.split('::')[0]}::unsupported_backend`;
    const p = join(dir, `t${n++}.ruu`);
    writeFileSync(p, src);
    const interp = spawnSync('node', [ruu, 'run', p], { encoding: 'utf8', env: process.env });
    assert.notEqual(interp.status, 0);
    assert.match(interp.stderr, new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const out = join(dir, `o${n++}`);
    const b = spawnSync('node', [ruu, 'build', p, '--backend=js', `--out=${out}`], { encoding: 'utf8', env: process.env });
    assert.notEqual(b.status, 0, 'the js build must refuse a trap-class call instead of building a program that can only trap');
    const want = `'${cname}' is not in this backend: ${reason}`;
    assert.ok(b.stderr.includes(want), `the refusal must carry the module's own sentence; wanted ${JSON.stringify(want)} in: ${b.stderr}`);
    assert.match(b.stderr, /:\d+:\d+: error\[E-BACKEND\]/, 'the refusal must be located: a file, a line and a column');
    assert.ok(!existsSync(join(out, 'program.mjs')), 'a refused build must not leave a program to run');
  });
}
