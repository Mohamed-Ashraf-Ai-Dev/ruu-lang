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

for (const backend of ['js', 'wasm']) {
  test(`canvas api_check in headless Chrome (${backend})`, { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, () => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    const r = spawnSync('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=8000', '--dump-dom', 'file://' + join(out, 'program.html')], { encoding: 'utf8' });
    const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
    // --dump-dom escapes the text: a check named "rotate 90 -> b=1" arrives as "rotate 90 -&gt; b=1",
    // so the names have to be unescaped before they are compared or the comparison is on a string
    // the program never printed.
    const text = (m ? m[1] : '')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    assert.ok(/^done$/m.test(text), text.slice(0, 400));
    assert.ok(!/FAIL/.test(text), text);
    // The expected names are read out of the program, so the list cannot drift from the file and a
    // broken extraction is a red of its own rather than a check that passes because it expected
    // nothing. Two check calls are left out because a healthy build never reaches them:
    // "base64 decode " fires only in the Err arm (its name is built from err.code, so the source
    // text stops at the concatenation), and "cancelled frame must not run" fires only if a frame
    // that was cancelled ran anyway. Every other check must report ok by name.
    const NOT_REACHED = new Set(['base64 decode ', 'cancelled frame must not run']);
    const expected = [...readFileSync(join(root, 'examples/canvas/api_check.ruu'), 'utf8')
      .matchAll(/\bcheck\("([^"]+)"/g)].map((x) => x[1])
      .filter((n) => !NOT_REACHED.has(n));
    assert.equal(expected.length, 93, `read ${expected.length} check names out of examples/canvas/api_check.ruu; the extraction is broken`);
    const sawOk = new Set((text.match(/^ok (.+)$/gm) ?? []).map((l) => l.slice(3).trim()));
    const missing = expected.filter((n) => !sawOk.has(n));
    // Say what was seen. The old assertion compared a count to 90 and threw the count away, so a red
    // reported `error: ''` and nobody could tell which checks were missing from a wrong bound.
    assert.deepEqual(missing, [],
      `${backend} printed ${sawOk.size} ok lines; of ${expected.length} checks that must report ok, ` +
      `these did not: ${missing.length ? missing.join(', ') : '(none)'}`);
    assert.ok(sawOk.size >= 90, `${backend} printed ${sawOk.size} ok lines, expected at least 90`);
  });
}
