// A FIELD READ TAKEN STRAIGHT OFF A CALL RESULT, which is D4 of the four the physics lane separated:
// `mkh().a` where mkh returns a plain struct, no optional anywhere in the program.
//
// Measured on main a0cca276 before the fix: 1.00 block / 24.0 B per iteration, and both controls flat -
// `let h = mkh(); h.a` and a struct literal in the loop. So the block was the call's, and the read was
// its only use, and nobody freed it. The item carried 48 B; 24 B is what this shape actually costs, and
// the 48 B in that item belongs to the optional rows it was separated from.
//
// The fix frees the returned block after the read, restricted to a scalar field: for an aggregate or a
// string field the loaded value is a pointer whose ownership the field-read rule has yet to decide, and
// freeing the block underneath it would trade a leak for a stale read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/field-read-on-call-result');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the call-result field read and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the call-result field read and must not be skipped silently');
}
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-field-read-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}
function run(name, n, so) {
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]) };
}
const per = (name, so) => {
  const a = run(name, 2000, so), b = run(name, 4000, so);
  return { out: b.out, blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
};

test('a field read on a call result frees the returned block, and the two controls stay flat', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  const field = per('field', so);
  assert.equal(field.blocks.toFixed(2), '0.00', `field read on a call result: ${field.blocks} blocks per iteration, want 0`);
  assert.equal(field.bytes.toFixed(2), '0.00', `field read on a call result: ${field.bytes} B per iteration, want 0`);
  // The value has to survive the free: the sum of mkh(i).a over n iterations is n(n-1)/2.
  assert.match(field.out, /^done field 4000 7998000$/);
  for (const name of ['bound', 'literal']) {
    const r = per(name, so);
    assert.equal(r.blocks.toFixed(2), '0.00', `${name}: ${r.blocks} blocks per iteration, want 0`);
    assert.equal(r.bytes.toFixed(2), '0.00', `${name}: ${r.bytes} B per iteration, want 0`);
  }
});
