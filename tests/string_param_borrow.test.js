// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A string passed by value to a function that only reads it is a borrow, so the CALLER frees it at
// the end of its own body. Neither side freed it before: the caller treated the call as a move and
// the callee never frees a parameter, so every call leaked len+1 bytes - 5 bytes on a four-digit
// number, on every call with a string argument, in every program.
//
// The control is the callee that KEEPS the string: it stores the parameter into a struct it returns,
// so the block outlives the call and the caller must not free it. That row is expected to keep
// leaking, and it is the row that would catch a proof that frees too eagerly.
//
// ITS NUMBER MOVED FROM 3.00 / 21.00 TO 2.00 / 13.00 ON 25 DEC at 2da9ba9c, and again to
// 1.00 / 5.00 on 29 DEC at 954e57089, and the intent did not move either time. What the row is for is
// unchanged: the string the callee keeps is never freed by the caller. At 954e57089 the caller started
// taking the struct BLOCK, because the block is the callee's own, while the field - a borrow of the
// caller's string - stays out of the list the caller frees. So the string still leaks len+1 bytes,
// 5.00 B an iteration at BOTH sizes: 2,002 blocks / 13,002 B at n=2000 and 4,002 / 23,002 B at
// n=4000, linear. Measured on that head, not inferred.
//
// THE BLOCK COUNT ALONE DOES NOT SAY WHICH WAY THIS MOVED, and the sentence here used to claim it
// did. The discriminator is the BYTES. 5.00 B an iteration is the kept string leaking with the block
// gone, which is this row's job and is safe. 8.00 B would be the 8-byte struct block surviving while
// the 5-byte string is freed, and THAT is a use after free in the returned struct, not a fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'strparam-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const have = (cmd) => { try { spawnSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { spawnSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function shim() {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `counter build failed: ${r.stderr}`);
  return so;
}

function run(name, n, so, env = {}) {
  const src = readFileSync(join(root, 'tests/leak-param', `${name}.ruu`), 'utf8').replace(/NNNN/g, String(n));
  const d = mkdtempSync(join(dir, `${name}-${n}-`));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: build failed: ${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, ...env } });
  assert.equal(r.status, 0, `${name}: run failed: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = run(name, 2000, so), b = run(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a string a callee only reads is freed by the caller, and one it keeps is not', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard for the parameter rule and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // blocks and bytes per iteration, and the answer at 4,000 iterations computed from the source:
  // the first adds len(to_string(i)) for i < 4000, the second adds the same plus i.
  const rows = [
    ['string_param', 0, 0, '14890'],
    // 3 / 21 until 2da9ba9c: the third block was the caller's clone of the block the callee built.
    // 2 / 13 until 954e57089: the clone went, the block and the kept string both leaked.
    // 1 / 5 from 954e57089: the caller takes the block, the kept string still leaks len+1 bytes, which
    // is this row's job. 2,002 blocks / 13,002 B at n=2000 and 4,002 / 23,002 at n=4000, measured on
    // that head. The bytes are what makes this safe rather than a use after free; see the header.
    ['string_param_kept', 1, 5, '8012890'],
  ];
  for (const [name, blocks, bytes, out] of rows) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${blocks}`);
    assert.equal(got.bytes.toFixed(2), bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${bytes}`);
    assert.equal(got.out, out, `${name}: the loop did not run: printed ${got.out}, want ${out}`);
  }
});
