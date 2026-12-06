// Arabic shaping in pure Ruu (import arabic), end to end. The module has no native code:
// the same contextual letterforms (presentation forms, lam-alef) and the same display-order
// reversal must come out of the interpreter, the js backend and the llvm backend, which is
// what "Arabic text outside native-only paths" means. (Rasterizing the glyphs still needs a
// font engine: that part stays native-only, as GFX.md documents.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./arabic/main.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-arabic-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('arabic: interpreter shapes and reorders', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

test('arabic: js backend shapes and reorders the same', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 60000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

test('arabic: llvm backend shapes and reorders the same', () => {
  // A skip here left the llvm backend unshaped while the run read green; the toolchain is required.
  assert.ok(ZIG, 'the llvm backend needs RUU_ZIG, and a skip would leave this backend unshaped');
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { cwd: dir, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});
