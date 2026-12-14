// The payload an enum clone copies is freed with the value.
//
// Two halves, and neither is observable alone: the clone must COPY the payload (or a drop would
// double-free) and the drop must FREE it (or the copy leaks). The fixture is two-sided on purpose -
// x is cloned into y and never read again, y is read once, and both leave their block - so it is red
// if the copy is shared (one block freed twice under MALLOC_CHECK_=3) and red if the copy is unowned
// (one block leaked per iteration).
//
// WHAT A WRONG ANSWER LOOKS LIKE, so the read-back is worth as much as the slope: if the block were
// shared, the survivor would read a freed block's text; if the drop freed the wrong slot, the
// survivor would read the tag or the neighbouring variant's payload. The assertion is the exact
// number the program prints, not a prefix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enum-payload-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('the payload an enum clone copies is freed with the value', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the enum payload drop');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/enum_clone_payload_drop.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (n) => {
    const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${n}: no counter line: ${r.stderr}`);
    return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = run(2000), z = run(4000);
  assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration: ${(z.blocks - a.blocks) / 2000}`);
  assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration: ${(z.bytes - a.bytes) / 2000}`);
  assert.equal(z.out, 'done enumclone2 4000 34890', `the read-back after both blocks are gone: ${z.out}`);
});
