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
  // THE CLICK IS IMMEDIATE AND THE PAGE RECORDS WHETHER THE ROWS EVER APPEARED. The old line clicked
  // from a setTimeout(...,80) and then the DOM was dumped; if the wasm module was still instantiating
  // when the virtual-time budget ran out, the dump caught an empty output box and nothing anywhere said
  // why - which is how run 52183255097, job 161367194329, failed with "0 !== 256" and no cause in the
  // log. The click fires in the load handler now, and an observer sets a marker on the page the moment
  // the output box has content, so the failure can say whether the rows were late or never came.
  const click = "<script>addEventListener('load',()=>{const b=document.getElementById('run'); if(b) b.click();"
    + "const o=document.getElementById('out'); if(!o) return;"
    + "const mark=()=>{ if(o.textContent.trim().length) document.documentElement.setAttribute('data-ruu-rows','appeared'); };"
    + "mark(); new MutationObserver(mark).observe(o,{childList:true,characterData:true,subtree:true});});</script>";
  const auto = page.includes('</body>') ? page.replace('</body>', click + '</body>') : page + click;
  assert.notEqual(auto, page, 'the generated page has a body to add the click to');
  writeFileSync(join(d, 'p', 'auto.html'), auto);
  const BUDGET = 40000;
  const r = spawnSync(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox',
    `--virtual-time-budget=${BUDGET}`, '--dump-dom', `file://${join(d, 'p', 'auto.html')}`],
  { encoding: 'utf8', timeout: 180000 });
  const dom = String(r.stdout);
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(dom);
  const text = m ? m[1].replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&') : '';
  const rows = text.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number))
    .filter((a) => a.length === 4 && a.every(Number.isFinite));
  // WHICH OF THE THREE SHAPES THIS IS, named rather than left to a stack line. The row that produced
  // this test's only failure could not say whether the page never started, started and printed
  // nothing, or printed something unparseable, and reconstructing it took a person and an hour.
  const sawRows = /data-ruu-rows="appeared"/.test(dom);
  const shape = !/id="run"/.test(page) ? 'the generated page has no #run button, so nothing could be clicked'
    : !m ? 'the page rendered no output box at all'
    : text.trim() === '' ? `the output box was present and empty after ${BUDGET} ms of virtual time, and the page never saw a row appear`
    : `the output box printed ${text.trim().split('\n').length} line(s) that did not parse into 256 rows`;
  const detail = ` [${shape}; rows marker ${sawRows ? 'set' : 'never set'}; chrome stderr ${JSON.stringify(String(r.stderr).slice(0, 400))}; first 400 chars of the box ${JSON.stringify(text.trim().slice(0, 400))}]`;
  // DID NOT RENDER IS ITS OWN VERDICT, NOT A COLOUR RESULT. Run 52581991950 (lane 4, 29 December) failed
  // this test with "expected 256, actual 0" - a colour assertion applied to a page that had rendered
  // nothing at all, after 40 s of virtual time. The two facts are different and only one of them sends
  // the next person to the shader: a page that never produced a row has measured nothing about sRGB, and
  // saying "the shader is wrong" about it costs whoever reads it an hour in the wrong file. The same
  // three-state shape the delivery gate got tonight, one layer down.
  //
  // node:test has no per-test exit code, so the class is carried in the error's first line and its
  // `code`, and the lane still counts it as a failure: an unrendered page is not a pass. What changes is
  // that the failure now SAYS which of the two happened, and that no colour comparison runs on an
  // absence.
  if (!m || !sawRows || rows.length === 0) {
    const e = new Error(`DID NOT RENDER (not a colour verdict): ${shape}${detail}`);
    e.code = 'ERR_DID_NOT_RENDER';
    throw e;
  }
  assert.equal(rows.length, 256, 'one row per coverage step, from the page' + detail);
  for (const [k, cr, cg, cb] of rows) {
    const want = Math.floor((0 * k + 255 * (255 - k) + 127) / 255);
    assert.deepEqual([cr, cg, cb], [want, want, want], `coverage ${k} of 255`);
  }
  assert.equal(rows[128][1], 127, '50% coverage is halfway between black and white');
  assert.notEqual(rows[128][1], 187, '187 is linear-light compositing: the defect this row pins');
});
