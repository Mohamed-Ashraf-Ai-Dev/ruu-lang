// RATIO-MATRIX: the ui demo runs at ratios 1, 2 and 3. Its canvas half is the reason: a tap is
// delivered in CSS pixels, the program's event coordinates are logical now, and the dot it draws has
// to land on the device pixel this test reads back - which is computed from the canvas's backing store
// and its CSS box, so the same tap means the same picture at every ratio. The trap page runs at the
// same three ratios for the DOM half, which is ratio-free and cheap to prove so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { withPage, chromeBin, sleep } from './chrome_driver.mjs';
import { RATIOS, ratioName } from './_render_ratios.mjs';

// The web UI layer: compiler/backend/ui_host.js (the page's ruuHost), examples/ui/widgets.ruu
// (page, text, button, input, row, canvas) and examples/ui/ui_demo.ruu. The demo is built to
// a page and driven with real taps and typing in headless Chrome. Set RUU_SHOTS=<dir> to
// keep screenshots. Skipped when no browser is installed.
const dir = mkdtempSync(join(tmpdir(), 'ruu-webui-'));
test.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const skip = !chromeBin && 'no chrome on this machine';
const shots = process.env.RUU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

function build(file, name) {
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [RUU, 'build', file, '--backend=js', '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return `file://${join(out, 'program.html')}`;
}

test('ui_demo type-checks and builds; ruu run says a page is needed', () => {
  const r = spawnSync(process.execPath, [RUU, 'run', 'examples/ui/ui_demo.ruu'], { encoding: 'utf8' });
  assert.match(r.stderr + r.stdout, /extern JS functions require the JS backend/);
});

for (const dpr of RATIOS) {
  test(ratioName('ui_demo: taps, typing and canvas taps change the page', dpr), { skip, timeout: 120000 }, async () => {
  await withPage(build('examples/ui/ui_demo.ruu', 'demo'), async (p) => {
    await sleep(400);
    assert.equal(await p.ev("document.getElementById('inputs').hidden"), true, 'a ui program hides the stdin boxes');
    assert.equal(await p.text('#status'), 'exit code 0');
    assert.deepEqual(await p.ev("[...document.querySelectorAll('#ui p')].map((x) => x.textContent)"), ['Taps: 0', 'Type your name:', 'Tap the canvas:']);
    const tap = (n) => p.tap(`#ui button:nth-of-type(${n})`);
    await tap(1); await tap(1); await tap(1);
    assert.equal(await p.text('#ui p'), 'Taps: 3');
    await tap(2);
    assert.equal(await p.text('#ui p'), 'Taps: 0');
    await p.type('#ui input', 'Mo');
    assert.equal(await p.ev("document.querySelectorAll('#ui p')[1].textContent"), 'Hello, Mo!');
    const before = await p.ev("document.querySelector('#ui canvas').toDataURL()");
    await p.tap('#ui canvas', -60, 20); await p.tap('#ui canvas', 50, 40);
    const after = await p.ev("document.querySelector('#ui canvas').toDataURL()");
    assert.notEqual(before, after, 'taps drew dots');
    // pixel under the first tap is the tomato color
    const px = await p.ev(`(() => { const c = document.querySelector('#ui canvas'); const r = c.getBoundingClientRect(); const x = Math.round((r.width / 2 - 60) * c.width / r.width); const y = Math.round((r.height / 2 + 20) * c.height / r.height); return [...c.getContext('2d').getImageData(x, y, 1, 1).data]; })()`);
    assert.deepEqual(px, [255, 99, 71, 255]);
    if (shots) await p.shot(join(shots, `ui_demo-${dpr}.png`));
    assert.deepEqual(p.errors, []);
  }, { dpr });
  });
}

for (const dpr of RATIOS) {
  test(ratioName('a handler that traps is reported on the page and the page keeps working', dpr), { skip, timeout: 120000 }, async () => {
  const f = join(dir, 'trap.ruu');
  writeFileSync(f, `extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_set_text(h: int32, s: string);
extern "js" fn ui_on_click(h: int32, f: fn());
fn main() {
  let b = ui_create("button");
  ui_set_text(b, "boom");
  ui_append(0, b);
  let v: Vec<int64> = Vec::new();
  ui_on_click(b, || { print("{v[3]}"); });
  let c = ui_create("button");
  ui_set_text(c, "fine");
  ui_append(0, c);
  ui_on_click(c, || { print("still alive"); });
}
`);
  await withPage(build(f, 'trap'), async (p) => {
    await sleep(400);
    await p.tap('#ui button:nth-of-type(1)');
    assert.match(await p.text('#out'), /index 3 out of bounds/);
    await p.tap('#ui button:nth-of-type(2)');
    assert.match(await p.text('#out'), /still alive/);
    if (shots) await p.shot(join(shots, `trap-${dpr}.png`));
  }, { dpr });
  });
}
