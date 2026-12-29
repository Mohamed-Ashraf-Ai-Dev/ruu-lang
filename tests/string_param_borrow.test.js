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
// ITS NUMBER MOVED FROM 3.00 / 21.00 TO 2.00 / 13.00 ON 25 DEC, at 2da9ba9c, and the intent did not:
// the string the callee keeps still leaks, 13.00 B an iteration at BOTH sizes - 4,002 blocks /
// 29,002 B at n=2000 and 8,002 / 55,002 at n=4000, linear, which is the leak this row exists for.
// What went is the third block: the caller used to CLONE the struct block its callee had already
// built, and 2da9ba9c takes that block instead. A shallow clone never protected the string - it
// pointed at the same buffer - so the clone was a second block with no owner. If this row ever reads
// 1.00 or 0.00 the caller IS freeing the string the callee kept, and that is a use after free in the
// returned struct, not a fix.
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
    // 2 / 13 now, and the 13 is the kept string still leaking, which is this row's job. Measured at
    // n=2000 and n=4000 on that head, not inferred.
    ['string_param_kept', 2, 13, '8012890'],
  ];
  for (const [name, blocks, bytes, out] of rows) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${blocks}`);
    assert.equal(got.bytes.toFixed(2), bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${bytes}`);
    assert.equal(got.out, out, `${name}: the loop did not run: printed ${got.out}, want ${out}`);
  }
});
