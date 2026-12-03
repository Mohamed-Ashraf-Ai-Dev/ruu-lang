import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
// core::clone of a reference parameter copies the referent; the copy outlives the frame.
const dir = mkdtempSync(join(tmpdir(), 'ruu-cloneref-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const zig = !!llvmInternals.findZig();
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
for (const fx of ['clone_ref_vec', 'clone_ref_more']) {
  const file = `tests/fixtures/${fx}.ruu`;
  const ref = run(['bin/ruu.js', 'run', file]);
  test(`${fx}: interpreter runs`, () => { assert.equal(ref.status, 0, ref.stderr); assert.ok(ref.stdout.length > 0); });
  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`${fx}: ${backend} matches ruu run`, { skip: backend !== 'js' && !zig && 'Zig unavailable' }, () => {
      const out = join(dir, `${fx}-${backend}`);
      const b = run(['bin/ruu.js', 'build', file, `--backend=${backend}`, `--out=${out}`]);
      assert.equal(b.status, 0, b.stderr);
      const r = backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' }) : run([join(out, 'program.mjs')]);
      assert.equal(r.stdout, ref.stdout);
      assert.equal(r.status, ref.status);
    });
  }
}
