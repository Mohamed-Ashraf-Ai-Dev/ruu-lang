// A string local declared in a callee's base block whose value the return does not name. The block
// ends in a `ret`, so the scope-end free path never runs for it, and until the FREE_DENY change the
// generic walk refused every local in a block that ended in a return: `let s = to_string(n); return
// (len(s) as int64);` left s allocated and never freed, 32 B a call, on the shape of every helper
// that builds a string and returns a number from it.
//
// The measurement is the live-block counter, not a count of free calls in the IR: the two rows
// below were measured at 31.6 and 95.7 B a call on main before the change (peak RSS, 200k against
// 1M calls, /tmp measurement recorded in the commit that lands this file), and they read 0.00 here.
// tests/base_scope_return_free.test.js pins the other half of the same change from the IR side - the
// free is emitted on the return path, before the ret - so this file checks the heap and that one
// checks the shape.
//
// The control is not decoration. inline_control does the same work with no call in it, so its free
// already came from the block's own scope-end path; it must not move, or the change reached into the
// path that already worked. And retparam.ruu under tests/base-scope-return is the case that must
// stay UNFREED: a local the return names is handed to the caller, and freeing it there is a
// use-after-free. A green here with that one red would mean the change over-reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-return-local');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and the message says what it is for.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only heap-side guard for the base-block return free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only heap-side guard for the base-block return free and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-return-local-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A non-zero exit here is a double free: the block was freed while something else still held it.
  assert.equal(r.status, 0, `${name} exited ${r.status}: the return freed a block something else still owns: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, a: a.out, b: b.out };
}

test('a base-block string the return does not name is freed', { timeout: 900000 }, () => {
  requireToolchain();
  const so = shim();
  const expected = {
    basefresh: { blocks: 0, bytes: 0 },      // one local, the return names its length
    basefresh2: { blocks: 0, bytes: 0 },     // two locals and an intermediate the concat reads
    inline_control: { blocks: 0, bytes: 0 }, // control: no call, the scope-end path already freed it
  };
  // The work guard: the answer must differ between the two sizes, or the loop was folded away and
  // the counter is measuring an empty program.
  const answers = { basefresh: 0, basefresh2: 0, inline_control: 0 };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.notEqual(got.a, got.b, `${name}: the loop printed the same answer at both sizes, so it did not run: ${got.a}`);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
    answers[name] = got.b;
  }
});
