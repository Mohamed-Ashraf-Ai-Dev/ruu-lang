// A VEC RETURNED FROM A FUNCTION: who frees it, and for which caller shape.
//
// The item said this was a by-value PARAMETER defect (1 block / 24 B, "the two free rules disagree").
// Re-measured on main a0cca276 it was neither: every caller shape read 2.00 blocks / 48.0 B, the
// parameter shapes included, and the shape that mattered was one step earlier - the RETURN. The
// return-path proof knew a local built by Vec::new() and a call to another proven function, so a
// helper returning `Vec::from([...])` had no proof at all and the caller never freed the header or the
// buffer.
//
// The bound shape is fixed here. The other two are pinned at what they still measure, with the reason,
// so the day they are fixed this test goes red and someone moves them with the reason rather than
// re-declaring them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/vec-return-ownership');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the returned-Vec free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the returned-Vec free and must not be skipped silently');
}
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vec-return-')); dirs.push(d); return d; };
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

test('a Vec returned from a callee is freed by the caller that binds it', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();

  // FIXED: the binding of a call-result Vec. The proof now knows a return that BUILDS the Vec
  // (`Vec::from([...])`, `Vec::new()`), so the caller owns the header and the buffer and frees both.
  const bound = per('bound', so);
  assert.equal(bound.blocks.toFixed(2), '0.00', `bound: ${bound.blocks} blocks per iteration, want 0`);
  assert.equal(bound.bytes.toFixed(2), '0.00', `bound: ${bound.bytes} B per iteration, want 0`);
  assert.match(bound.out, /^done bound 4000 12000$/);

  // THE CONTROL: the same Vec built in the loop with no call at all. It must stay flat, so the number
  // above is the call and not the Vec.
  const control = per('control', so);
  assert.equal(control.blocks.toFixed(2), '0.00', `control: ${control.blocks} blocks per iteration, want 0`);
  assert.equal(control.bytes.toFixed(2), '0.00', `control: ${control.bytes} B per iteration, want 0`);

  // MOVED: the returned Vec passed straight on to a callee, and the one read for its header in the
  // same expression. Both were pinned at 2.00 blocks / 48.00 B per iteration on a0cca276; each is now
  // 0.00, and each moved for its own reason and only its own reason - reverting the argument guard
  // puts `inline` back at 2.00 and leaves `unbound` at 0.00, reverting the receiver guard does the
  // reverse. Both fixtures are named here because the pin moved on both.
  for (const name of ['inline', 'unbound']) {
    const r = per(name, so);
    assert.equal(r.blocks.toFixed(2), '0.00', `${name}: ${r.blocks} blocks per iteration, want 0`);
    assert.equal(r.bytes.toFixed(2), '0.00', `${name}: ${r.bytes} B per iteration, want 0`);
    assert.match(r.out, new RegExp(`^done ${name} 4000 `), `${name} output: ${r.out}`);
  }

  // THE LEGAL SHAPES. A widening that frees every returned Vec would free one somebody else still
  // holds; these are the shapes that say it does not. The directory must never be empty: a legal-shape
  // suite that passes because it found nothing to run is the failure mode this guard exists for.
  const legal = readdirSync(fixtures).filter((f) => f.endsWith('.ruu'));
  assert.ok(legal.length >= 6, `tests/vec-return-ownership holds ${legal.length} fixtures: a legal-shape suite that runs nothing passes for the wrong reason`);

  // The caller that reads the same returned Vec twice. Freeing after the FIRST read turns the leak
  // into a use-after-free, so the answer itself is the assertion: 4000 iterations of three reads.
  const twice = per('caller_reads_twice', so);
  assert.equal(twice.blocks.toFixed(2), '0.00', `caller_reads_twice: ${twice.blocks} blocks per iteration, want 0`);
  assert.match(twice.out, /^done twice 4000 8026000$/, `caller_reads_twice output: ${twice.out}`);

  // A callee that KEEPS the Vec it returns cannot be written in Ruu: storing and returning the same
  // value is a double move and the ownership pass refuses it. That refusal is the guarantee that the
  // argument guard cannot free a block somebody else still holds - so it is asserted, not assumed.
  const kept = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'check', join(fixtures, 'callee_keeps_and_returns.ruu')], { encoding: 'utf8' });
  assert.notEqual(kept.status, 0, 'a callee that keeps and returns the same Vec was accepted; the argument guard would free a live block');
  assert.match(kept.stdout + kept.stderr, /E0701/, `expected E0701, got: ${kept.stdout}${kept.stderr}`);
});
