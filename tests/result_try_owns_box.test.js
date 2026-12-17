// The `?` form of the Result wrapper, which is the form people actually write. `?` is an expression,
// not a binding, so the drop pass never saw it: Try loaded the tag, branched, read the payload out and
// freed nothing on either edge. The box is consumed at the `?`, so the Ok edge releases it - after the
// payload load, because a scalar payload lives inside the box.
//
// A fresh call's box only: `let res = f(); res?` is a binding's box and is freed where the binding
// dies, so the double-free control (tests/result_payload_double_free.test.js) and this test have to
// keep passing together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/result/try_scalar.ruu');
const dir = mkdtempSync(join(tmpdir(), 'resulttry-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

function run(calls, so) {
  const d = mkdtempSync(join(dir, 'b-'));
  const src = readFileSync(fixture, 'utf8').replace('CALLS', String(calls));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `program failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), printed: r.stdout.trim() };
}

test('? releases the box it consumes, and reading the payload first keeps the value right', { timeout: 600000 }, () => {
  assert.ok(have('cc'), 'a C compiler is needed for the allocation counter');
  const so = join(dir, 'mt.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = run(1000, so), b = run(2000, so);
  assert.equal(a.printed, '499500');
  assert.equal(b.printed, '1999000');
  assert.equal(((b.blocks - a.blocks) / 1000).toFixed(2), '0.00', 'blocks per call: the ? box is still leaking');
  assert.equal(((b.bytes - a.bytes) / 1000).toFixed(2), '0.00', 'bytes per call: the ? box is still leaking');
});
