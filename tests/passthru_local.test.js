// A call result whose block belongs to a LOCAL, passed by value into a pass-through that returns it,
// then by value into a callee that frees it. Both sides used to claim the block: the callee freed the
// parameter, and the caller freed the local at the end of the block, so the program aborted with
// "free(): double free detected in tcache 2" (rc 134) with no detector and nothing special in the
// environment. The interpreter printed the right answer, so the defect was in the native backend.
//
// The rule that was wrong is the pass-through allowance: a by-value mention of a Vec local is allowed
// because "the callee returns the parameter and never frees it, so nothing left the caller". That is
// true of the pass-through and false one call later, when its result is handed to a callee that does
// free its parameter. The analysis now refuses that shape, which drops the caller's claim and lets the
// single free inside the callee stand.
//
// A double free aborts, so this test needs no detector to be red: the run itself is the assertion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
if (!ZIG) throw new Error('the pass-through ownership test needs RUU_ZIG (the zig compiler); it is unset');

const dir = mkdtempSync(join(tmpdir(), 'ruu-passthru-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a pass-through result handed to a callee that frees it is freed once', () => {
  const src = readFileSync(join(root, 'tests/passthru-local/passthru_local.ruu'), 'utf8');
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--emit-ir', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);

  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the program aborted (${r.status}), which is the double free this test exists for: ${r.stderr}`);
  assert.equal(r.stdout.trim(), 'acc 12000.0', 'the answer changed: a free of the wrong block removes a leak and changes the result');

  // And the caller must not claim the block at all: the only free is the one inside the callee.
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const at = ir.indexOf('define void @ruuf_main');
  const body = ir.slice(at, ir.indexOf('\ndefine ', at + 10));
  const frees = (body.match(/call void @ruu_rt_vec_free\(/g) ?? []).length;
  assert.equal(frees, 0, `main still frees a Vec block the callee owns (${frees} vec_free sites): both sides claim it`);
});

// THE COUNT. The abort test above says the shape does not free twice; it says nothing about what the
// shape leaks, and it would have passed through the 16 bytes a call the row at 03:26 described. This
// counts the by-value parameter drop at two sizes: the slope is the assertion, and it is zero because
// 295995eb9 made the callee's drop free the block as well as the buffer. Revert that rule and the
// slope is 2.00 blocks / 48.00 B a call (measured on 5fdc4902), which this fails on.
test('a Vec parameter that drops is freed whole, not half: the slope is zero at two sizes', () => {
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', join(dir, 'mtrack.so'), join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);
  const src = readFileSync(join(root, 'tests/passthru-local/param_drop.ruu'), 'utf8');
  const file = join(dir, 'param_drop.ruu');
  writeFileSync(file, src);
  const out = join(dir, 'drop-out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const at = (n) => {
    const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: join(dir, 'mtrack.so') } });
    assert.equal(r.status, 0, `n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${n}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = at(2000), c = at(4000);
  const blocksPer = (c.blocks - a.blocks) / 2000, bytesPer = (c.bytes - a.bytes) / 2000;
  assert.equal(blocksPer, 0, `a Vec parameter that drops leaks ${blocksPer} blocks a call, not 0.00: the drop freed the buffer and not the block (295995eb9)`);
  assert.equal(bytesPer, 0, `the same shape leaks ${bytesPer} B a call, not 0.00`);
});
