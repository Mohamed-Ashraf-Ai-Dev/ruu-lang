import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The gfx rasterizer (examples/gfx) compiled with the llvm and wasm backends and run: every
// byte must match ruu run. gfx_fb.ruu is gfx.ruu with its pixel storage on wasm::fb_*, so the
// same drawing code draws into the wasm framebuffer; gfx_app.ruu is the live demo page.
const tc = getBackend('llvm').available();
const opts = tc.ok ? {} : { skip: `zig unavailable: ${tc.reason}` };
const dir = mkdtempSync(join(tmpdir(), 'ruu-gfxb-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
// Measured on this tree at b09a236d with the coverage series applied, on both backends: the demo's
// frame moved when the surface began compositing coverage in the encoded values a browser composites.
const DEMO_CHECKSUM = '2779857974';

function build(file, backend, name) {
  const out = join(dir, `${name}-${backend}`);
  const r = run([RUU, 'build', '--cap=args', file, `--backend=${backend}`, `--out=${out}`]);
  assert.equal(r.status, 0, r.stderr);
  return backend === 'llvm' ? [join(out, 'program')] : [join(out, 'program.mjs')];
}
function exec(cmd, args = []) {
  const [bin] = cmd;
  if (bin.endsWith('.mjs')) return run([bin, ...args]);
  return spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const programs = ['gfx_fb_selftest', 'gfx_fb_demo'];
if (existsSync('examples/gfx/gfx_selftest.ruu')) programs.push('gfx_selftest', 'gfx_demo');

for (const backend of ['llvm', 'wasm']) {
  for (const p of programs) {
    test(`${p} on ${backend}: stdout, exit and ppm match ruu run`, opts, () => {
      const file = `examples/gfx/${p}.ruu`;
      const cmd = build(file, backend, p);
      const a = run([RUU, 'run', '--cap=args', file]);
      const b = exec(cmd);
      assert.equal(b.stdout, a.stdout);
      assert.equal(b.stderr, a.stderr);
      assert.equal(b.status, a.status);
      if (p.endsWith('demo')) {
        assert.equal(a.stdout.trim(), `count 3, checksum ${DEMO_CHECKSUM}`);
        const pa = run([RUU, 'run', '--cap=args', file, '--', 'ppm']).stdout;
        assert.equal(exec(cmd, ['ppm']).stdout, pa);
      } else {
        assert.match(a.stdout, /^0 failed$/m);
      }
    });
  }
}

test('gfx_fb_demo draws the same picture as the plain Canvas version', () => {
  if (!existsSync('examples/gfx/gfx_demo.ruu')) return;
  const a = run([RUU, 'run', '--cap=args', 'examples/gfx/gfx_demo.ruu', '--', 'ppm']).stdout;
  const b = run([RUU, 'run', '--cap=args', 'examples/gfx/gfx_fb_demo.ruu', '--', 'ppm']).stdout;
  assert.equal(b, a);
});

test('gfx_app builds an html page with a reactor and the pointer exports', opts, () => {
  const out = join(dir, 'app');
  const r = run([RUU, 'build', 'examples/gfx/gfx_app.ruu', '--backend=wasm', '--target=html', `--out=${out}`]);
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(join(out, 'program.html'), 'utf8');
  const m = /WASM_B64 = "([^"]+)"/.exec(html);
  const mod = new WebAssembly.Module(Buffer.from(m[1], 'base64'));
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const n of ['memory', 'ruu_main', 'pointer_down', 'pointer_move', 'pointer_up', 'ruu_fb_ptr']) assert.ok(names.includes(n), n);
  assert.equal(run([RUU, 'run', 'examples/gfx/gfx_app.ruu']).status, 0, 'ruu run runs main and ignores export');
});
