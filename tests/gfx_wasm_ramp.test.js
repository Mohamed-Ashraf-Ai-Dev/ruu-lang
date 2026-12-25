// gfx_wasm_ramp: the same coverage ramp through a SECOND surface, in a browser.
//
// tests/gfx_coverage_ramp pins what gfx::mix_channel computes, built for llvm and run natively. That
// is one surface. The rasterizer exists in four Ruu copies plus a C row blend, and the sentence this
// test keeps true is the one a person on a phone lives: the native surface and the browser agree
// about coverage. So this builds the same ramp for wasm, opens the generated page in Chrome, runs it,
// and asserts the 256 values against the same arithmetic the browser sink uses.
//
// THE PAGE HAS NO READY MARKER. The wasm page the compiler writes puts a Run button on the page and
// waits for a click, so this clicks it - one injected line, no change to the compiler's output - and
// dumps the DOM once the program has printed. If the page ever grows a ready marker this can stop
// clicking; until then, a measurement that needs a click is still a measurement, and the alternative
// was a one-time number in a message that nothing keeps true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// RATIO-INDEPENDENT: the ramp reads one pixel per coverage value from a fixed-size canvas, and the
// rule under test is what the surface does with an 8-bit coverage value. A device pixel ratio changes
// how many backing pixels a logical pixel has; it does not change what the blend computes for a given
// coverage, which is why tests/gfx_coverage_ramp.test.js pins the same 256 values natively at ratio 1
// and this page is opened at the default scale factor.
const ZIG = process.env.RUU_ZIG;
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));

test('gfx: the wasm surface composites coverage in sRGB, in a browser', { skip: (!ZIG || !CHROME) && 'needs RUU_ZIG and chrome', timeout: 240000 }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-wramp-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/coverage_ramp.ruu', import.meta.url).pathname;
  const gfxRoot = new URL('../examples/gfx', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '--backend=wasm', '--target=html', `--out=${join(d, 'p')}`,
    `--module-root=${gfxRoot}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const page = readFileSync(join(d, 'p', 'program.html'), 'utf8');
  const click = "<script>addEventListener('load',()=>setTimeout(()=>{const b=document.getElementById('run'); if(b) b.click();},80));</script>";
  const auto = page.includes('</body>') ? page.replace('</body>', click + '</body>') : page + click;
  assert.notEqual(auto, page, 'the generated page has a body to add the click to');
  writeFileSync(join(d, 'p', 'auto.html'), auto);
  const r = spawnSync(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox',
    '--virtual-time-budget=40000', '--dump-dom', `file://${join(d, 'p', 'auto.html')}`],
  { encoding: 'utf8', timeout: 180000 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(String(r.stdout));
  assert.ok(m, 'the page printed an output box; stderr: ' + String(r.stderr).slice(0, 300));
  const text = m[1].replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  const rows = text.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number))
    .filter((a) => a.length === 4 && a.every(Number.isFinite));
  assert.equal(rows.length, 256, 'one row per coverage step, from the page');
  for (const [k, cr, cg, cb] of rows) {
    const want = Math.floor((0 * k + 255 * (255 - k) + 127) / 255);
    assert.deepEqual([cr, cg, cb], [want, want, want], `coverage ${k} of 255`);
  }
  assert.equal(rows[128][1], 127, '50% coverage is halfway between black and white');
  assert.notEqual(rows[128][1], 187, '187 is linear-light compositing: the defect this row pins');
});
