// The host framebuffer shim (fb/shim_env.c) that gfx programs link on a host build.
// A test that needs it declares it by calling hostShim(): RUU_SHIMENV is used when it names an
// existing file, and otherwise the shim is built here from the source with the zig the llvm backend
// uses, so a bare local run and CI run the same programs. Null only when there is no zig, and the
// caller's skip then says so. -mcpu=baseline matches the CI recipe: a host-native object would
// not run on a different machine.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// THE KEY IS A FUNCTION OF EVERY FILE THE SHIM IS COMPILED FROM, and it is exported so a test can
// hold it to that: tests/shim_cache_key.test.js changes only the header in a copy of the tree and
// requires the key to move. Without that case the fix is a claim, and this row exists because a claim
// about a cache key was wrong once already.
export const SHIM_HEADERS = ['compiler/backend/fbrow/blend_row.h'];
export function shimKey(rootDir) {
  const h = createHash('sha256').update(readFileSync(join(rootDir, 'fb', 'shim_env.c')));
  for (const rel of SHIM_HEADERS) h.update(readFileSync(join(rootDir, rel)));
  return h.digest('hex').slice(0, 16);
}

let cached;
export function hostShim() {
  const env = process.env.RUU_SHIMENV;
  if (env && existsSync(env)) return env;
  if (cached !== undefined) return cached;
  let zig = process.env.RUU_ZIG;
  if (!zig) { try { zig = llvmInternals.findZig(); } catch { zig = null; } }
  if (!zig) return (cached = null);
  const src = join(root, 'fb', 'shim_env.c');
  // THE KEY COVERS EVERY FILE THE SHIM IS COMPILED FROM, not just its .c. shim_env.c includes
  // compiler/backend/fbrow/blend_row.h, and the coverage change on 25 Dec edits exactly that header:
  // with the key taken from the .c alone the cached object kept the old blend, so a test run on a tree
  // that had the change measured the tree before it. That is the instrument answering about a build
  // nobody made, and it cost an hour of a lane believing the fix did nothing locally while CI, on a
  // fresh box, showed it working.
  const key = shimKey(root);
  const dir = join(tmpdir(), `ruu-hostshim-${key}`);
  mkdirSync(dir, { recursive: true });
  const o = join(dir, 'shim_env.o');
  if (!existsSync(o)) {
    const r = spawnSync(zig, ['cc', '-O2', '-mcpu=baseline', '-c', src, '-o', o], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`cannot build fb/shim_env.c: ${r.stderr}`);
  }
  return (cached = o);
}
