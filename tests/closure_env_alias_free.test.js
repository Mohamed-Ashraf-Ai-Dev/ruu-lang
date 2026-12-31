// A closure value stored into a local is an ALIAS of the environment, not a second owner.
//
// `let f = |x| ...; let g = f;` allocates f's environment once (llvm.js:14710, (3 + caps) * 8 = 24
// bytes when it captures nothing). The block-end free of that environment is recorded only under
// `onlyCalled` (llvm.js:10023), whose allowance was a direct Call and nothing else - so the bare Path
// mention in `let g = f` failed it, the escaping branch did not fire either (f is not returned, not
// the tail, not stored into a struct), and the environment was orphaned: 1.00 block / 24.00 B an
// iteration, measured. The rule now treats a copy as transparent: the alias set is collected first,
// every mention of any alias must be a call, and the environment is still freed ONCE, by the binding
// that created it.
//
// THE WRONG ANSWER HERE IS A DOUBLE FREE, NOT A LEAK, which is why each mode is run under glibc's
// MALLOC_CHECK_=3 and at two sizes: a second free aborts the program, and the rate assertion alone
// would not see it. The answer is computed here in JS, which the compiler cannot mutate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-closure-env-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const b = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(`could not build the counter: ${b.stderr}`);

const MODES = ['copy_only_g', 'copy_then_f', 'both_called', 'nocopy'];
// f(3) = 3 * 2 + 1 = 7 a pass in every mode, and both_called subtracts the 7 g adds back out.
const expected = (n) => 7 * n;

test('a copied closure value does not orphan its environment', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const mode of MODES) {
    const out = join(dir, mode);
    const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build',
      join(root, `tests/fixtures/closure_env/${mode}.ruu`), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(build.status, 0, `${mode}: the fixture did not build: ${(build.stdout + build.stderr).trim().split('\n').slice(-2).join(' | ')}`);
    const bin = join(out, 'program');
    const at = (n) => {
      const r = spawnSync(bin, [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
      assert.equal(r.status, 0, `${mode} at n=${n}: the program failed (exit ${r.status}): ${(r.stderr || '').trim().split('\n').slice(-2).join(' | ')}`);
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
      assert.ok(m, `${mode} at n=${n}: no total`);
      assert.equal(r.stdout.trim(), String(expected(n)), `${mode} at n=${n}: the program printed ${r.stdout.trim()}, expected ${expected(n)}`);
      return Number(m[1]);
    };
    const a200 = at(200), a400 = at(400);
    const perCall = (a400 - a200) / 200;
    assert.equal(perCall, 0, `${mode}: the environment must be FREED once at the block's end; ${perCall} block(s) a call stayed live`);
  }
});
