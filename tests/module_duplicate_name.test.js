// TWO MODULE ROOTS THAT BOTH DEFINE THE SAME NAME IS A REFUSAL, AND THIS PINS ITS MESSAGE.
//
// The loader refuses a name defined by more than one file across the entry directory and the declared
// module roots (compiler/modules/loader.js, the "defined more than once" diagnostic). That refusal fired
// in anger on 1 Jan 2027: a job named two roots that each defined the same module and the build died
// with it. Nothing in the tree asserted the sentence, so a refactor of the loader could have deleted it
// and every gate would have stayed green until a job happened to name two roots again.
//
// tests/modules.test.js covers the SUFFIX case (a/gfx.wasm.ruu against b/gfx.wasm.ruu, asserting the
// E0402 code and "for wasm"). This file covers the plain name - a/gfx.ruu against b/gfx.ruu with no
// backend suffix - and asserts the sentence and BOTH PATHS, because a test that only asserts a non-zero
// exit keeps passing if the loader starts refusing for a different reason.
//
// THE SECOND TEST IS THE CONTROL: the same program with ONE root builds and runs. Without it, the first
// test would pass just as happily on a broken fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFile, runFile } from '../compiler/interpreter/interpreter.js';

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dupname-'));
  for (const [name, text] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir, entry: join(dir, 'main.ruu'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const SEAM = (who) => `pub fn seam() -> string { return "${who}"; }`;
const MAIN = 'import gfx;\nfn main() { print(gfx::seam()); }';

test('a name defined in two module roots is refused, and the message names the phrase and both files', () => {
  const p = project({ 'a/gfx.ruu': SEAM('a'), 'b/gfx.ruu': SEAM('b'), 'main.ruu': MAIN });
  const diags = loadFile(p.entry, { moduleRoots: [join(p.dir, 'a'), join(p.dir, 'b')] }).diagnostics;
  const d = diags.find((x) => x.code === 'E0402');
  assert.ok(d, `no E0402 among: ${JSON.stringify(diags.map((x) => [x.code, x.message]))}`);
  assert.match(d.message, /defined more than once/, 'the refusal must say what it is: defined more than once');
  assert.match(d.message, /a\/gfx\.ruu/, 'the message must name the first file');
  assert.match(d.message, /b\/gfx\.ruu/, 'the message must name the second file');
  p.done();
});

test('the control: one root defining the same name builds and runs, so the refusal is about the duplication', () => {
  const p = project({ 'a/gfx.ruu': SEAM('a'), 'b/gfx.ruu': SEAM('b'), 'main.ruu': MAIN });
  const out = [];
  runFile(p.entry, { moduleRoots: [join(p.dir, 'a')], out: (s) => out.push(s) });
  assert.deepEqual(out, ['a'], 'with only a/ declared, the build resolves a/gfx.ruu and prints its answer');
  p.done();
});
