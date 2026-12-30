// The position of `#define free ruu_xfree` relative to ruu_xfree's own body is load-bearing.
//
// Under RUU_WASM_GC the runtime's free() goes through the arena allocator, and ruu_xfree's
// foreign-pointer fallback (a pointer the arena does not own, such as a static string) calls libc
// free. That call is libc free only because the #define that renames free to ruu_xfree appears
// AFTER the function body: the preprocessor rewrites what follows it, not what precedes it. Move
// the #define above ruu_xfree and the fallback becomes ruu_xfree calling itself, unbounded, on
// every pointer the arena does not own - on a configuration that is opt-in (RUU_WASM_GC=1) and so
// is not built by the tests that would notice.
//
// This is a text pin, not a build: it is the ordering in the source that is the property, and a
// build of the GC configuration is not available in this suite. If the runtime is ever split into
// files, the pin moves with it rather than being deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');

test('the GC build renames free only after ruu_xfree is defined', () => {
  const fn = src.indexOf('static void ruu_xfree(void* p) {');
  const define = src.indexOf('#define free ruu_xfree');
  assert.ok(fn > 0, 'ruu_xfree is still defined in this file (the pin needs updating, not deleting)');
  assert.ok(define > 0, 'the GC build still renames free to ruu_xfree');
  assert.ok(define > fn,
    'the #define must stay BELOW ruu_xfree: its foreign-pointer fallback must reach libc free, not itself');
});

test('the fallback still calls a free that the rename has not yet reached', () => {
  // The fallback is the `if (!ruu_owns(p)) { free(p); return; }` line inside ruu_xfree. It has to
  // appear before the #define, which is the same fact as the ordering above stated in the place
  // that would break: if someone rewrites the fallback to call ruu_xfree explicitly, this pin
  // should be replaced by one that knows the new shape rather than silently passing.
  const fn = src.indexOf('static void ruu_xfree(void* p) {');
  const body = src.slice(fn, fn + 400);
  assert.match(body, /if \(!ruu_owns\(p\)\) \{ free\(p\); return; \}/,
    'the foreign-pointer fallback still calls free() by name, which the #define below renames for everything after it');
});
