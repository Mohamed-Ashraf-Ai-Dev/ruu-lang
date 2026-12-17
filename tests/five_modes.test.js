// The five-mode fixture, measured on one binary with one counter. The mode names say what they differ
// in: `vec_from_call` binds a local to a call that returns a Vec, `vec_inline` builds the Vec in the
// same block. The fixture was first written with `vec` and `veclocal`, which do not say that, and two
// readings were spent on the ambiguity.
//
// THE ROWS, measured on de424013, host x86_64, llvm, exact counter, n=2000 against n=4000:
//   plain, vec_inline, vec_from_call   flat at both sizes (the runtime floor is 8 blocks / 4,232 B)
//   struct_inline                      2.00 blocks / 48.00 B per iteration
//   struct_from_call                   4.00 blocks / 80.00 B per iteration
// `vec_from_call` read 2.00 / 48.00 on 11 Dec and reads zero here; bisected to ab09f233.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-modes/five_modes.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-five-modes-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const ROWS = {
  plain:            { blocks: 0, bytes: 0,  note: 'the runtime floor: a struct with no owned field' },
  vec_inline:       { blocks: 0, bytes: 0,  note: 'a Vec built and dropped in this block' },
  vec_from_call:    { blocks: 0, bytes: 0,  note: 'a local bound to a call returning a Vec - CLOSED by ab09f233' },
  struct_inline:    { blocks: 2, bytes: 48, note: 'a struct literal holding a Vec (todo-01M96JYQFA97BAPF52DBDJRZB4)' },
  struct_from_call: { blocks: 4, bytes: 80, note: 'a local bound to a call returning a struct with an owned field' },
};

test('five modes, one binary, two sizes: each shape reports its own slope', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the five-mode fixture and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (mode, k) => {
    const r = spawnSync(join(out, 'program'), [mode, String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `${mode} at n=${k} exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `${mode} at n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  for (const [mode, want] of Object.entries(ROWS)) {
    const a = run(mode, 2000), z = run(mode, 4000);
    assert.equal(a.out, '2000', `${mode}: the program's own answer at n=2000: ${a.out}`);
    assert.equal(z.out, '4000', `${mode}: the program's own answer at n=4000: ${z.out}`);
    assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), want.blocks.toFixed(2), `${mode}: blocks per iteration ${((z.blocks - a.blocks) / 2000)} want ${want.blocks} (${want.note})`);
    assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), want.bytes.toFixed(2), `${mode}: bytes per iteration ${((z.bytes - a.bytes) / 2000)} want ${want.bytes} (${want.note})`);
  }
});
