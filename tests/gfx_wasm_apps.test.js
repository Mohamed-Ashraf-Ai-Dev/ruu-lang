// The three live apps (calculator, todo list, drawing pad) on the wasm backend, in headless Chrome.
// A script of real mouse events and key presses goes to the built page through the DevTools
// protocol; the same script is replayed by calling the handlers on the interpreter (where the
// wasm:: functions have stubs), and at each checkpoint the canvas pixels must equal the
// interpreter's picture. Skipped without zig, Chrome or a global WebSocket.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { chromeBin, withPage, sleep } from './chrome_driver.mjs';

const wasm = getBackend('wasm');

// A full app is more work than one command window allows here (the interpreter replay of a live
// app takes minutes), so the script can be split across runs: RUU_LIVE_APPS=calc,todo picks apps,
// RUU_LIVE_FROM/RUU_LIVE_TO pick a 1-based range of checkpoints. The script is replayed from the
// start each time - state is sequential - but only the checkpoints in the range are compared and
// driven in the browser. A split run proves each checkpoint; it is not a single-pass proof of the
// whole script, and the test name says so.
const ONLY = (process.env.RUU_LIVE_APPS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const FROM = Math.max(0, Number(process.env.RUU_LIVE_FROM ?? 0) || 0);
const TO = Math.max(0, Number(process.env.RUU_LIVE_TO ?? 0) || 0);
const MAX_OPS = Math.max(0, Number(process.env.RUU_LIVE_MAX_OPS ?? 0) || 0);
const SLICED = FROM > 0 || TO > 0 || MAX_OPS > 0;

// The replay is sequential and every event repaints the whole framebuffer, so a slice is a
// prefix: RUU_LIVE_MAX_OPS caps how many script operations are replayed at all.
function upToCheckpoint(script, to, maxOps) {
  let out = script;
  if (maxOps > 0) out = out.slice(0, maxOps);
  if (!to) return out;
  const kept = [];
  let seen = 0;
  for (const op of out) {
    kept.push(op);
    if (op[0] === 'check' && ++seen >= to) break;
  }
  return kept;
}
const skip = !wasm.available().ok ? 'wasm backend unavailable (no zig)' : !chromeBin ? 'no Chrome found' : typeof WebSocket === 'undefined' ? 'no global WebSocket' : false;
const W = 240, H = 320;

// wasm::fb_hash over a canvas read back as base64 RGBA: FNV-1a 64 of w, h (4 bytes each, little endian) and the bytes.
function hash(b64) {
  const bytes = Buffer.from(b64, 'base64');
  let h = 0xcbf29ce484222325n;
  const P = 0x100000001b3n, M = (1n << 64n) - 1n;
  const feed = (b) => { h = ((h ^ BigInt(b)) * P) & M; };
  for (const v of [W, H]) for (let i = 0; i < 4; i++) feed((v >>> (8 * i)) & 255);
  for (const b of bytes) feed(b);
  return String(BigInt.asIntN(64, h));
}

// Calculator keys: [column, row]; "=" is two rows tall and centred between them.
const CALC = { C: [0, 0], '<': [1, 0], '/': [2, 0], '*': [3, 0], 7: [0, 1], 8: [1, 1], 9: [2, 1], '-': [3, 1], 4: [0, 2], 5: [1, 2], 6: [2, 2], '+': [3, 2], 1: [0, 3], 2: [1, 3], 3: [2, 3], 0: [0, 4], '00': [1, 4], '.': [2, 4], '=': [3, 3] };
const key = (k) => { const [c, r] = CALC[k]; return ['tap', 8 + c * 58 + 27, 70 + r * 50 + 23 + (k === '=' ? 25 : 0)]; };
const rowY = (i) => 44 + i * 26;
const text = (s) => [...s].map((ch) => ['key', ch === ' ' ? 32 : ch.toUpperCase().charCodeAt(0)]);

const APPS = {
  calc: {
    script: [
      key(1), key(2), key('+'), key(3), key(0), key('='), ['check', '12+30'],
      key('*'), key(2), key('='), ['check', '*2'],
      ['key', 67], ['key', 55], ['key', 191], ['key', 48], ['key', 13], ['check', '7/0 error'],
      ['key', 67], ['key', 57], ['key', 106], ['key', 57], ['key', 13], ['key', 8], ['check', '9*9 and a backspace'],
      ['press', 10, 100], ['move', 10, 300], ['release', 10, 300], ['key', 53], ['check', 'a press slid off a key, then 5'],
    ],
  },
  todo: {
    script: [
      ...text('buy milk'), ['key', 13], ...text('write ruu'), ['tap', 200, 270], ['check', 'two items'],
      ...text('walk'), ['key', 8], ['key', 8], ...text('tch tv'), ['key', 13], ['check', 'three items'],
      ['tap', 120, rowY(1) + 10], ['tap', 120, rowY(0) + 10], ['check', 'two checked'],
      ['tap', 216, rowY(2) + 10], ['press', 120, rowY(0) + 10], ['release', 120, rowY(1) + 10], ...text('tidy desk'), ['check', 'one deleted, a slide, typing'],
    ],
  },
  pad: {
    script: [
      ['drag', [30, 100, 200, 280]], ['tap', 200, 67], ['check', 'cleared'],
      ['tap', 10 + 37 + 16, 40], ['tap', 122, 67], ['drag', [40, 110, 80, 160, 120, 130, 160, 190, 200, 120]], ['check', 'red L zigzag'],
      ['tap', 10 + 37 * 4 + 16, 40], ['tap', 76, 67], ['drag', [30, 290, 120, 240, 220, 290]],
      ['tap', 10 + 37 * 3 + 16, 40], ['tap', 30, 67], ['drag', [30, 250, 215, 250]],
      ['press', 5, 5], ['move', 100, 150], ['release', 100, 150], ['check', 'three strokes'],
    ],
  },
};

// The script as Ruu calls on the live module; each checkpoint prints the framebuffer hash (FNV-1a over size and RGBA bytes, wasm::fb_hash).
function driver(app, script) {
  const L = [`import ${app}_live;`, 'import gfx_fb;', 'fn shot(name: string) {', '  print(name + ": " + to_string(wasm::fb_hash()));', '}', 'fn main() {', `  ${app}_live::init();`];
  const d = (n, ...a) => `  ${app}_live::on_${n}(${a.join(', ')});`;
  for (const op of script) {
    if (op[0] === 'tap') L.push(d('pointer_down', op[1], op[2]), d('pointer_up', op[1], op[2]));
    else if (op[0] === 'press') L.push(d('pointer_down', op[1], op[2]));
    else if (op[0] === 'move') L.push(d('pointer_move', op[1], op[2]));
    else if (op[0] === 'release') L.push(d('pointer_up', op[1], op[2]));
    else if (op[0] === 'drag') {
      const p = op[1];
      L.push(d('pointer_down', p[0], p[1]));
      for (let i = 2; i < p.length; i += 2) L.push(d('pointer_move', p[i], p[i + 1]));
      L.push(d('pointer_up', p[p.length - 2], p[p.length - 1]));
    } else if (op[0] === 'key') L.push(d('key_down', op[1]));
    else if (op[0] === 'check') L.push(`  shot("${op[1]}");`);
  }
  L.push('}');
  return L.join('\n') + '\n';
}

for (const name of Object.keys(APPS)) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  const sliceLabel = SLICED ? ` [split run: checkpoints ${FROM || 1}..${TO || 'end'}${MAX_OPS ? `, first ${MAX_OPS} ops` : ''}]` : '';
  test(`${name} live app: real mouse and key events in Chrome match the interpreter picture at every checkpoint${sliceLabel}`, { skip, timeout: 240000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), `ruu-live-${name}-`));
    try {
      const script = upToCheckpoint(APPS[name].script, TO, MAX_OPS);
      // Interpreter side: the live module, gfx_fb and kit copied next to a generated driver.
      for (const f of ['gfx_fb', 'kit', `${name}_live`]) copyFileSync(join('examples/gfx', `${f}.ruu`), join(dir, `${f}.ruu`));
      writeFileSync(join(dir, 'driver.ruu'), driver(name, script));
      const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', join(dir, 'driver.ruu')], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
      assert.equal(r.status, 0, r.stderr);
      const want = new Map(r.stdout.trim().split('\n').map((l) => { const i = l.lastIndexOf(': '); return [l.slice(0, i), l.slice(i + 2)]; }));
      const allChecks = script.filter((o) => o[0] === 'check').map((o) => o[1]);
      const checks = SLICED ? allChecks.slice(FROM ? FROM - 1 : 0, TO || allChecks.length) : allChecks;
      const got = [...want.keys()].filter((k) => checks.includes(k));
      assert.deepEqual(got, checks);
      assert.equal(new Set(checks.map((c) => want.get(c))).size, checks.length, 'every checkpoint is a different picture');

      // Browser side.
      const html = join(dir, 'program.html');
      writeFileSync(html, wasm.emit(compileFileToIr(`examples/gfx/${name}_wasm.ruu`).optimized, { target: 'html' }).files[0].contents);
      await withPage(`file://${html}`, async (page) => {
        // Measured 2026-12-06 on 3011e04 and left as it is: the page is ready 1 to 4 ms after load idle and 64 ms
        // with 8 busy loops on one core (this wait is 500 ms); the canvas matches the interpreter 32 to
        // 47 ms after the last event idle (298 to 496 ms at 8 loops, polling cost included) against the
        // 120 ms wait before each check, and this test, unchanged, passed twice at 8 loops. No red was
        // measured, so the waits are not changed. 24 loops gave no result in 45 s: untested there.
        await sleep(500);
        assert.equal(await page.ev("document.getElementById('screen').hidden"), false);
        // The canvas backing store follows the screen area; the framebuffer is canvas.$fb.
        const fbdim = "(() => { const c = document.getElementById('screen'); const f = c.$fb || c; return f.width + 'x' + f.height + ' ' + c.dataset.fbWidth + 'x' + c.dataset.fbHeight; })()";
        assert.equal(await page.ev(fbdim), `${W}x${H} ${W}x${H}`);
        const rect = JSON.parse(await page.ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
        const at = (x, y) => [rect.x + (rect.width * (x + 0.5)) / W, rect.y + (rect.height * (y + 0.5)) / H];
        const mouse = async (type, x, y) => {
          const [cx, cy] = at(x, y);
          await page.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : type === 'mouseMoved' && !mouse.down ? 0 : 1, clickCount: 1 });
          await sleep(40);
        };
        const press = async (x, y) => { await mouse('mouseMoved', x, y); mouse.down = true; await mouse('mousePressed', x, y); };
        const move = async (x, y) => { await mouse('mouseMoved', x, y); };
        const release = async (x, y) => { await mouse('mouseReleased', x, y); mouse.down = false; };
        const keyDown = async (code) => {
          await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key: String(code) });
          await page.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key: String(code) });
          await sleep(40);
        };
        const grab = `(() => { const sc = document.getElementById('screen'); const c = sc.$fb || sc; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(s); })()`;
        for (const op of script) {
          if (op[0] === 'tap') { await press(op[1], op[2]); await release(op[1], op[2]); }
          else if (op[0] === 'press') await press(op[1], op[2]);
          else if (op[0] === 'move') await move(op[1], op[2]);
          else if (op[0] === 'release') await release(op[1], op[2]);
          else if (op[0] === 'drag') {
            const p = op[1];
            await press(p[0], p[1]);
            for (let i = 2; i < p.length; i += 2) await move(p[i], p[i + 1]);
            await release(p[p.length - 2], p[p.length - 1]);
          } else if (op[0] === 'key') await keyDown(op[1]);
          else if (op[0] === 'check') {
            await sleep(120);
            assert.equal(hash(await page.ev(grab)), want.get(op[1]), `${name}: canvas differs from the interpreter at "${op[1]}"`);
          }
        }
        // RUU_SHOTS=dir keeps the canvas of each app's last checkpoint as a PNG for a human to look at.
        if (process.env.RUU_SHOTS) writeFileSync(join(process.env.RUU_SHOTS, `${name}_chrome.png`), Buffer.from((await page.ev("(document.getElementById('screen').$fb || document.getElementById('screen')).toDataURL('image/png')")).split(',')[1], 'base64'));
        assert.deepEqual(page.errors, []);
        assert.equal(await page.ev("document.getElementById('out').textContent"), '');
      }, { width: 700, height: 900 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
