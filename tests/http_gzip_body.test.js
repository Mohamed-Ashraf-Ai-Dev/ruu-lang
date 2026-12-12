// http::body_text_decoded, on the backends that have zlib::. A body the server compressed is decoded;
// a body that was never compressed is returned as it is; an encoding we do not implement is an error
// rather than text the caller silently misreads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixture = new URL('./fixtures/zlib/http_encoding.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-httpgz-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, ...(ZIG ? { RUU_ZIG: ZIG } : {}) };

const interp = spawnSync(process.execPath, [ruu, 'run', fixture], { encoding: 'utf8', env });
const expected = interp.stdout;

test('the interpreter decodes a gzip body, passes a plain one through, and refuses br', () => {
  assert.equal(interp.status, 0, interp.stderr);
  assert.match(expected, /^decoded hello compressed world, hello compressed world$/m);
  assert.match(expected, /^plain plain body$/m);
  assert.match(expected, /^br http::unsupported_encoding$/m, 'an encoding we do not implement is an error, not text');
});

for (const backend of ['js', 'llvm']) {
  test(`${backend} answers the same bytes`, { skip: backend === 'llvm' && !ZIG ? 'zig is not available' : false }, () => {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', `--backend=${backend}`, `--out=${out}`, fixture], { encoding: 'utf8', env, timeout: 240000 });
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-900));
    const run = backend === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, expected);
  });
}
