// A BORROW OF A SCALAR FIELD TO A CALLEE THAT KEEPS NOTHING IS NOT AN ESCAPE OF THE STRUCT'S BLOCK.
//
//   field-borrow  `sink(&s.v)` with an empty sink: on main fc85a6b 1.00 block / 8.00 B an
//                 iteration, because the borrow was judged by the whole-value proof, whose
//                 parameter is the struct's type and is not the `&int32` sink declares. After:
//                 flat, with the answer asserted at both n.
//   keeps-return  the same borrow to a callee that RETURNS the pointer. That one really does hand
//                 a pointer into the block out of the call, so the free must still be refused and
//                 the fixture must still leak - it is the negative control, and it is why the
//                 answer is asserted on both fixtures: a free here would be read through `r`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/struct-field-borrow');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fldbrw-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so, expectAnswer) {
  const d = tempDir();
  const raw = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  writeFileSync(join(d, 'main.ruu'), raw.replace('i < 2000', `i < ${n}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], {
    encoding: 'utf8',
    env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165', MALLOC_CHECK_: '3' },
  });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const said = new RegExp(`done ${name} (\\d+)`).exec(r.stdout);
  assert.ok(said, `${name}: no summary line: ${r.stdout}`);
  assert.equal(Number(said[1]), expectAnswer(n), `${name}: answered ${said[1]}, not ${expectAnswer(n)} for n=${n}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a borrow of a scalar field is not an escape unless the callee keeps the pointer', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const a = run('field-borrow', 2000, so, (k) => 2 * k);
  const b = run('field-borrow', 4000, so, (k) => 2 * k);
  assert.equal(((b.blocks - a.blocks) / 2000).toFixed(2), '0.00', `${(b.blocks - a.blocks) / 2000} blocks per iteration - the struct block was not freed`);
  assert.equal(((b.bytes - a.bytes) / 2000).toFixed(2), '0.00', `${(b.bytes - a.bytes) / 2000} bytes per iteration - the struct block was not freed`);
  // THE NEGATIVE CONTROL. give() returns the pointer, so the block must stay unfreed; the answer
  // (2 + 2 per iteration) is asserted in run(), and a free would be read through `r`.
  const c = run('keeps-return', 2000, so, (k) => 4 * k);
  const d2 = run('keeps-return', 4000, so, (k) => 4 * k);
  const perBlocks = (d2.blocks - c.blocks) / 2000;
  assert.ok(perBlocks >= 0.9, `keeps-return: ${perBlocks} blocks per iteration - the callee returns the pointer, so the free must still be refused`);
});
