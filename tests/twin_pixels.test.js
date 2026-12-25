// RATIO-INDEPENDENT: the twin frame is drawn at ratio 1 on both surfaces and the assertion is that the two buffers are equal pixel for pixel, so a ratio other than 1 would move the geometry in both halves and the comparison would still be of the same two surfaces; ratio handling itself is what the render-ratio matrix tests cover.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostShim } from './_shim.js';

// THE TWO SURFACES DRAW THE SAME LINE, PIXEL FOR PIXEL, AND THIS KEEPS IT TRUE.
//
// The coverage row began as a disagreement: the same three Arabic lines through font:: into
// gfx::Canvas on llvm and into canvas::BufferSink in a wasm page had identical geometry and different
// ink - 1,004 dark pixels in the browser against 646 natively, and 1,507 of 37,400 pixels apart. The
// native surface was lightening every partially covered pixel (187 at 50 per cent coverage where a
// browser gives 128), which is the mechanism behind "the text looks washed out" as a class.
//
// That measurement lived in a message for a day because the twin had no native half. This is the
// native half and the comparison, together, so the next person who touches the composite finds out
// here rather than from the person looking at his phone:
//
//   tests/kit/twin_native.ruu  the three lines through gfx::Canvas, printed as a P3
//   tests/kit/twin_web.ruu     the same three lines through canvas::BufferSink, in a wasm page
//
// The frame is 340x110, ratio 1, and the assertion is that the two buffers are equal at every pixel.
// It needs the llvm backend, the host shim and Chrome. WHERE IT IS REQUIRED, AN ABSENT PREREQUISITE
// IS A FAILURE, NOT A SKIP: a lane that reports success while this gate did not run is a green light
// with a note attached, and the note is what nobody reads. So in CI the absence fails the lane and
// names what is missing; run by hand, the same absence is a loud skip with its reason on the ok line,
// the way docs/INSTALL.md's session tests already report "not run, this session needs network".
const ZIG = process.env.RUU_ZIG;
const SHIM = hostShim();
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const missing = [];
if (!ZIG) missing.push('RUU_ZIG (the llvm backend)');
if (!SHIM) missing.push('the host shim (tools/build-host-shim.sh)');
if (!CHROME) missing.push('chrome');
const CI_REQUIRED = ['true', '1'].includes(String(process.env.CI)) || String(process.env.RUU_TWIN_REQUIRED) === '1';
const skip = missing.length === 0 || CI_REQUIRED
  ? false
  : `not run, this gate needs ${missing.join(', ')} and ${missing.length > 1 ? 'they are' : 'it is'} absent here`;

// A module root holding font_data.ruu on its own: the copy in examples/demo/kitweb sits beside
// gfx.canvas.ruu, and a root that carries both makes `gfx` resolve to the canvas copy instead of the
// engine's. font_data has no imports of its own, so one file is a whole module root.
function fontRoot(dir) {
  const m = join(dir, 'mods');
  mkdirSync(m, { recursive: true });
  copyFileSync(join(root, 'examples/demo/kitweb/font_data.ruu'), join(m, 'font_data.ruu'));
  return m;
}

function parseP3(text) {
  const lines = text.trim().split('\n');
  assert.equal(lines[0].trim(), 'P3', 'the probe printed a P3');
  const [w, h] = lines[1].trim().split(/\s+/).map(Number);
  const nums = lines.slice(3).join(' ').trim().split(/\s+/).map(Number);
  assert.equal(nums.length, w * h * 3, `one triple per pixel (${w}x${h})`);
  return { w, h, nums };
}

function nativeFrame(dir) {
  const out = join(dir, 'native');
  const b = spawnSync('node', [ruu, 'build', 'tests/kit/twin_native.ruu', '--backend=llvm', `--link=${SHIM}`,
    '--cap=env', '--module-root=engine/gpu', '--module-root=compiler/stdruu', `--module-root=${fontRoot(dir)}`, `--out=${out}`],
  { encoding: 'utf8', cwd: root, env: { ...process.env, RUU_ZIG: ZIG }, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return parseP3(r.stdout);
}

function browserFrame(dir) {
  const out = join(dir, 'web');
  const b = spawnSync('node', [ruu, 'build', 'tests/kit/twin_web.ruu', '--backend=wasm', '--target=html',
    `--out=${out}`, '--module-root=examples/gfx', '--module-root=examples/demo/kitweb'],
  { encoding: 'utf8', cwd: root, env: { ...process.env, RUU_ZIG: ZIG }, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  // The generated page has no ready marker: it puts a Run button on the page and waits for a click.
  // The button is asserted to exist first, because a click that lands nowhere leaves an empty box and
  // the empty box would otherwise be read as a frame. If the page ever grows a ready marker, stop
  // clicking and wait for it - but until then the click is checked, not hoped for.
  const page = readFileSync(join(out, 'program.html'), 'utf8');
  assert.ok(page.includes('id="run"'),
    'the generated page carries the Run button this test clicks; without it the click lands nowhere');
  const click = "<script>addEventListener('load',()=>setTimeout(()=>{const b=document.getElementById('run'); if(b) b.click();},80));</script>";
  const auto = page.includes('</body>') ? page.replace('</body>', click + '</body>') : page + click;
  assert.notEqual(auto, page, 'the generated page has a body to add the click to');
  writeFileSync(join(out, 'auto.html'), auto);
  const r = spawnSync(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox',
    '--virtual-time-budget=60000', '--dump-dom', `file://${join(out, 'auto.html')}`],
  { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(String(r.stdout));
  assert.ok(m, 'the page printed an output box; stderr: ' + String(r.stderr).slice(0, 300));
  const text = m[1].replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  assert.notEqual(text.trim(), '',
    'the click on #run produced output: an empty box means the click did not land, not that the surfaces agree');
  return parseP3(text);
}

test('the native surface and the browser surface draw the same Arabic frame, pixel for pixel', { skip, timeout: 300000 }, () => {
  assert.deepEqual(missing, [],
    `this gate is required here and cannot run: missing ${missing.join(', ')} - a job that cannot run the twin gate is not testing what it claims`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-twin-'));
  const a = nativeFrame(dir);
  const b = browserFrame(dir);
  assert.equal(a.w, b.w, 'the two frames are the same width');
  assert.equal(a.h, b.h, 'the two frames are the same height');
  assert.equal(a.w, 340, 'the frame is the one the coverage row measured');
  assert.equal(a.h, 110, 'the frame is the one the coverage row measured');

  const diff = [];
  let worst = 0;
  for (let i = 0; i < a.nums.length; i += 1) {
    const d = Math.abs(a.nums[i] - b.nums[i]);
    if (d > 0) { diff.push(i); if (d > worst) worst = d; }
  }
  const pixels = a.nums.length / 3;
  assert.equal(diff.length, 0,
    `the native frame and the browser frame differ at ${diff.length} of ${a.nums.length} channel samples (${pixels} pixels), worst channel ${worst}. The first differing pixel is (${Math.floor(diff[0] / 3) % a.w}, ${Math.floor(diff[0] / 3 / a.w)}): native ${a.nums.slice(diff[0] - (diff[0] % 3), diff[0] - (diff[0] % 3) + 3).join(',')} against browser ${b.nums.slice(diff[0] - (diff[0] % 3), diff[0] - (diff[0] % 3) + 3).join(',')}. A surface that composites coverage differently from the browser is the defect this file exists for`);
});
