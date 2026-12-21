// A VALID PROGRAM THAT ABORTS IS THE WORST FAILURE CLASS THERE IS, so it is pinned as a test rather
// than as a note. `add(&mut b, "k")` into a Vec<string> field frees a static literal:
// "munmap_chunk(): invalid pointer", exit 134, at e6477ddf with one iteration as well as with many.
// This test is red on that tree and greens when the free stops reaching a literal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// TWO SHAPES, ONE FREE. The second is the one a reviewer found by reading the veto: a METHOD CALL also
// hands the struct by &mut, and a method's receiver is not a Borrow node in the AST, so a veto written
// against call arguments does not see it. The field is mentioned zero times in main, which the inner
// read rule treats as its best case, and the walk then finds no push and reads the silence as proof.
for (const name of ['p4b_literal_concrete', 'p4c_method_receiver']) {
test(`a literal pushed into a Vec<string> through ${name} does not abort`, { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard against a shipped abort and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const d = mkdtempSync(join(tmpdir(), 'ruu-abort-'));
  try {
    const so = join(d, 'mtrack.so');
    const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
    assert.equal(c.status, 0, c.stdout + c.stderr);
    const out = join(d, 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, `tests/leak-map-values/${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, `the program aborted: ${r.stderr}`);
    assert.match(r.stdout, /n 2/, `unexpected output: ${r.stdout}`);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
}
