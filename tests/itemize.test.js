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
    copyFileSync(join(repo, 'compiler/stdruu/ttf.ruu'), join(d, 'ttf.ruu'));
    for (const f of ['font_plex.ruu', 'font_data.ruu']) copyFileSync(join(repo, 'examples/kit-demo', f), join(d, f));
    copyFileSync(join(repo, 'compiler/stdruu/paths.ruu'), join(d, 'paths.ruu'));
    // gfx is backend-neutral now: it imports gfx_seam, and the seam ships one file per backend.
    // Copying gfx.ruu alone left the scratch module dir with a module that imports a file that is
    // not there, which is how this test went red on the seam split.
    copyFileSync(join(repo, 'engine/gpu/gfx.ruu'), join(d, 'gfx.ruu'));
    for (const f of ['gfx_seam.llvm.ruu', 'gfx_seam.wasm.ruu', 'gfx_seam.js.ruu']) copyFileSync(join(repo, 'engine/gpu', f), join(d, f));
    copyFileSync(join(repo, 'compiler/stdruu/itemize.ruu'), join(d, 'itemize.ruu'));
    copyFileSync(join(repo, 'tests/itemize/mixed.ruu'), join(d, 'prog.ruu'));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'itemize_fixture', version: '0.1.0', entry: 'prog.ruu' }));
    // No --link: itemize and ttf no longer reach gfx (ttf's outlines moved to ttfpath), so this program
    // declares no extern "C" function and the compiler refuses a --link it has no use for.
    const b = spawnSync(process.execPath, [join(repo, 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', '-o', join(d, 'p')], { encoding: 'utf8', cwd: d, timeout: 180000 });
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

    // A leading neutral in an RTL run takes the run's own face, not coverage: "123" as a
    // right-aligned label in an Arabic app stays in the Arabic face. With no run direction,
    // coverage decides, which is the Latin face here.
    assert.ok(Number(line('amiri-digit')) > 0, 'the Arabic face must be able to draw ASCII digits for this case to mean anything');
    assert.equal(line('rtl-digits-base'), '111');
    assert.equal(line('digits-coverage'), '000');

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

// The drawing path itself: kitfont::draw_runs over a canvas. Mixed text must change pixels when the
// chain gains the Arabic face, and Latin-only text must not change at all.
test('the kit draws Arabic in the fallback face and Latin exactly as before', { skip: !zig ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-chaindraw-'));
  try {
    // ttf and the shaping family live in compiler/stdruu now; only the demo's own font data is
    // still in examples/kit-demo.
    for (const f of ['ttf.ruu', 'shape.ruu', 'arabic_data.ruu',
      'liga_data.ruu', 'gsub.ruu', 'joining_data.ruu', 'bidi.ruu', 'shapedraw.ruu', 'ttfpath.ruu']) copyFileSync(join(repo, 'compiler/stdruu', f), join(d, f));
    for (const f of ['font_plex.ruu', 'font_data.ruu']) copyFileSync(join(repo, 'examples/kit-demo', f), join(d, f));
    copyFileSync(join(repo, 'compiler/stdruu/paths.ruu'), join(d, 'paths.ruu'));
    // gfx is backend-neutral now: it imports gfx_seam, and the seam ships one file per backend.
    // Copying gfx.ruu alone left the scratch module dir with a module that imports a file that is
    // not there, which is how this test went red on the seam split.
    copyFileSync(join(repo, 'engine/gpu/gfx.ruu'), join(d, 'gfx.ruu'));
    for (const f of ['gfx_seam.llvm.ruu', 'gfx_seam.wasm.ruu', 'gfx_seam.js.ruu']) copyFileSync(join(repo, 'engine/gpu', f), join(d, f));
    for (const f of ['kit.ruu', 'kittext.ruu', 'kitfont.ruu', 'itemize.ruu']) copyFileSync(join(repo, 'compiler/stdruu', f), join(d, f));
    copyFileSync(join(repo, 'tests/itemize/chain_draw.ruu'), join(d, 'prog.ruu'));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'chain_draw_fixture', version: '0.1.0', entry: 'prog.ruu' }));
    const b = spawnSync(process.execPath, [join(repo, 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${shimLib(d)}`, '-o', join(d, 'p')], { encoding: 'utf8', cwd: d, timeout: 180000 });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8', cwd: d, timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    const val = (k) => {
      const m = r.stdout.split('\n').find((x) => x.startsWith(k + '='));
      assert.ok(m, `no ${k} line in:\n${r.stdout}`);
      return m.slice(k.length + 1);
    };
    assert.notEqual(val('mixed-chain'), val('mixed-plex'),
      'a line holding Arabic must not look the same with and without the Arabic face in the chain');
    assert.equal(val('latin-chain'), val('latin-plex'),
      'a Latin-only line must render identically whether or not the chain holds a second face');
    // RTL: an itemized RTL run must land each stretch exactly where a hand-placed draw puts it.
    assert.equal(val('rtl-latin-itemized'), val('rtl-latin-hand'),
      'a Latin letter inside an RTL run must sit where the LTR draw of it sits');
    assert.equal(val('rtl-mixed-itemized'), val('rtl-mixed-hand'),
      'Arabic then Latin in an RTL run: the Arabic at the right edge, the Latin immediately left of it');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
