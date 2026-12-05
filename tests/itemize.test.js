// Font itemization after bidi: one font index per character, over the display string. The chain is
// the two real faces the kit apps ship - IBM Plex Sans (Latin ASCII subset) and Amiri (Arabic
// subset) - so each decision comes from a real cmap: Plex has no Arabic, Amiri has no Latin A.
// The fixture is provisioned here: the modules it imports are copied next to it, so the test needs
// nothing but the tree and zig.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// The host fb shim: the kit font modules reach the canvas through gfx, and gfx's llvm build links
// this. Building it once per run keeps the test self-contained.
function shimLib(dir) {
  const src = join(repo, 'fb', 'shim_env.c');
  const out = join(dir, 'libshimenv.a');
  const o = join(dir, 'shim_env.o');
  const c = spawnSync(zig, ['cc', '-O2', '-c', src, '-o', o], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = spawnSync('ar', ['rcs', out, o], { encoding: 'utf8' });
  assert.equal(a.status, 0, a.stderr);
  return out;
}

test('itemization puts each character in the font that has it', { skip: !zig ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-itemize-'));
  try {
    for (const f of ['ttf.ruu', 'font_plex.ruu', 'font_data.ruu']) copyFileSync(join(repo, 'examples/kit-demo', f), join(d, f));
    copyFileSync(join(repo, 'engine/gpu/paths.ruu'), join(d, 'paths.ruu'));
    copyFileSync(join(repo, 'engine/gpu/gfx.llvm.ruu'), join(d, 'gfx.llvm.ruu'));
    copyFileSync(join(repo, 'compiler/stdruu/itemize.ruu'), join(d, 'itemize.ruu'));
    copyFileSync(join(repo, 'tests/itemize/mixed.ruu'), join(d, 'prog.ruu'));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'itemize_fixture', version: '0.1.0', entry: 'prog.ruu' }));
    const b = spawnSync(process.execPath, [join(repo, 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${shimLib(d)}`, '-o', join(d, 'p')], { encoding: 'utf8', cwd: d, timeout: 180000 });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8', cwd: d, timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    const line = (k) => {
      const m = r.stdout.split('\n').find((x) => x.startsWith(k + '=') || x.startsWith(k + ' '));
      assert.ok(m, `no ${k} line in:\n${r.stdout}`);
      return m.slice(k.length + 1);
    };
    // The faces really are what the cases assume: Plex has A and no Arabic, Amiri has Arabic.
    assert.ok(Number(line('plex-A')) > 0, 'Plex must map U+0041');
    assert.equal(line('plex-arabic'), '0', 'Plex must not map U+0628');
    assert.ok(Number(line('amiri-arabic')) > 0, 'Amiri must map U+0628');

    // A, beh, A: the letter goes to the font that has it, so three runs and nothing missing.
    assert.equal(line('A-b-A'), 'items=65:0,1576:1,65:0 runs=0+1:0,1+1:1,2+1:0 missing=0');
    // A space between two Arabic letters inherits the Arabic font: one run, not three.
    assert.equal(line('ar-sp-ar'), 'items=1576:1,32:1,1576:1 runs=0+3:1 missing=0');
    // A space and a digit between Latin letters inherit Latin: one run.
    assert.equal(line('A-sp-1'), 'items=65:0,32:0,49:0 runs=0+3:0 missing=0');
    // A combining mark never switches font on its own: it stays in the base letter's font.
    assert.equal(line('mark'), 'items=1576:1,1614:1 runs=0+2:1 missing=0');
    // Han: neither face has it, so it is the fallback signal and stays in the previous font.
    assert.equal(line('A-han-A'), 'items=65:0,19968:0!,65:0 runs=0+3:0 missing=1');

    // Line height comes from the fonts used: the taller face sets it, and a Latin-only line is
    // shorter than a line that also used the Arabic face.
    const both = Number(line('line-both'));
    const plex = Number(line('line-plex'));
    const amiri = Number(line('line-amiri'));
    assert.equal(both, Math.max(plex, amiri));
    assert.ok(plex < both, `a Latin-only line must be shorter than a mixed one (${plex} vs ${both})`);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
