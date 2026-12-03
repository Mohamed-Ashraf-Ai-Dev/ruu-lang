// A negated zero constant stays -0 on every backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-negzero-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const file = new URL('./fixtures/js_negative_zero.ruu', import.meta.url).pathname;
const node = (a) => spawnSync(process.execPath, a, { encoding: 'utf8' });
const zig = spawnSync('zig', ['version'], { encoding: 'utf8' }).status === 0;
const want = node([cli, 'run', file]).stdout;

test('interpreter gives -Infinity for every negated zero', () => {
  assert.ok(want.split('\n').filter(Boolean).every((l) => l === '-Infinity'), want);
  assert.equal(want.split('\n').filter(Boolean).length, 5);
});
for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} matches the interpreter`, { skip: backend !== 'js' && !zig }, () => {
    const out = join(dir, backend);
    const b = node([cli, 'build', file, `--backend=${backend}`, `--out=${out}`]);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : node([join(out, 'program.mjs')]);
    assert.equal(r.stdout, want);
  });
}
