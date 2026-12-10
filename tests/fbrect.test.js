import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { hostShim } from './_shim.js';

// What the framebuffer rectangle fill writes.
//
// ruu_gfx_fb_rect used to write four channel bytes a pixel. It now builds those four bytes once and
// stores them as one word, which is a 4.7x on the full-screen clear on the host and is only safe if
// the bytes land in the same order in the same places. tests/kit/fbrect.ruu writes a value whose four
// channels are all different, a translucent one, a rectangle cut by the left and top edges, and a
// single pixel, then reads every one back through px_get.
//
// The same function is the host shim's (fb/shim_env.c) and the device runtime's (the C in
// compiler/backend/llvm.js), so a byte order mistake on either would be the same mistake here.
const tc = getBackend('llvm').available();
const shim = tc.ok ? hostShim() : null;
const skip = tc.ok
  ? (shim ? false : 'zig is not on this runner, so the host framebuffer shim cannot be built')
  : `zig unavailable: ${tc.reason}`;
const dir = mkdtempSync(join(tmpdir(), 'ruu-fbrect-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const EXPECTED = [
  'fbrect clear corner 17,34,51,255 far 17,34,51,255',
  'fbrect opaque start 255,128,0,255 end 255,128,0,255 right_of 17,34,51,255 below 17,34,51,255',
  'fbrect translucent start 16,32,48,64 end 16,32,48,64 right_of 17,34,51,255',
  'fbrect clipped inside 0,255,0,255 corner 0,255,0,255 outside 255,128,0,255',
  'fbrect single 0,0,0,128 neighbour 17,34,51,255',
];

test('the framebuffer fill writes the same four bytes in the same order', { skip }, () => {
  const out = join(dir, 'fbrect');
  const b = spawnSync(process.execPath, ['--no-warnings', RUU, 'build', 'tests/kit/fbrect.ruu',
    '--backend=llvm', '--module-root=engine/gpu', `--link=${shim}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});
