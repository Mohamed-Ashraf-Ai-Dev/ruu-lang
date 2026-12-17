// Three shapes that a local DECLARED INSIDE A BLOCK or a struct local at an iteration's end never drops.
// They are not the return-path family's cases: docs/OWNERSHIP-RETURN-PATH.md says a tail is "a return
// written without the keyword" and the family's case list is three EDGES - return, block tail, the Err
// arm of `?` - which decides ownership of a value LEAVING the function. These are scope exit, and the
// document is right that it does not claim them.
//
// THE ROWS, measured on de424013, host x86_64, llvm, release, --cap=args, exact counter
// tools/leak/mtrack_live.c, every run printing its own answer:
//   struct_tail      3.00 blocks / 544.00 B per iteration at n=2000 against 4000
//                    (24 B Vec header + 512 B buffer for 64 uint32 + the 8 B struct literal's own block)
//   string_tail      2.00 blocks / 536.00 B per iteration at n=2000 against 4000
//                    (24 B header + 512 B buffer; the tail's own string block is freed by the caller)
//   two_vecs_string  404.00 blocks / 5,524.00 B per iteration at n=500 against 1000
//                    (two Vec<string> fields holding 200 strings each, a local in a loop)
//
// THE THIRD SHAPE CANNOT BE MEASURED AT THE STANDARD SIZES, and that is a property of the fixture rather
// than a workaround: at n=2000 against 4000 its live set is about 1.6 million blocks, the counter
// saturates, and it reported 1,609,426 where the slope implies 1,616,007 - a wrong number rather than an
// error, which is worse than a red. It is measured at 500 and 1000, where the counter is under capacity,
// and the numbers above are that pair.
//
// These rows are pinned at what the compiler does TODAY. They move in the commit that drops these locals,
// and that commit says which row moved, from what to what, and on which fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/scope-exit');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-scope-exit-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const ROWS = {
  struct_tail:     { n: 2000, blocks: 3,   bytes: 544,   answer: (k) => `acc ${64 * k}`, note: 'a block-expression tail that is a struct: the block\'s Vec local is not dropped' },
  string_tail:     { n: 2000, blocks: 2,   bytes: 536,   answer: (k) => `acc ${2 * k}`,  note: 'the same tail as a string' },
  two_vecs_string: { n: 500,  blocks: 404, bytes: 5524,  answer: (k) => `acc ${400 * k}`, note: 'two Vec<string> fields, 200 strings each, a struct local in a loop' },
};

test('scope-exit shapes: what each costs per iteration, at a size the counter can hold', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the scope-exit shapes and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const run = (name, k) => {
    const out = join(tempDir(), 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `${name} at n=${k} exited ${r.status} - a free of a block the tail points into shows up here: ${r.stdout}${r.stderr}`);
    assert.ok(!/LIVE SATURATED/.test(r.stderr), `${name} at n=${k}: the counter saturated, so this row is void: ${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `${name} at n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  for (const [name, want] of Object.entries(ROWS)) {
    const a = run(name, want.n), z = run(name, want.n * 2);
    assert.equal(a.out, want.answer(want.n), `${name}: the program's own answer at n=${want.n}: ${a.out}`);
    assert.equal(z.out, want.answer(want.n * 2), `${name}: the program's own answer at n=${want.n * 2}: ${z.out}`);
    assert.equal(((z.blocks - a.blocks) / want.n).toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${((z.blocks - a.blocks) / want.n)} want ${want.blocks} (${want.note})`);
    assert.equal(((z.bytes - a.bytes) / want.n).toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${((z.bytes - a.bytes) / want.n)} want ${want.bytes} (${want.note})`);
  }
});
