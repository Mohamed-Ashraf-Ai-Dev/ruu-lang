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
    const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
    assert.ok(/^done$/m.test(text), text.slice(0, 400));
    assert.ok(!/FAIL/.test(text), text);
    assert.ok((text.match(/^ok /gm) ?? []).length >= 90);
  });
}
