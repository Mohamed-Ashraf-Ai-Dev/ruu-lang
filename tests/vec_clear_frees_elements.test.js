// clear() was three lines that stored len = 0, so every element block and every buffer the Vec held
// was dropped at the call: a Vec<Man> whose Man holds three Vec<float64>, cleared and refilled 200 a
// round, retained 1,400 blocks / 57,600 B a round (50 rounds 70,002 blocks / 2,884,104 B; 100 rounds
// 140,002 / 5,764,104 B). clear() is correct for every element type that lives inline and wrong for
// every element type that owns a block, and it could not tell the difference because it never looked
// at the element type.
//
// The fixture reads every element into a sink, and the printed value is asserted at both sizes, so a
// fixture folded away cannot pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/vec-clear/clear_refill.ruu');
const dir = mkdtempSync(join(tmpdir(), 'vecclear-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

function run(rounds, so) {
  const d = mkdtempSync(join(dir, 'b-'));
  const src = readFileSync(fixture, 'utf8').replace('ROUNDS', String(rounds));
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

test('clear() releases the elements it drops, so clear-and-refill is flat', { timeout: 600000 }, () => {
  assert.ok(have('cc'), 'a C compiler is needed for the allocation counter');
  const so = join(dir, 'mt.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const a = run(50, so), b = run(100, so);
  assert.equal(a.printed, '30000.0', 'the fixture must compute its value');
  assert.equal(b.printed, '60000.0');
  const blocks = (b.blocks - a.blocks) / 50;
  const bytes = (b.bytes - a.bytes) / 50;
  assert.equal(blocks.toFixed(2), '0.00', `blocks per round ${blocks}: clear() is dropping its elements`);
  assert.equal(bytes.toFixed(2), '0.00', `bytes per round ${bytes}: clear() is dropping its elements`);
});
