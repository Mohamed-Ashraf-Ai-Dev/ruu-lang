// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE FREED-PAGE SHIM'S LOADER, and the two-sided proof that it bites.
//
// tools/leak/mprotect_uaf.c is the only instrument in this tree that can see a WRONG FREE. The leak gate
// counts blocks that were never freed, so a block that WAS freed and then read is invisible to it by
// construction, and tests/run-tests.mjs rules out ASAN and UBSan for a use-after-free here. A shim nobody
// preloads is a tool on a shelf, which is why this test exists: it BUILDS the shim from source and then
// proves both directions in the same run.
//
// THE PROBES ARE BUILT -O0 AND THAT IS LOAD-BEARING. At -O1 the compiler elides the malloc/free pair
// entirely, so both probes read fires=0 and the shim is never the thing under test - the trap that made an
// earlier version of this check pass while testing nothing.
//
// THE CONTROL IS THE HALF THAT KEEPS THE DETECTOR HONEST. Moving the blocks into an arena was a change to
// the allocator, and a change to the allocator can make a detector quieter rather than more correct: every
// block could have stopped being protected and a clean run would look exactly like a clean program. So the
// over-read probe must fire class B and the SAME program reading the last legal byte must be silent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE PROBES INCLUDE <stdlib.h> AND THAT IS LOAD-BEARING TOO. They are compiled by whatever `cc` the
// runner provides, and gcc 14 and later default to C23, where an implicit function declaration is an
// ERROR rather than a warning: without the include the probe never links, and the test fails on the
// compiler's own output instead of on the shim. gcc 11 accepts the same source silently, so a local run
// is not evidence about the runner - the include is what makes the two agree.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cc = process.env.CC || 'cc';

const UAF = '#include <stdlib.h>\nint main(void){ char *p = malloc(16); p[0] = 1; free(p); volatile char c = p[0]; return c == 0; }\n';
const OVER = '#include <stdlib.h>\nint main(void){ char *p = malloc(16); p[0] = 1; p[15] = 2; volatile char c = p[16]; return c == 0; }\n';
const LEGAL = '#include <stdlib.h>\nint main(void){ char *p = malloc(16); p[0] = 1; p[15] = 2; volatile char c = p[15]; free(p); return c == 2 ? 0 : 1; }\n';

function build(work, src, name) {
  const c = join(work, `${name}.c`);
  writeFileSync(c, src);
  const bin = join(work, name);
  // -O0, deliberately: at -O1 the compiler elides the malloc/free pair and the probe tests nothing.
  const r = spawnSync(cc, ['-O0', '-o', bin, c], { encoding: 'utf8' });
  return { bin, err: r.status === 0 ? null : (r.stderr || r.stdout || 'cc failed') };
}

function run(bin, so) {
  const env = so ? { ...process.env, LD_PRELOAD: so } : { ...process.env };
  return spawnSync(bin, [], { encoding: 'utf8', env });
}

test('the shim fires on a read after free and stays silent on a legal read', () => {
  const work = mkdtempSync(join(tmpdir(), 'ruu-shim-'));
  try {
    const so = join(work, 'mprotect_uaf.so');
    const b = spawnSync(cc, ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mprotect_uaf.c')], { encoding: 'utf8' });
    assert.equal(b.status, 0, `the shim did not build: ${b.stderr || b.stdout}`);

    const uaf = build(work, UAF, 'uaf');
    const over = build(work, OVER, 'over');
    const legal = build(work, LEGAL, 'legal');
    for (const p of [uaf, over, legal]) assert.equal(p.err, null, p.err);

    // 1. WITHOUT the preload nothing fires: the shim is the thing under test, not the program.
    const plain = run(uaf.bin, null);
    assert.equal(plain.status, 0, 'the read-after-free probe must exit 0 with no shim loaded');
    assert.doesNotMatch(plain.stderr, /MPROTECT_UAF/);

    // 2. A READ AFTER FREE: class A, exit 4.
    const a = run(uaf.bin, so);
    assert.equal(a.status, 4, `a read after free must exit 4, got ${a.status}: ${a.stderr}`);
    assert.match(a.stderr, /MPROTECT_UAF access-after-free/);
    assert.match(a.stderr, /class=A/);

    // 3. A ONE-BYTE OVER-READ: class B, exit 4. The guard page is what makes this the same instrument.
    const o = run(over.bin, so);
    assert.equal(o.status, 4, `a one-byte over-read must exit 4, got ${o.status}: ${o.stderr}`);
    assert.match(o.stderr, /class=B/);

    // 4. THE CONTROL: the last legal byte of the same block is silent and the program still runs. The
    // shim always prints its own summary line - `MPROTECT_UAF fires=0` - so silence here means NO FAULT
    // was reported, not that nothing was printed: the assertion is on the fault words, not on the prefix.
    const l = run(legal.bin, so);
    assert.equal(l.status, 0, `reading the last legal byte must be silent, got ${l.status}: ${l.stderr}`);
    assert.match(l.stderr, /MPROTECT_UAF fires=0/, 'the shim must report that it ran and found nothing');
    assert.doesNotMatch(l.stderr, /access-after-free|over-read/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
