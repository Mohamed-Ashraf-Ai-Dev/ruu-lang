// The host framebuffer shim (fb/shim_env.c) that gfx programs link on a host build.
// A test that needs it declares it by calling hostShim(): RUU_SHIMENV is used when it names an
// existing file, and otherwise the shim is built here from the source with the zig the llvm backend
// uses, so a bare local run and CI run the same programs. Null only when there is no zig, and the
// caller's skip then says so. -mcpu=baseline matches the CI recipe: a host-native object would
// not run on a different machine.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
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

// THE SHIM NAMES ITSELF. An environment variable that substitutes a prebuilt native library for the
// one in the tree is a memory, like a remote-tracking ref or a head quoted from a message - and until
// this line existed nothing in a measurement said which library it had measured. alpha_blend_unit was
// RED locally on main and on the branch while CI on the same tree was GREEN, because RUU_SHIMENV
// pointed at a libshimenv.a built before the 25 Dec blend_row.h coverage change; the lane had to be
// red in two places at once before the contradiction surfaced, and every local pixel number taken
// while that variable was set is indistinguishable after the fact from a good one.
let announced = false;
function announce(identity, envPath) {
  if (announced) return;
  announced = true;
  console.log(`RUU-SHIM: ${identity.source} ${identity.path} sha256=${identity.sha256}`);
  if (!envPath) return;
  // THE WARNING IS FOR THE PERSON WHO SET IT AND FORGOT. A substituted library is only dangerous when
  // nobody remembers it is there, so the warning compares its mtime with the newest source it shadows
  // and says so in one line rather than leaving a reader to work it out from a red test.
  let newest = 0, newestFile = '';
  for (const rel of ['fb/shim_env.c', ...SHIM_HEADERS]) {
    try {
      const t = statSync(join(root, rel)).mtimeMs;
      if (t > newest) { newest = t; newestFile = rel; }
    } catch { /* a missing source is the caller's problem, not this line's */ }
  }
  const stale = newest > identity.mtimeMs;
  console.log(`RUU-SHIM: WARNING RUU_SHIMENV is set, so this run measures ${envPath} and not the tree: `
    + `the library is ${stale ? 'OLDER' : 'newer'} than ${newestFile} `
    + `(${new Date(identity.mtimeMs).toISOString()} against ${new Date(newest).toISOString()}). `
    + `Unset it to measure the tree.`);
}

export function shimIdentity(file) {
  const st = statSync(file);
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
  return { path: file, sha256, mtimeMs: st.mtimeMs, source: process.env.RUU_SHIMENV === file ? 'RUU_SHIMENV' : 'built from tree' };
}

let cached;
export function hostShim() {
  const env = process.env.RUU_SHIMENV;
  if (env && existsSync(env)) { announce(shimIdentity(env), env); return env; }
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
  announce(shimIdentity(o), null);
  return (cached = o);
}
