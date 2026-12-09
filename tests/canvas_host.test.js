// wasm host imports (marshalling) and the canvas library against real pixels in headless Chrome.
// Needs zig (RUU_ZIG) for the wasm builds and google-chrome for the browser checks; each part
// skips when its tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { dumpPageWhenReady } from './_chrome_page.mjs';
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

for (const backend of ['js', 'wasm']) {
  test(`canvas api_check in headless Chrome (${backend})`, { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, async () => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    // Wait for the page's own completion signal, not a wall clock. The page sets
    // document.body.dataset.ready = "1" once the program has run; the 30 s deadline is a ceiling
    // that kills a page that hangs, and when it expires the page is dumped and this goes red with
    // what was actually on it. See tests/_chrome_page.mjs for the two CI failures that made a
    // budget the wrong signal: an empty output box and an 89-of-93 shortfall, both the dump landing
    // while the page was still compiling or running.
    const page = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000 });
    const r = { stdout: page.html, status: page.ready ? 0 : -1, stderr: page.error ?? '' };
    const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
    const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
    // Every assertion below fails with the same account of what arrived, because the old message
    // was `text.slice(0, 400)` - the content itself - so a run that produced NO content failed with
    // an empty message. Run 48313896246 went red on the count assertion with `error: ''`, and
    // "89 of 90" and "0 of 90" are different defects with different owners: 89 means api_check ran
    // and one check inside it did not, 0 means the page never produced output and the harness has
    // been reporting on nothing. The count is printed either way now.
    // The floor is a named constant used by both the message and the assertion, so the message
    // cannot describe a different check from the one that ran.
    const floor = 90;
    const okLines = (text.match(/^ok /gm) ?? []).length;
    const notOk = text.split('\n').filter((l) => l.trim() && !/^ok /.test(l)).slice(0, 6);
    // Say which of the two defects this is in words, and give the number that separates them.
    // Measured on this box: a page that writes nothing dumps 2,165 bytes with an empty <pre
    // id="out">, and the api_check page dumps 210,206 bytes with 2,015 bytes of output. So the
    // dump length alone tells "the page never produced output" from "the page ran short", and the
    // sentence below is what a human reads instead of `error: ''`.
    const pre = m ? m[1] : null;
    const shape =
      pre === null
        ? `the page produced no output (dump ${r.stdout.length} bytes, no <pre id="out"> in it)`
        : pre.length === 0
          ? `the page produced no output (dump ${r.stdout.length} bytes, pre#out 0 bytes)`
          : `the page produced ${pre.length} bytes of output in a dump of ${r.stdout.length} bytes`;
    const why =
      `${shape}; ok lines ${okLines} against the floor of ${floor}; ` +
      `page ${page.ready ? `signalled ready after ${page.elapsedMs} ms` : `never signalled ready (deadline 30000 ms, waited ${page.elapsedMs} ms)`}` +
      `; boot record ${JSON.stringify(page.boot)}` +
      (r.stderr ? `; stderr ${JSON.stringify(r.stderr.trim().slice(0, 200))}` : '') +
      `; first lines that are not "ok ...": ${JSON.stringify(notOk)}` +
      `; first 200 chars: ${JSON.stringify(text.slice(0, 200))}`;
    assert.ok(/^done$/m.test(text), why);
    assert.ok(!/FAIL/.test(text), why);
    assert.ok(okLines >= floor, why);
  });
}
