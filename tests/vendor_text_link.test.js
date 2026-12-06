// The text stack (FreeType + HarfBuzz + SheenBidi behind the ruu_text_glue ABI) used to be linked
// whenever the four archives were found on the machine, on the theory that "unreferenced archives
// contribute nothing". They do contribute: vendorDefines turns the runtime glue on when the archives
// are there, and the glue's references pull the whole stack through the linker. So the same commit
// built on two machines gave a 3,563,748 B APK and a 5,267,745 B one - 1.7 MB of font code per ABI,
// decided by whether vendor/harfbuzz had been built there - and nothing in the build said so.
//
// These tests pin both halves of the fix: the link follows the program, and a half-built vendor
// directory says which of the four archives is missing. The archive probe is injected so they say
// the same thing on a fresh clone, on a machine with the archives, and on CI, instead of passing
// because of what happens to be built here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

const { usesTextNative, textLink, textStackNote, vendorDefines } = llvmInternals;

const IR_TEXT = 'declare i64 @ruu_std_text_shape(i64, i64, ptr)\ncall i64 @ruu_std_text_shape(i64 1, i64 2, ptr null)\n';
const IR_TEXT_ADDRESS = 'declare i64 @ruu_std_text_shape(i64, i64, ptr)\nstore ptr @ruu_std_text_shape, ptr %slot\n';
const IR_PLAIN = 'declare i64 @ruu_std_text_shape(i64, i64, ptr)\nret void\n';
const IR_IMG = 'declare i64 @ruu_std_img_decode(ptr, i64)\ncall i64 @ruu_std_img_decode(ptr null, i64 0)\n';

const allPresent = (dir, base) => `/vendor/${base}.a`;
const nonePresent = () => null;
const missingHarfbuzz = (dir, base) => (base === 'libharfbuzz' ? null : `/vendor/${base}.a`);

test('a program that never names text:: does not link the stack, even with all four archives there', () => {
  assert.equal(usesTextNative(IR_PLAIN), false);
  assert.deepEqual(textLink(null, IR_PLAIN, allPresent), []);
  // The glue define is what makes the archives reachable at all, so it has to follow the same
  // decision. With it on, an APK that never shapes a glyph still carries the stack.
  assert.doesNotMatch(vendorDefines(null, IR_PLAIN, allPresent), /RUU_VENDOR_TEXT/);
});

test('a program that names text:: links all four archives', () => {
  assert.equal(usesTextNative(IR_TEXT), true);
  assert.equal(textLink(null, IR_TEXT, allPresent).length, 4);
  assert.match(vendorDefines(null, IR_TEXT, allPresent), /#define RUU_VENDOR_TEXT 1/);
});

test('an address taken counts as naming text::, not just a call', () => {
  // Wider than a call match on purpose. The two mistakes are not equal: linking the stack for a
  // program that does not use it costs 1.7 MB, and not linking it for a program that does is a
  // program that builds and then cannot shape a glyph.
  assert.equal(usesTextNative(IR_TEXT_ADDRESS), true);
  assert.equal(textLink(null, IR_TEXT_ADDRESS, allPresent).length, 4);
});

test('no module is not proof of absence: the stack links', () => {
  assert.equal(usesTextNative(null), true);
  assert.equal(textLink(null, null, allPresent).length, 4);
});

test('a program that uses img:: does not drag the text stack in', () => {
  assert.equal(usesTextNative(IR_IMG), false);
  assert.deepEqual(textLink(null, IR_IMG, allPresent), []);
});

test('a half-built vendor directory says which archive is missing', () => {
  const note = textStackNote({ triple: 'aarch64-linux-android' }, missingHarfbuzz);
  assert.ok(note, 'the half-built tree is the state that used to be silent');
  assert.match(note, /libharfbuzz\.a/);
  assert.match(note, /aarch64-linux-android/);
  // It names the one that is missing, not the three that are there.
  assert.doesNotMatch(note, /libfreetype\.a|libtextglue\.a|libsheenbidi\.a/);
});

test('a tree with none of the four says nothing: a fresh clone builds clean', () => {
  // A fresh clone has no archives for any target, and a program that needs text there gets the
  // refusal that names the build script. Warning on every build of every program would be noise on
  // the one configuration every new checkout starts in.
  assert.equal(textStackNote(null, nonePresent), null);
});

test('a complete tree says nothing', () => {
  assert.equal(textStackNote(null, allPresent), null);
});
