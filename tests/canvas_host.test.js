// wasm host imports (marshalling) and the canvas library against real pixels in headless Chrome.
// Needs zig (RUU_ZIG) for the wasm builds and google-chrome for the browser checks; each part
// skips when its tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);
const build = (src, backend, target) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-cv-'));
  const r = spawnSync(process.execPath, [cli, 'build', join(root, src), `--backend=${backend}`, ...(target ? [`--target=${target}`] : []), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return out;
};

test('wasm host imports: every extern type crosses both ways', { skip: !zig }, () => {
  const out = build('examples/canvas/marshal.ruu', 'wasm');
  copyFileSync(join(root, 'examples/canvas/marshal_host.mjs'), join(out, 'host.mjs'));
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/FAIL/.test(r.stdout), r.stdout);
  assert.equal((r.stdout.match(/^ok /gm) ?? []).length, 16);
});

// The last lines of what Chrome wrote to stderr, for a failure message: a red here used to say only
// that a count was too small, and the stderr that explains it was thrown away.
const tail = (s, n = 40) => (s ?? '').split('\n').slice(-n).join('\n');

// Reads the dumped page the way the assertions need it: the lines the program printed, how many of
// them are `ok`, how many `FAIL`, whether it said `done`, and the total it says it ran.
export function readPage(stdout) {
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(stdout);
  const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
  const lines = text.split('\n');
  const t = /^total (\d+)$/m.exec(text);
  return {
    text,
    boxFound: Boolean(m),
    ok: lines.filter((l) => l.startsWith('ok ')).length,
    fail: lines.filter((l) => l.startsWith('FAIL')).length,
    done: /^done$/m.test(text),
    // Which of the two asynchronous parts the page says it finished, so a page that stops early can
    // be told apart by its own words instead of by a count.
    partFrame: /^part frame done$/m.test(text),
    partImage: /^part (image done|image error)$/m.test(text),
    total: t ? Number(t[1]) : null,
  };
}

// The invariant, as one message-carrying function so the two backends and the unit tests share it:
// the page said `done` (so every asynchronous check has run), nothing failed, and the number of `ok`
// lines is exactly the total the page counted itself, which is at least 90. A floor on `ok` alone let
// a page that silently ran fewer checks pass, and gave no clue when it failed.
export function pageProblem(page, stderr) {
  const facts = `ok lines: ${page.ok}; FAIL lines: ${page.fail}; total the page reported: ${page.total}; done: ${page.done}; output box found: ${page.boxFound}; image part: ${page.partImage}; frame part: ${page.partFrame}\n`
    + `--- page output (first 400 chars)\n${page.text.slice(0, 400)}\n--- Chrome stderr, last 40 lines\n${tail(stderr)}`;
  if (!page.done) {
    const missing = !page.partImage && !page.partFrame ? 'neither the frame callback nor the image decode finished'
      : !page.partImage ? 'the image decode did not finish inside the virtual-time budget'
        : 'the frame callback did not run';
    return `the page never printed done: ${missing}\n${facts}`;
  }
  if (page.fail > 0) return `the page printed FAIL lines\n${facts}`;
  if (page.total === null) return `the page printed done but no total line\n${facts}`;
  if (page.ok !== page.total) return `the page counted ${page.total} checks but only ${page.ok} printed ok\n${facts}`;
  if (page.total < 90) return `the page ran only ${page.total} checks, fewer than the 90 the example has\n${facts}`;
  return null;
}

test('the page invariant: a floor alone would pass these, the exact count does not', () => {
  const ok = (n) => Array.from({ length: n }, (_, k) => `ok c${k}`).join('\n');
  const box = (body) => `<pre id="out">${body}</pre>`;
  assert.equal(pageProblem(readPage(box(`${ok(93)}\ntotal 93\ndone`)), ''), null);
  // 93 checks ran, 91 lines arrived: above the old floor of 90, and now a failure.
  assert.match(pageProblem(readPage(box(`${ok(91)}\ntotal 93\ndone`)), 'e1\ne2'), /counted 93 checks but only 91 printed ok/);
  // never finished: the old assertion needed done too, but said nothing about stderr.
  const never = pageProblem(readPage(box(ok(89))), 'chrome said this');
  assert.match(never, /never printed done/);
  assert.match(never, /chrome said this/);
  assert.match(pageProblem(readPage(box(`${ok(88)}\ntotal 88\ndone`)), ''), /only 88 checks, fewer than the 90/);
  assert.match(pageProblem(readPage(box(`${ok(92)}\nFAIL x\ntotal 93\ndone`)), ''), /FAIL lines/);
  assert.match(pageProblem(readPage(''), ''), /output box found: false/);
  // the page names the part it is missing, so the message does not have to guess from a count
  assert.match(pageProblem(readPage(box(`${ok(89)}\npart frame done`)), ''), /the image decode did not finish/);
  assert.match(pageProblem(readPage(box(`${ok(88)}\npart image done`)), ''), /the frame callback did not run/);
  assert.match(pageProblem(readPage(box(ok(89))), ''), /neither the frame callback nor the image decode/);
  // a decode that failed is loud: the page prints a FAIL line and the message says FAIL lines
  assert.match(pageProblem(readPage(box(`${ok(89)}\nFAIL image decode failed\npart image error\npart frame done\ntotal 90\ndone`)), ''), /printed FAIL lines/);
  // the stderr in a message is the last 40 lines, not the first
  const many = Array.from({ length: 60 }, (_, k) => `line${k}`).join('\n');
  const msg = pageProblem(readPage(box(ok(5))), many);
  assert.match(msg, /line59/); assert.doesNotMatch(msg, /line19\b/);
});

for (const backend of ['js', 'wasm']) {
  test(`canvas api_check in headless Chrome (${backend})`, { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, () => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    const r = spawnSync('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=8000', '--dump-dom', 'file://' + join(out, 'program.html')], { encoding: 'utf8' });
    const problem = pageProblem(readPage(r.stdout), r.stderr);
    assert.equal(problem, null, problem ?? '');
  });
}
