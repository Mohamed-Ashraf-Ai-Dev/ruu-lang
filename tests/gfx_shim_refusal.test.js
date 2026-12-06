// The gfx:: refusal used to end "or set RUU_SHIMENV, which the kit suites do", and the check behind
// it never read that variable: it looks at opts.link only. So a user who followed the message, set
// the variable and rebuilt got the same refusal back - a remedy that costs a build and fixes
// nothing. The suites do export RUU_SHIMENV, but their harness translates it into --link; the
// compiler reads the flag.
//
// These tests hold both halves of the promise the message makes: it names the flag, and the flag is
// what lets the build through. They call the check directly instead of building, because the defect
// was which remedy the message named, not whether zig can link a shim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

const { requireVendor } = llvmInternals;

const IR_GFX = 'declare void @ruu_gfx_fb_init(ptr)\ncall void @ruu_gfx_fb_init(ptr null)\n';
const IR_PLAIN = 'declare void @ruu_gfx_fb_init(ptr)\nret void\n';

test('the gfx:: refusal names --link, the remedy the check actually reads', () => {
  assert.throws(() => requireVendor(IR_GFX, {}, null), (e) => {
    assert.match(e.message, /--link=<libshimenv\.a>/, 'the message has to name the flag');
    assert.doesNotMatch(e.message, /RUU_SHIMENV/,
      'naming the variable as a remedy sends the reader back to the same refusal: the check reads --link');
    return true;
  });
});

test('the remedy the message names is the one that works', () => {
  assert.doesNotThrow(() => requireVendor(IR_GFX, { link: ['/tmp/libshimenv.a'] }, null));
});

test('a program that does not call gfx:: needs neither', () => {
  assert.doesNotThrow(() => requireVendor(IR_PLAIN, {}, null));
});
