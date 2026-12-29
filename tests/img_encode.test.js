// img::encode_png / img::encode_jpg: the round trip that proves the encoder, not a smoke test.
//
// The program decodes two real images, encodes each back to PNG, decodes the result again and
// compares every pixel. A solid-colour image would round-trip through almost any bug, so one of the
// two is a 644x404 canvas with real content. The same program is the one that found the glue's
// declaration bug: stbi_write_png_to_func's seventh argument (the stride) is ptrdiff_t, and declaring
// it int left the upper half of its stack slot uninitialised, so the encoder walked pixel rows at a
// garbage address - layout dependent, which is why it looked like heap corruption.
//
// Backends: llvm host runs it. The interpreter and the js backend trap with img::unsupported_backend,
// and the wasm backend refuses at build time, both asserted here so the refusal cannot silently become
// a wrong answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const root = new URL('..', import.meta.url).pathname;
const ruu = join(root, 'bin/ruu.js');
const src = join(root, 'tests/img/roundtrip.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-imgenc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('img::encode_png: two real images round-trip with every pixel identical', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000, cwd: root });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: root });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  // The byte counts are asserted EXACTLY, not just "mismatches=0". The defect this program found
  // was a stride of 139,908,559,667,488 against a true 288: it produced a valid PNG whose content
  // was wrong, and a check on the mismatch count alone would have passed any stride that happened
  // to be plausible. The program embeds its two images as hex so that the SAME file runs on the
  // host and on an Android device - a device test with its own program proves nothing about this
  // one.
  assert.deepEqual(lines, [
    'imgrt coin.png 72x72 png=814 mismatches=0',
    'imgrt ui-demo-canvas.png 644x404 png=15507 mismatches=0',
    'RUU-IMG-ROUNDTRIP-PASS',
  ], r.stdout);
  // The big one is the control: a solid colour round-trips through almost any bug.
  assert.match(lines[1], /^imgrt ui-demo-canvas\.png 644x404 png=15507 mismatches=0$/);
});

test('img::encode_png: the interpreter and the js backend trap, and wasm refuses at build', () => {
  const i = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 60000, cwd: root });
  assert.match(i.stdout + i.stderr, /img::unsupported_backend/);
  // The js backend BUILDS - its refusal is at run time, in std/image.js, not at build like wasm's.
  // So the artifact is built and then executed, and the trap is what proves the refusal.
  const jsOut = join(dir, 'js');
  const j = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${jsOut}`], { encoding: 'utf8', timeout: 120000, cwd: root });
  assert.equal(j.status, 0, (j.stdout + j.stderr).slice(-400));
  const jr = spawnSync(process.execPath, [join(jsOut, 'program.mjs')], { encoding: 'utf8', timeout: 120000, cwd: root });
  assert.match(jr.stdout + jr.stderr, /img::unsupported_backend/);
  const w = spawnSync(process.execPath, [ruu, 'build', src, '--backend=wasm', `--out=${join(dir, 'wasm')}`], { encoding: 'utf8', timeout: 120000, cwd: root });
  assert.notEqual(w.status, 0, 'the wasm backend has to refuse a native decoder at build time');
});
