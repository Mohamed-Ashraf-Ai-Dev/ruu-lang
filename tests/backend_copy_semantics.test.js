// A COPY COPIES ON EVERY BACKEND - and no native may copy on one backend and alias on another.
//
// Found on 11 Dec: llvm's binary::copy was `return (char*)a;` while the interpreter's was
// bytesOf(b).slice(), and crypto::verified_payload and crypto::proof_to_bytes had the same split. A
// program that copied bytes to be safe got the opposite of safety on the backend that ships, and
// freeing the copy would have freed the caller's block: with the alias body restored, the gate's
// bytes-copy row dies `free(): double free detected in tcache 2` (exit 250).
//
// WHY THIS TEST IS A DERIVATION AND NOT A RUN. The obvious fixture - mutate the copy, assert the
// source did not move - cannot be written: `bytes` is immutable and the std has no mutator native
// (the 25 binary:: names in compiler/backend/runtime.js contain no set/write/fill). The next obvious
// one - copy from a short-lived source, read it after the source's scope - was MEASURED not to
// distinguish the two: with the alias planted in llvm, that program still printed
// `len 4 hex 61626364 other 8` on all four backends, because the allocator hands the same bytes back.
// A check that prints the same thing on a broken compiler is not a check, so it was removed instead
// of shipped. The only observable difference is ownership, and that is the gate's bytes-copy row.
//
// What is left is the class itself, read out of the compiler's own declarations: every native whose
// C body hands its argument back, and every native whose interpreter body does while the C body
// allocates. Both lists must be empty. The count is never written down here - the generator prints
// the entries and this test asserts there are none - so a new divergence reds with its own name.
//
// PROVED RED before it was trusted: with `'binary::copy': safeNative((b) => b)` planted in
// compiler/backend/runtime.js the tool printed
//   interpreter-alias	ruu_std_bin_concat0	binary::copy	returns b
// and with `char* ruu_std_bin_concat0(const char* a) { return (char*)a; }` in llvm.js it printed the
// llvm-alias line. Both were seen, on those exact inputs, before this test existed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('no native copies on one backend and aliases on another', () => {
  const r = spawnSync(process.execPath, [join(root, 'compiler/backend/fresh-result-natives.mjs'), '--alias-list'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the derivation failed: ${(r.stderr || '').trim().split('\n').slice(-2).join(' | ')}`);
  const lines = (r.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(lines, [],
    `a copy-semantics divergence exists; every line below is one native whose block is somebody else's:\n${lines.join('\n')}`);
});
