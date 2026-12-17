// A variant whose payload is a block OWNS that block, so dropping the value frees the payload and then
// the box. The box free alone leaves the payload behind: `let e: E = E::A(to_string(i))` in a loop read
// 1.00 block / 5.00 B per iteration with the box already freed, and the 5 bytes are the string's
// characters, which is how you can tell it is the payload and not the box.
//
// THE TABLE IS (tag, byte offset) PAIRS for exactly the variants whose payload is a pointer, and a tag
// with no entry is left alone - so a missing entry is a leak and never a wrong free. That asymmetry is
// the reason this is safe to emit without a type check at run time.
//
// THE VALUE HAS TO SURVIVE, not only the block count: the row asserts the program's own answer, because
// a free that reads best can be the one that corrupts. `acc` sums the length of the string read back out
// of the variant, so a freed-and-reused buffer shows up as a wrong answer here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/enum-box/payload_string.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enum-payload-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('an enum box free frees the payload the variant owns, and the value survives', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the enum payload drop and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (k) => {
    // MALLOC_CHECK_=3 turns the double free this rule could produce into an abort here rather than into
    // a wrong number later.
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `n=${k} exited ${r.status} - a double free or a free of static memory shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  const a = run(2000), z = run(4000);
  // The answers: 6890 sums the lengths of "0".."1999" (1..4 digits) and 14890 the same for "0".."3999".
  assert.equal(a.out, 'acc 6890', `the value read back out of the variant at n=2000: ${a.out}`);
  assert.equal(z.out, 'acc 14890', `the value read back out of the variant at n=4000: ${z.out}`);
  assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per iteration ${((z.blocks - a.blocks) / 2000)} - the payload is still leaking`);
  assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per iteration ${((z.bytes - a.bytes) / 2000)} - the payload's characters are still leaking`);
});
