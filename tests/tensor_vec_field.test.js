// A struct whose owned Vec field was built by a CALL inside the callee - `let v = zeros(n); return
// T { data: v }` - was refused by the return proof, because the field's provenance was a local bound
// to a call and freshFieldValue only accepted a local bound to Vec::new(). Every call then retained
// the whole buffer: 4 blocks / 131,112 B a call at ca7b498e + ae9d981e, which is the shape the tensor
// library has (a 16,384-element float64 buffer is 131,072 bytes).
//
// The fixture is one line of Ruu and no tensor code. It reads the element it builds, and the printed
// value is asserted at both sizes, so a fixture folded to a constant cannot pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/tensor/vec_in_callee.ruu');
const dir = mkdtempSync(join(tmpdir(), 'tensorfield-'));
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
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `program failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), printed: r.stdout.trim() };
}

test('a struct field built by a call inside the callee is owned, not stranded', { timeout: 600000 }, () => {
  assert.ok(have('cc'), 'a C compiler is needed for the allocation counter');
  const so = join(dir, 'mt.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = run(3, so), b = run(6, so);
  assert.equal(a.printed, '3.0', 'the fixture must compute its value');
  assert.equal(b.printed, '6.0');
  // Three more calls must cost nothing: the difference is what a stranded buffer looks like.
  const blocks = (b.blocks - a.blocks) / 3;
  const bytes = (b.bytes - a.bytes) / 3;
  assert.equal(blocks.toFixed(2), '0.00', `blocks per call ${blocks}: the returned buffer is stranded`);
  assert.equal(bytes.toFixed(2), '0.00', `bytes per call ${bytes}: the returned buffer is stranded`);
});
