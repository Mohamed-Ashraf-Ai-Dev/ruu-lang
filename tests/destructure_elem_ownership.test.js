// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE DESTRUCTURING ELEMENT FREE MUST ASK WHO BUILT THE ELEMENT. `let (n, s) = pair();` copies each
// element out of the tuple block and frees it, which is right when the callee built the element and
// an invalid free when the callee put a STATIC literal's bytes there: at 5a99381e this shape exits
// 134 on llvm (`free(): invalid pointer`) and 70 on wasm, and it is the shape that made shard 7 of
// the conformance sweep red on conformance/programs/36_tuples_patterns.ruu.
//
// Four shapes, because the two directions are different mistakes. literal and param are the tuple
// literal's own elements (static bytes, and the caller's buffers), call_static is the callee's
// static element, and call_fresh is an element the callee built - the one shape that must STILL be
// freed, which is why its free count is asserted: a refusal everywhere would pass every output
// assertion here and quietly give back the 2.00 blocks / 14.00 B a call this free closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = (n) => join(root, 'tests/fixtures/destructure_elem', n);
// The expected text is written here, not read from the compiler: the interpreter is the source of
// truth the compiler cannot mutate, and these literals are so a wrong interpreter cannot make both
// sides agree.
const CASES = [
  { file: 'literal.ruu', out: 'xy\n', frees: 2 },
  { file: 'param.ruu', out: 'pq\n', frees: 2 },
  { file: 'call_static.ruu', out: '4four\n', frees: 3 },
  { file: 'call_fresh.ruu', out: '77!\n', frees: 5 },
];
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

for (const c of CASES) {
  for (const backend of ['llvm', 'wasm']) {
    test(`${c.file}: a destructured element is freed only when its builder is the callee, on ${backend}`, { skip: !zigOk && 'no zig' }, () => {
      const d = mkdtempSync(join(tmpdir(), 'ruu-destelem-'));
      dirs.push(d);
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fx(c.file), `--backend=${backend}`, `--out=${join(d, 'out')}`], { encoding: 'utf8' });
      assert.equal(b.status, 0, `the fixture must build: ${b.stdout}${b.stderr}`);
      const run = backend === 'llvm' ? [join(d, 'out/program')] : [process.execPath, join(d, 'out/program.mjs')];
      const r = spawnSync(run[0], run.slice(1), { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
      assert.equal(r.status, 0, `the program must exit 0, not free a block it does not own: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, c.out, 'the program prints its own line');
      const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', fx(c.file)], { encoding: 'utf8' });
      assert.equal(r.stdout, interp.stdout, 'and it is the interpreter\'s own bytes');
      if (backend === 'llvm') {
        const ll = readFileSync(join(d, 'out/program.ll'), 'utf8');
        const n = (ll.match(/call void @ruu_rt_free/g) ?? []).length;
        assert.equal(n, c.frees, 'the frees this program emits, so the fresh element is still freed');
      }
    });
  }
}
