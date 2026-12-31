// A COMPILED program presents the same pixels on wasm as on llvm.
//
// tests/gfx_seam_parity.test.js compares the nine seam functions directly: a replayed call sequence, C
// against JS. This one is the level above it - the same Ruu program built twice, drawing through gfx.ruu
// (backend-neutral) and reaching the platform through the per-backend seam, and the presented surfaces
// compared byte for byte. If the split, the seam modules or the host were wrong anywhere, the two
// pictures would differ.
//
// The program has no extern "C" of its own (tests/gfx_seam/program.ruu), so the only thing that can
// differ between the two runs is the seam. Its drawing is the shape the seam gate uses - a fill, rects
// with one clipped on two edges, a translucent span and an opaque one, a rounded rect, a present -
// because one rect proves almost nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const dir = mkdtempSync(join(tmpdir(), 'ruu-seam-prog-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const W = 64, H = 48;

function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const ZIG = zig();

function build(backend, out, extra = []) {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/gfx_seam/program.ruu'),
    `--backend=${backend}`, `--module-root=${join(root, 'engine/gpu')}`, ...extra, `--out=${out}`],
    { encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(r.status, 0, `the ${backend} build:\n${r.stdout}\n${r.stderr}`);
}

test('the same program presents the same pixels on llvm and on wasm', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const obj = join(dir, 'shim_env.o'), lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  assert.equal(spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' }).status, 0, 'libshimenv.a is built');

  const llvmOut = join(dir, 'llvm'), wasmOut = join(dir, 'wasm');
  build('llvm', llvmOut, [`--link=${lib}`, '--android-gfx', '--cap=args']);
  build('wasm', wasmOut);

  const llvmPpm = join(dir, 'llvm.pam');
  const runL = spawnSync(join(llvmOut, 'program'), [], { encoding: 'utf8', timeout: 120000,
    env: { ...process.env, FB_DUMP_RGBA: '1', SHIM_FB_DUMP_PATH: llvmPpm, SHIM_W: String(W), SHIM_H: String(H) } });
  assert.equal(runL.status, 0, `the llvm program ran:\n${runL.stdout}\n${runL.stderr}`);

  // the embedder's host: the gfx seam, and a dump of the presented surface when the program ends
  const hostSrc = [
    "import { writeFileSync } from 'node:fs';",
    `import { installGfxHost } from ${JSON.stringify(join(root, 'compiler/backend/gfx_host.js'))};`,
    "const host = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) };",
    `installGfxHost(host, { surfaceW: ${W}, surfaceH: ${H} });`,
    "process.on('exit', () => {",
    "  const { surf, w, h } = host.$gfxSurface();",
    "  const header = Buffer.from(['P7', 'WIDTH ' + w, 'HEIGHT ' + h, 'DEPTH 4', 'MAXVAL 255', 'TUPLTYPE RGB_ALPHA', 'ENDHDR', ''].join('\\n'));",
    "  writeFileSync(" + JSON.stringify(join(dir, 'wasm.pam')) + ", Buffer.concat([header, Buffer.from(surf)]));",
    "});",
    "export default host;",
    "",
  ].join('\n');
  writeFileSync(join(wasmOut, 'host.mjs'), hostSrc);
  const runW = spawnSync(process.execPath, [join(wasmOut, 'program.mjs')], { encoding: 'utf8', timeout: 120000, cwd: wasmOut });
  assert.equal(runW.status, 0, `the wasm program ran:\n${runW.stdout}\n${runW.stderr}`);

  // the program's own checksum agrees across the two backends before the surfaces are compared
  const ck = (out) => { const m = /checksum=(\d+)/.exec(out); assert.ok(m, `the program printed a checksum: ${out}`); return m[1]; };
  assert.equal(ck(runW.stdout), ck(runL.stdout), 'the same canvas checksum on both backends');

  const a = readFileSync(llvmPpm), b = readFileSync(join(dir, 'wasm.pam'));
  assert.equal(a.length, b.length, `both presented the same surface size (${a.length} against ${b.length})`);
  let firstDiff = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { firstDiff = i; break; }
  const hdr = a.indexOf('ENDHDR\n') + 7;
  const ch = ['r', 'g', 'b', 'a'][(firstDiff - hdr) % 4];
  const where = firstDiff < 0 ? '' : ` first differs at byte ${firstDiff} (pixel ${Math.floor((firstDiff - hdr) / 4)}, channel ${ch}): llvm=${a[firstDiff]} wasm=${b[firstDiff]}`;
  assert.equal(firstDiff, -1, `the presented surfaces are byte-identical.${where}`);
});
