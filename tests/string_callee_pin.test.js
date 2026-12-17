// A string local in a callee that returns anything is not freed: `let t = to_string(n); let u = t + ":";`
// `return u;` cost 1 block a call on 9 Dec - 11 B at 6 characters and 35 B at 31 - because FREE_DENY
// carried 'Return' and markFreeLets was called vecOnly, so the block's own free was never computed.
//
// THIS SHAPE WAS ALREADY CLOSED ON MAIN AS OF 17 DEC. This file pins it; it is not a fix. On de424013 it
// reads 7 blocks / 4,226 B flat at both sizes, which is 0.00 / 0.00, and the program's own answer grows
// with n. A row that reached zero by somebody else's work is exactly the row that comes back silently,
// so it comes back as a red here instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-modes/string_callee.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-string-callee-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a string local in a callee that returns a string costs nothing per call', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this pin is the only guard for the returned-string callee and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this pin must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (k) => {
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `n=${k} exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  const a = run(2000), z = run(4000);
  // 8890 sums the lengths of "0:".."1999:" and 18890 the same for "0:".."3999:".
  assert.equal(a.out, 'acc 8890', `the caller's answer at n=2000: ${a.out}`);
  assert.equal(z.out, 'acc 18890', `the caller's answer at n=4000: ${z.out}`);
  assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration ${((z.blocks - a.blocks) / 2000)} - the callee's local is leaking again`);
  assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration ${((z.bytes - a.bytes) / 2000)} - the callee's local is leaking again`);
});
