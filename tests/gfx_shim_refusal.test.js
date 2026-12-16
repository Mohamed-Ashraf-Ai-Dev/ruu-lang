// The gfx:: framebuffer shim: the build supplies it, and --link still wins.
//
// This used to hold a refusal: a host build of a program that draws was stopped and told to compile
// fb/shim_env.c itself. The refusal ended with a flag to pass, and an earlier version of it named an
// environment variable the check never read, so a reader who followed the message got the same
// refusal back - a remedy that cost a build and fixed nothing. The remedy that is worth anything is
// none: the compiler knows where the shim is and which zig builds it. What these tests hold now is
// that a gfx program builds with no flag at all, that the object the build chose is a real file, and
// that a program which does not draw gets no link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { llvmInternals } from '../compiler/backend/llvm.js';

const { requireVendor } = llvmInternals;

const IR_GFX = 'declare void @ruu_gfx_fb_init(ptr)\ncall void @ruu_gfx_fb_init(ptr null)\n';
const IR_PLAIN = 'declare void @ruu_gfx_fb_init(ptr)\nret void\n';

test('a gfx program needs no flag: the build supplies the shim', () => {
  const opts = {};
  requireVendor(IR_GFX, opts, null);
  assert.equal(opts.link.length, 1, 'the build must have added the shim to the link');
  assert.ok(existsSync(opts.link[0]), `the shim object it chose is not on disk: ${opts.link[0]}`);
  assert.match(opts.link[0], /shim_env\.o$/, 'it must be the shim object');
});

test('--link still wins when it is given', () => {
  const opts = { link: ['/tmp/libshimenv.a'] };
  assert.doesNotThrow(() => requireVendor(IR_GFX, opts, null));
  assert.deepEqual(opts.link, ['/tmp/libshimenv.a'], 'an explicit link must not be replaced');
});

test('a program that does not call gfx:: links nothing extra', () => {
  const opts = {};
  assert.doesNotThrow(() => requireVendor(IR_PLAIN, opts, null));
  assert.equal(opts.link, undefined, 'nothing was added for a program that never draws');
});
