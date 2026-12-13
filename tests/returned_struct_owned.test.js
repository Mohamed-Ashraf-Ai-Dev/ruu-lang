// A struct returned from a call and bound fresh was never freed: the caller's drop proof refused any
// literal whose non-scalar field was not itself fresh, and a string field built by a call -
// `Holder { name: to_string(i) }` - was refused because the freshness test only knew struct-returning
// callees. The whole struct then leaked, the Vec field and its buffer with it: 5.00 blocks / 125.0 B
// an iteration on tests/ret/ret_struct_owned.ruu at ca7b498e. The fixture reads both fields and the
// test asserts the printed value, because a fixture that can be optimised away proves nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/ret/ret_struct_owned.ruu');
const dir = mkdtempSync(join(tmpdir(), 'retstruct-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

function run(iterations, so) {
  const d = mkdtempSync(join(dir, 'b-'));
  const src = readFileSync(fixture, 'utf8').replace('i < 2000', `i < ${iterations}`);
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `program failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), printed: r.stdout.trim() };
}

test('a returned struct with owned fields costs nothing per iteration, and prints the right answer', { timeout: 600000 }, () => {
  assert.ok(have('cc'), 'a C compiler is needed for the allocation counter');
  const so = join(dir, 'mt.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = run(2000, so), b = run(4000, so);
  // The value depends on the iteration count: 8890 at 2000 and 18890 at 4000, which is 8890 + 10000.
  // Both are asserted so a fixture optimised away to a constant cannot pass.
  assert.equal(a.printed, '8890', 'the fixture must compute its value');
  assert.equal(b.printed, '18890');
  const blocks = (b.blocks - a.blocks) / 2000;
  const bytes = (b.bytes - a.bytes) / 2000;
  assert.equal(blocks.toFixed(2), '0.00', `blocks per iteration ${blocks}: the returned struct or one of its fields is still leaking`);
  assert.equal(bytes.toFixed(2), '0.00', `bytes per iteration ${bytes}`);
});
