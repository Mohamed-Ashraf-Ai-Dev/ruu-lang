// A local whose only reader is a string native that keeps nothing must be freed at scope end, and the
// fact that decides "keeps nothing" now lives in the native table rather than in a hand-written list.
//
// THE SHAPE: `let s = to_string(i); if string::contains(s, "1") { acc += 1; }` in a loop read 1.00 block /
// 5.00 B per iteration - the local's own characters - because `string::contains` was not one of the four
// hand-written names in STRING_VALUE_READS and, even had it been, the gate only accepted a SINGLE-argument
// read. Both are fixed: the set is derived from STD_NATIVES, and a mention counts when the string is at
// any argument position of a native that keeps nothing.
//
// THE GUARD THAT MATTERS: the fact is now hand-maintained in the other direction - `retains: true` - so
// this file counts the annotations. Adding a native with a ptr argument and no annotation silently
// widens the free rule, and widening it wrongly frees a live pointer; the count makes that a deliberate
// edit with a number to update rather than an inheritance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/leak-modes/string_read_native.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-str-read-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a local read only through a non-retaining native is freed, and the retainer count is deliberate', { timeout: 600000 }, () => {
  // THE COUNT GUARD. `retains: true` marks a native that keeps a pointer past the call. Marking a
  // non-retainer leaks; un-marking a retainer frees a live pointer. This number is the record of how
  // many natives the tree has decided keep, so a new native with a ptr argument cannot inherit the
  // default silently.
  const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
  const annotated = (src.match(/, retains: true \s*\}/g) ?? []).length;
  assert.equal(annotated, 7, `the number of natives marked retains: true changed to ${annotated}. If you added a native that keeps a pointer argument, raise this number and say why in the commit; if you removed one, prove it keeps nothing first.`);
  // ONE COUNT, ON A PATTERN ONLY AN ENTRY CAN MATCH. There was a second assertion here that counted
  // every `retains: true` in the file and subtracted the two mentions in the comment above the set, so
  // its pass depended on how many times PROSE said the phrase - the first person to document the
  // asymmetry better would have seen it go red and "fixed" it by bumping the 2. A guard whose number
  // is adjusted to keep it green is a number nobody trusts. The count above is the whole check: adding
  // an eighth retainer changes it, and no comment can.

  assert.ok(zigOk, 'zig is missing: this test is the guard for the derived native table and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (k) => {
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `n=${k} exited ${r.status} - a free of a block a native kept shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  const a = run(2000), z = run(4000);
  // 1271 counts the i in 0..1999 whose decimal text contains a '1'; 1813 the same for 0..3999.
  assert.equal(a.out, 'acc 1271', `the program's answer at n=2000: ${a.out}`);
  assert.equal(z.out, 'acc 1813', `the program's answer at n=4000: ${z.out}`);
  assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration ${((z.blocks - a.blocks) / 2000)} - the local read through string::contains is leaking again`);
  assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration ${((z.bytes - a.bytes) / 2000)} - the local read through string::contains is leaking again`);
});
