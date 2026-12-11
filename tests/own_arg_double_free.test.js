// A binding whose last use is handed to a callee that owns its parameters: the call site passes the
// binding's own block, the callee frees it, and the binding frees it again at the end of the same
// block. `free(): double free detected in tcache 2`, and the program dies before it prints. Fixtures
// live in tests/own-arg-free/.
//
// The rule these rows pin. A by-value aggregate argument is a copy: the callee frees what it was
// handed (dropStructParams), so the caller may only hand over a block nobody else frees. The
// ownership pass marks the last read of a local `$owned` and the emitter takes that as permission to
// hand the block over, which is right for a value built in the expression and wrong for a binding
// that carries its own free at scope end. Suppressing the end free instead is not a fix: when the
// call sits on one branch of an if, the other branch leaks. So the argument is copied, deeply,
// because the callee frees the fields too.
//
// Both controls are load-bearing. field_read_control is the same binding read by its fields and
// never handed over: it was clean before and must stay at zero. fresh_arg_control passes literals,
// which this statement builds and nobody else holds, so the callee may keep taking them - if that
// row grows, the fix copies everything and costs a block per call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/own-arg-free');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and the message says what it is for.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the double free on a by-value argument and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the double free on a by-value argument and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-own-arg-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A non-zero exit here is the double free, not a slow program.
  assert.equal(r.status, 0, `${name} exited ${r.status}: a block was freed twice: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]) };
}

// The printed answer is computed from the fixture's own source, not copied from a run: `acc + 2`
// for a false comparison, `acc + 1` for a true one, `acc + pa.id` for the field control.
const shapes = {
  bound_twice: (n) => 2 * n,
  field_read_control: (n) => 3 * n,
  fresh_arg_control: (n) => 1 * n,
};

test('a binding handed to a callee that frees it is copied, not shared', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  for (const [name, expected] of Object.entries(shapes)) {
    const a = run(name, 2000, so), b = run(name, 4000, so);
    assert.equal(a.out, String(expected(2000)), `${name}: printed ${a.out} at 2000 iterations, want ${expected(2000)}`);
    assert.equal(b.out, String(expected(4000)), `${name}: printed ${b.out} at 4000 iterations, want ${expected(4000)}`);
    const blocks = (b.blocks - a.blocks) / 2000, bytes = (b.bytes - a.bytes) / 2000;
    assert.equal(blocks.toFixed(2), '0.00', `${name}: blocks per iteration ${blocks} want 0`);
    assert.equal(bytes.toFixed(2), '0.00', `${name}: bytes per iteration ${bytes} want 0`);
  }
});
