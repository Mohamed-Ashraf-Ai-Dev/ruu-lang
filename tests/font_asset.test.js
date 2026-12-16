// font::from_asset, over the wrapper's asset service stand-in.
//
// The face is served from <app-dir>/assets/fonts/face.ttf by tests/android_asset/fake_asset.js, the
// same stand-in the asset module's own tests use, so the read path - request shape, temp file,
// parse - is the real one and the only thing missing is a phone. The assertions are the ones that
// can tell a face from a fallback: a loaded face measures "ii" narrower than "WW" and leaves
// antialiased pixels; the bitmap fallback measures them equal and leaves none.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('font::from_asset loads a face that ships in the app assets', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, async () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-fontasset-'));
  mkdirSync(join(d, 'assets', 'fonts'), { recursive: true });
  // A real TrueType face, served as an APK asset would be. The repo carries its faces as base64
  // modules (tests/fonts/font_plex.ruu); this writes one out as the bytes an APK would hold, so the
  // test reads a face the same way the app does and not through a decode path of its own.
  const chunks = [...readFileSync(new URL('./fonts/font_plex.ruu', import.meta.url), 'utf8')
    .matchAll(/v\.push\("([^"]*)"\)/g)].map((m) => m[1]).join('');
  const face = Buffer.from(chunks, 'base64');
  assert.ok(face.length > 1000, `the face decoded to ${face.length} bytes`);
  writeFileSync(join(d, 'assets', 'fonts', 'face.ttf'), face);
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/font_asset.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  // --cap=env: asset.ruu reads GFX_DIR to find the wrapper's directory, which is the capability the
  // app's own README documents for any host test of anything that talks to the wrapper.
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    '--cap=env', '--fs-open', `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const fake = new URL('./android_asset/fake_asset.js', import.meta.url).pathname;
  const fw = spawn('node', [fake, d]);
  const out = await new Promise((res) => {
    let acc = '';
    setTimeout(() => {
      const p = spawn(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '200', SHIM_H: '60' } });
      p.stdout.on('data', (x) => { acc += x; });
      p.stderr.on('data', (x) => { acc += x; });
      p.on('close', () => { fw.kill(); res(acc); });
      setTimeout(() => { p.kill(); fw.kill(); res(acc); }, 60000);
    }, 400);
  });
  const num = (tag) => {
    const m = out.match(new RegExp(`^${tag} (-?\\d+)$`, 'm'));
    assert.ok(m, `${tag} missing:\n${out}`);
    return Number(m[1]);
  };
  assert.match(out, /^loaded true$/m, out);
  assert.ok(num('measure_ii') < num('measure_WW'),
    `a loaded face measures "ii" narrower than "WW": ${num('measure_ii')} vs ${num('measure_WW')}`);
  assert.ok(num('grey') > 0, 'a loaded face draws antialiased pixels');
  // and a name that is not packaged is an error, not an empty face
  assert.match(out, /^missing_code asset::not_found$/m, out);
});
