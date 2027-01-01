// The kit derives a line height from the TALLER face, so a paragraph of Arabic is not led by the Latin
// face's ascent and descent.
//
// shaped_metrics answered "the face's own leading" with the Latin face only. At 45 px Plex asks for 58
// and Amiri for 79, so a paragraph of Arabic set to the derived number had its lines 21 px too close -
// and closer than the 5x7-era number the derive path was meant to replace. This asserts the derivation
// answers the larger of the two, which is the only answer that is right for a line whose script the
// layout does not know in advance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-kit-leading-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const ZIG = zig();

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

test('a derived line height comes from the taller face, not the Latin one', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const out = join(dir, 'lead');
  const args = [ruu, 'build', join(root, 'tests/kit/leading/main.ruu'), '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--module-root=${join(root, 'examples/kit-demo')}`, '--cap=args', '--cap=env',
    `--link=${shim()}`, `--out=${out}`];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(r.status, 0, `the probe builds:\n${r.stdout}\n${r.stderr}`);
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000, env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' } });
  assert.equal(run.status, 0, `the probe ran:\n${run.stdout}\n${run.stderr}`);
  const text = (run.stdout ?? '') + (run.stderr ?? '');
  const field = (name) => {
    const m = new RegExp(`${name}=(-?\\d+)`).exec(text);
    assert.ok(m, `the probe printed ${name}: ${text}`);
    return Number(m[1]);
  };
  assert.equal(field('font_ok'), 1, `both faces loaded:\n${text}`);
  assert.equal(field('rtl_ok'), 1, `the Arabic face loaded:\n${text}`);
  const latin = field('latin_leading');
  const arabic = field('arabic_leading');
  const derived = field('derived');
  assert.ok(arabic > latin, `the Arabic face asks for more leading than the Latin one at this size (${arabic} against ${latin}):\n${text}`);
  assert.equal(derived, Math.max(latin, arabic), `the derived line height is the taller face's (${derived} against max(${latin}, ${arabic})):\n${text}`);
  assert.equal(field('derived_title'), Math.max(latin, arabic), `the derived title line height is the taller face's:\n${text}`);
});
