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
let cached;
export function hostShim() {
  const env = process.env.RUU_SHIMENV;
  if (env && existsSync(env)) return env;
  if (cached !== undefined) return cached;
  let zig = process.env.RUU_ZIG;
  if (!zig) { try { zig = llvmInternals.findZig(); } catch { zig = null; } }
  if (!zig) return (cached = null);
  const src = join(root, 'fb', 'shim_env.c');
  const key = createHash('sha256').update(readFileSync(src)).digest('hex').slice(0, 16);
  const dir = join(tmpdir(), `ruu-hostshim-${key}`);
  mkdirSync(dir, { recursive: true });
  const o = join(dir, 'shim_env.o');
  if (!existsSync(o)) {
    const r = spawnSync(zig, ['cc', '-O2', '-mcpu=baseline', '-c', src, '-o', o], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`cannot build fb/shim_env.c: ${r.stderr}`);
  }
  return (cached = o);
}
