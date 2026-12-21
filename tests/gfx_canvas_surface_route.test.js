// TWO IMPLEMENTATIONS OF ONE MODULE, AND THE SURFACE IS WHAT CHOOSES.
//
// engine/gpu now carries gfx.llvm.ruu and gfx.canvas.ruu: the same module for two surfaces. A file
// named <name>.<backend>.ruu is the implementation for that backend, and the resolution order picks
// by the surface the build is for - so adding the canvas implementation is exactly the kind of
// change that could quietly take the llvm route away from every llvm build, which would be a
// language change disguised as a file move.
//
// This pins both directions, on one program and one module root:
//   - an llvm build reads gfx.llvm.ruu, and the proof is that it can call surface_probe, which only
//     that implementation exports;
//   - a canvas build reads gfx.canvas.ruu, and the proof is that the same call is refused by name.
// Neither assertion can pass if the routes are swapped, and the canvas file's presence is asserted
// first so a run where it was deleted cannot pass this test by having nothing to choose between.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const gpu = join(root, 'engine/gpu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-gfx-route-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  if (which.status === 0) return which.stdout.trim();
  const env = process.env.RUU_ZIG;
  if (!env) return null;
  const probe = spawnSync('sh', ['-c', `test -x ${env} && echo ${env}`], { encoding: 'utf8' });
  return (probe.stdout ?? '').trim() || null;
}

const ZIG = zig();
const skip = ZIG ? false : 'the llvm backend needs a toolchain, and this machine has none';

// surface_probe is exported by the llvm implementation and by nothing else, so a build that can
// call it read gfx.llvm.ruu, and a build that refuses it read the canvas one.
const SRC = 'import gfx;\n\nfn main() {\n  let s = gfx::surface_probe(8, 8);\n  print("ok");\n}\n';

function build(extra) {
  const src = join(dir, 'route.ruu');
  writeFileSync(src, SRC);
  const out = join(dir, 'out');
  const r = spawnSync(process.execPath, [ruu, 'build', src, `--module-root=${gpu}`, `--out=${out}`, ...extra], {
    encoding: 'utf8', timeout: 300000, cwd: root, env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('both gfx surfaces exist, so the choice below is a real one', () => {
  assert.ok(existsSync(join(gpu, 'gfx.llvm.ruu')), 'engine/gpu/gfx.llvm.ruu is the llvm implementation and must exist');
  assert.ok(existsSync(join(gpu, 'gfx.canvas.ruu')), 'engine/gpu/gfx.canvas.ruu is the canvas implementation; if it is gone this test has nothing to choose between');
});

test('an llvm build still reads gfx.llvm.ruu with the canvas implementation beside it', { skip, timeout: 300000 }, () => {
  const b = build(['--backend=llvm']);
  assert.equal(b.status, 0, `the llvm build of a program calling gfx::surface_probe:\n${b.out}`);
});

test('a canvas build reads gfx.canvas.ruu, and surface_probe is refused by name', { skip, timeout: 300000 }, () => {
  const b = build(['--backend=js', '--target=html']);
  assert.notEqual(b.status, 0,
    'the canvas implementation does not export surface_probe, so a canvas build that succeeds here read the llvm one instead');
  assert.match(b.out, /surface_probe' is not exported by module 'gfx'/,
    `the refusal must name the export the canvas implementation does not have; got:\n${b.out.slice(-800)}`);
});
