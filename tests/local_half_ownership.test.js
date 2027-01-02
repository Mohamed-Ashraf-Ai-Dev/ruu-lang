// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE LOCAL HALF OF 86be7e27, IN TWO DIRECTIONS. `var kept: string = ""; ...; kept = xs[0]; xs.clear();`
// stores an element's pointer into a local and then frees the element, and the print reads a freed
// block: llvm prints garbage at rc=0 with 0 ruu_rt_str_dup in the IR where the interpreter prints
// kept=[v=9], and the live counter reads FLAT because the block really was freed, so no count can see
// it. The store now copies when the destination is a string slot this block owns.
//
// The two fixtures are the two ways that fix can go wrong, and each fails loudly on its own:
//   caller_side  a callee returns a string it built and the caller uses it after the frame is gone.
//                If the escape is read as a plain read the callee frees what it hands out: llvm exits
//                134 (double free in tcache) and wasm loses the value.
//   stored_only  a name only stored and interpolated, never returned. If the widening that admits a
//                single-part interpolation stops granting ownership, the replaced value leaks.
// The flatness of both is measured by the leak gate and by the interposer (7 blocks / 4,230 B at
// n=100,000 and n=200,000); what is asserted here is the answer, on both backends, against the
// interpreter and against a literal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = (n) => join(root, 'tests/fixtures/local_half', n);
const CASES = [
  // Neither fixture needs a copy: caller_side's `s = "v=" + to_string(i)` is a fresh store and its
  // caller stores a fresh CALL value, and stored_only only stores fresh values. The copy this change
  // adds is exercised by examples/leak/local_store_after_clear.ruu, whose store IS a place
  // (`kept = xs[0]`) and which emits exactly one str_dup - the leak gate's own row measures it.
  { file: 'caller_side.ruu', out: 'last=[v=9] all=30\ndone caller-side 10\n', n: '10', dups: 0 },
  { file: 'stored_only.ruu', out: 'line=[v=9] total=30\ndone stored-only 10\n', n: '10', dups: 0 },
];
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

for (const c of CASES) {
  for (const backend of ['llvm', 'wasm']) {
    test(`${c.file}: the answer survives the frame that built it, on ${backend}`, { skip: !zigOk && 'no zig' }, () => {
      const d = mkdtempSync(join(tmpdir(), 'ruu-localhalf-'));
      dirs.push(d);
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fx(c.file), '--backend=' + backend, '--cap=args', '--out=' + join(d, 'out')], { encoding: 'utf8' });
      assert.equal(b.status, 0, `the fixture must build: ${b.stdout}${b.stderr}`);
      const run = backend === 'llvm' ? [join(d, 'out/program'), c.n] : [process.execPath, join(d, 'out/program.mjs'), c.n];
      const r = spawnSync(run[0], run.slice(1), { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
      assert.equal(r.status, 0, `the program must exit 0, not read a block it freed: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, c.out, 'the program prints its own two lines');
      const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', fx(c.file), '--cap=args', '--', c.n], { encoding: 'utf8' });
      assert.equal(r.stdout, interp.stdout, 'and they are the interpreter\'s own bytes');
      if (backend === 'llvm') {
        const ll = readFileSync(join(d, 'out/program.ll'), 'utf8');
        const dups = (ll.match(/call ptr @ruu_rt_str_dup/g) ?? []).length;
        assert.equal(dups, c.dups, 'no copy is made where none is needed: every store here is of a fresh value');
      }
    });
  }
}
