// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The harness checking itself: the pieces every other suite depends on. If one of these
// fails, a page failure elsewhere is probably the harness, not Ruu.
import { strict as assert } from 'node:assert';
import { encode, decode, at, compare, aHash } from '../png.mjs';

export const name = 'harness selftest';

export const tests = [
  {
    name: 'png encode/decode roundtrip keeps every pixel',
    fn: async () => {
      const width = 5, height = 3;
      const data = new Uint8Array(width * height * 4);
      for (let i = 0; i < data.length; i++) data[i] = (i * 37) % 256;
      const back = decode(encode({ width, height, data }));
      assert.equal(back.width, width);
      assert.equal(back.height, height);
      assert.deepEqual([...back.data], [...data]);
    },
  },
  {
    name: 'a screenshot decodes to the colour the page painted',
    fn: async ({ page }) => {
      await page.goto('data:text/html,<body style="margin:0;background:rgb(12,34,56)">');
      const img = await page.screenshot();
      assert.deepEqual(at(img, 5, 5), [12, 34, 56, 255]);
      const same = compare(img, img);
      assert.equal(same.diff, 0, 'an image does not differ from itself');
      assert.equal(aHash(img).length, 64);
    },
  },
  {
    name: 'console errors, uncaught exceptions and dialogs are all captured',
    expectPageErrors: true,
    fn: async ({ page }) => {
      await page.goto(`data:text/html,<script>
        console.error('a console error');
        console.warn('a warning');
        alert('a dialog');
        setTimeout(() => { throw new Error('an uncaught exception'); }, 10);
      </script>`);
      await new Promise((r) => setTimeout(r, 300));
      const h = page.health();
      assert.deepEqual(h.consoleErrors, ['a console error']);
      assert.deepEqual(h.consoleWarnings, ['a warning']);
      assert.deepEqual(h.dialogs, ['a dialog']);
      assert.equal(h.errors.length, 1);
      assert.match(h.errors[0], /an uncaught exception/);
    },
  },
  {
    name: 'route() serves a local body for a remote URL',
    fn: async ({ page }) => {
      await page.route('lib.example', { body: 'window.LIB = 42;', contentType: 'text/javascript' });
      await page.goto(`data:text/html,<body><script>
        window.got = 'pending';
        fetch('https://lib.example/lib.js').then((r) => r.text()).then((t) => { window.got = t; }).catch((e) => { window.got = 'ERR ' + e.message; });
      </script>`);
      await page.waitFor("window.got !== 'pending'", { timeout: 4000 });
      assert.equal(await page.ev('window.got'), 'window.LIB = 42;');
    },
  },
  {
    name: 'offline() makes a real request fail',
    fn: async ({ page }) => {
      await page.offline();
      await page.goto(`data:text/html,<body><script>
        window.got = 'pending';
        fetch('https://example.com/').then(() => { window.got = 'ok'; }).catch((e) => { window.got = 'ERR ' + e.message; });
      </script>`);
      await page.waitFor("window.got !== 'pending'", { timeout: 6000 });
      assert.match(await page.ev('window.got'), /^ERR /);
    },
  },
  {
    name: 'touch() sends pointer events with pointerType touch',
    fn: async ({ page }) => {
      await page.goto(`data:text/html,<body style="margin:0"><div id="pad" style="width:300px;height:300px;background:rgb(238,238,238)"></div>
        <script>window.seen = []; const p = document.getElementById('pad');
        for (const t of ['pointerdown', 'pointerup']) p.addEventListener(t, (e) => seen.push(t + ':' + e.pointerType));</script>`);
      await page.touch('#pad');
      assert.deepEqual(await page.ev('window.seen'), ['pointerdown:touch', 'pointerup:touch']);
    },
  },
  {
    name: 'a real click reaches a handler and type() reaches an input',
    fn: async ({ page }) => {
      await page.goto(`data:text/html,<body><input id="i"><button id="b" onclick="window.clicks = (window.clicks || 0) + 1">b</button>
        <script>document.getElementById('i').addEventListener('input', (e) => { window.val = e.target.value; });</script>`);
      await page.click('#b');
      await page.click('#b');
      assert.equal(await page.ev('window.clicks'), 2);
      await page.type('#i', 'hello');
      assert.equal(await page.ev('window.val'), 'hello');
    },
  },
];
