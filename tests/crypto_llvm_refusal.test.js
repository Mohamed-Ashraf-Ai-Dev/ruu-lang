import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const zig = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// 'shield let' wipes a secret when its scope ends. This file used to assert that the llvm and
// wasm backends refused it with a located, named error. They lower the wipe now (the llvm
// backend calls ruu_rt_wipe_secret on every scope exit and keeps the value that is returned),
// so the check is parity instead: the artifact prints exactly what `ruu run` prints.
const dir = mkdtempSync(join(tmpdir(), 'crypto-shield-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const src = join(dir, 's.ruu');
writeFileSync(src, 'fn main() {\n  shield let k = crypto::secret_from_bytes(crypto::utf8("x"));\n  print(to_string(crypto::secret_len(k)));\n}\n');

for (const backend of ['llvm', 'wasm']) {
  test(`shield let builds and runs on ${backend}, matching ruu run`, { skip: zig ? false : 'zig is not available' }, () => {
    const out = join(dir, `o-${backend}`);
    const ref = spawnSync(process.execPath, ['bin/ruu.js', 'run', src], { encoding: 'utf8' });
    assert.equal(ref.status, 0, ref.stderr);
    const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const run = backend === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ref.stdout);
  });
}
