// clear(): every element goes, the buffer and the header stay.
//
// The defect was measured, not assumed: on a0cca276 and again on this tree, a program that cleared
// its Vec every round cost EXACTLY what one that never cleared cost - 24,007 blocks / 452,226 B at
// n=1000 and 48,007 / 900,226 at n=2000, 24.00 blocks / 448.0 B per round either way - because
// clear() stored 0 into the length word and returned. 8 elements x 3 blocks x 56 B = 448 B.
//
// The free rests on a rule rather than on a habit: a Vec cannot hold a borrow (a reference reaching
// a container is refused at the hand-off, at any depth - tests/ownership_container_ref_escape.test.js),
// and push moves its argument (asserted below, E0700). So everything a Vec holds is owned by it, and
// clearing cannot release anything the caller still owns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/vec_clear_cases');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vec-clear-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}
function run(name, n, so) {
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]) };
}
const per = (name, so) => {
  const a = run(name, 1000, so), b = run(name, 2000, so);
  return { out: b.out, blocks: (b.blocks - a.blocks) / 1000, bytes: (b.bytes - a.bytes) / 1000 };
};

test('clear() frees the elements it drops, and keeps the buffer', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for clear() and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();

  const files = readdirSync(fixtures).filter((f) => f.endsWith('.ruu'));
  assert.ok(files.length >= 3, `tests/vec_clear_cases holds ${files.length} fixtures: a suite that runs nothing passes for the wrong reason`);

  // MOVED PIN: this was 24.00 blocks / 448.00 B per round on a0cca276 and on this tree before the
  // fix, identical to the no-clear control. It is 0.00 now, and the program's own answer is the
  // assertion beside it, so a free that corrupts the Vec shows up as a wrong number, not just a slope.
  const cleared = per('clear_vec', so);
  assert.equal(cleared.blocks.toFixed(2), '0.00', `clear_vec: ${cleared.blocks} blocks per round, want 0`);
  assert.equal(cleared.bytes.toFixed(2), '0.00', `clear_vec: ${cleared.bytes} B per round, want 0`);
  assert.match(cleared.out, /^done clear 2000 16000$/, `clear_vec output: ${cleared.out}`);

  // THE CONTROL: the same program with clear() removed still pays for every element it drops, which
  // is what says the number above is clear() and not the fixture.
  const kept = per('noclear_vec', so);
  assert.equal(kept.blocks.toFixed(2), '24.00', `noclear_vec: ${kept.blocks} blocks per round`);
  assert.equal(kept.bytes.toFixed(2), '448.00', `noclear_vec: ${kept.bytes} B per round`);

  // A Vec of scalars: the elements live inline, so a walker that read each slot as a pointer would
  // free whatever the number looked like. It must stay flat and keep its answer.
  const scalars = per('clear_scalars', so);
  assert.equal(scalars.blocks.toFixed(2), '0.00', `clear_scalars: ${scalars.blocks} blocks per round`);
  assert.match(scalars.out, /^done scalars 2000 16000$/, `clear_scalars output: ${scalars.out}`);

  // The two refusals the free rests on. push moves its argument, so the caller cannot still own the
  // block the Vec holds; and the container rule refuses a borrow reaching a Vec at all.
  const moved = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'check', join(fixtures, 'clear_kept_binding.ruu')], { encoding: 'utf8' });
  assert.notEqual(moved.status, 0, 'a program that keeps reading a binding it pushed was accepted; clear() would free a live block');
  assert.match(moved.stdout + moved.stderr, /E0700/, `expected E0700, got: ${moved.stdout}${moved.stderr}`);
});
