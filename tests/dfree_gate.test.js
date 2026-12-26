// A field is freed EXACTLY once, not at-least-once, on the fixtures that free struct fields.
//
// The gap this closes, in one sentence: the leak harness counts live blocks, and a DOUBLE FREE
// LOWERS that count, so it reads as a better result right up to the abort. `e3c2cfb6` on the
// string-param stack did exactly that - two ownership records for one binding merged their field
// lists by concatenation, so index 12 and index 13 were each freed twice - and every leak row was
// green while `theme_rtl` aborted with "double free or corruption (out)".
//
// tools/leak/dfree.c is the detector and it already exists: it tracks the live set (so a reused
// address is not a false positive) and prints `DFREE fires=<n>` plus one `DOUBLE FREE <ptr>` line
// per fire. Until this file it was preloaded by 2 of 607 test files and by no CI lane.
//
// WHAT IT CANNOT SEE, and it belongs here rather than in a report: a use-after-free that never
// reaches `free` again. The empty-string half of the same day's failure was that kind - a freed
// block read, not freed twice - and no free detector catches it; MALLOC_PERTURB_ and MALLOC_CHECK_
// do, and tools/leak/str_dup_probe.c documents both.
//
// A FIRE ON A STATIC OR STACK BUFFER IS A REAL FINDING, not a false positive: freeing non-heap
// memory is undefined behaviour. The genuine false-positive surface is a free of a block this shim
// never saw allocated (mmap, another allocator), which is rare and is worth investigating as a
// program bug when it happens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ROOT = new URL('..', import.meta.url).pathname;
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-dfree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function shim() {
  const so = join(dir, 'dfree.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(ROOT, 'tools/leak/dfree.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `building dfree.so: ${r.stdout}${r.stderr}`);
  return so;
}

// The control, so a green below means the shim was running: a program that frees one block twice
// must fire. Without this, a shim that failed to preload would make every fixture look clean.
test('the detector fires on a deliberate double free', () => {
  const so = shim();
  const c = join(dir, 'twice.c');
  spawnSync('sh', ['-c', `cat > ${c} <<'C'
#include <stdlib.h>
int main(void) { void *p = malloc(16); free(p); free(p); return 0; }
C`], { encoding: 'utf8' });
  const exe = join(dir, 'twice');
  assert.equal(spawnSync('cc', ['-O0', '-o', exe, c], { encoding: 'utf8' }).status, 0);
  const r = spawnSync(exe, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // glibc's own detector usually aborts before the shim's atexit summary can print, so the control
  // accepts either witness: the shim's count, or the libc abort that a correct program cannot reach.
  // What it must never accept is silence, because silence is a shim that did not preload.
  const m = /DFREE fires=(\d+)/.exec(r.stderr);
  const libc = /double free|invalid pointer|corruption/i.test(r.stderr);
  assert.ok(m || libc, `a program that frees twice produced neither a DFREE line nor a libc abort, so the shim did not preload: ${r.stderr}`);
  if (m) assert.ok(Number(m[1]) >= 1, `a program that frees twice reported fires=${m[1]}`);
});

// The fixtures that free struct fields. Each one is built for llvm and run under the shim; a fire
// is a failure with the pointer printed, because that pointer is the evidence.
const FIXTURES = [
  'tests/kit/theme_rtl.ruu',
  'tests/leak-field-store/mut_param.ruu',
  'tests/leak-field-store/same_block.ruu',
  'tests/leak-elemcopy/elem_field_assign.ruu',
];

for (const fixture of FIXTURES) {
  test(`${fixture}: every field is freed exactly once`, { skip: !ZIG && 'RUU_ZIG is not set' }, () => {
    assert.ok(existsSync(join(ROOT, fixture)), `${fixture} is gone; this list is the gate's subject and must not silently shrink`);
    const so = shim();
    const out = join(dir, fixture.replace(/[^a-z0-9]+/gi, '_'));
    const b = spawnSync(process.execPath, [join(ROOT, 'bin/ruu.js'), 'build', join(ROOT, fixture), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `build: ${b.stdout}${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    const m = /DFREE fires=(\d+)/.exec(r.stderr);
    assert.ok(m, `no DFREE line, so the shim did not preload and this row proves nothing: ${r.stderr}`);
    assert.equal(m[1], '0', `${fixture}: ${m[1]} double free(s)\n${r.stderr}`);
  });
}
