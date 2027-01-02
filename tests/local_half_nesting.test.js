// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// A STORE INSIDE A LOOP OR A BRANCH MAY NOT RUN, SO IT CANNOT MAKE A NAME FRESH ON THE PATH THAT
// SKIPS IT. The local-half freshness chain took its answer from the in-loop store, and
// `var s = ""; for t in v { s = s + ... } return s;` then claimed s was a block this body built -
// true when the loop ran, false when the Vec was empty and s was still the static literal. A caller
// that freed the returned block freed static bytes: llvm `free(): invalid pointer` (rc=134), wasm an
// out-of-bounds access (rc=70), interpreter right. That is PR #860's failure, reduced.
//
// The five fixtures are the four shapes the fix must not break plus the one that was broken:
//   p1 a borrowed parameter stored into a local, never reassigned   - green before and after
//   p2 a borrowed parameter stored, then reassigned in a loop       - green before and after
//   p3 a borrowed parameter stored, then RETURNED (the escape)      - green before and after
//   p4 a fresh value stored, then reassigned                        - green before and after
//   p5 a store inside a for body, returned, with the empty path     - RED before, green after
// p2 being green is itself the measurement: the parameter store was the suspected site and it is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = (n) => join(root, 'tests/fixtures/local_half', n);
const CASES = [
  { file: 'p1_param_stored.ruu', out: 'n=5\n' },
  { file: 'p2_param_reassigned.ruu', out: 'n=2\n' },
  { file: 'p3_param_returned.ruu', out: 'len=1\n' },
  { file: 'p4_fresh_reassigned.ruu', out: 'len=1\n' },
  { file: 'p5_cond_store.ruu', out: '\na=5;\n' },
];
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

for (const c of CASES) {
  for (const backend of ['llvm', 'wasm']) {
    test(`${c.file}: a conditional store does not own the path it skips, on ${backend}`, { skip: !zigOk && 'no zig' }, () => {
      const d = mkdtempSync(join(tmpdir(), 'ruu-nesting-'));
      dirs.push(d);
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fx(c.file), '--backend=' + backend, '--out=' + join(d, 'out')], { encoding: 'utf8' });
      assert.equal(b.status, 0, `the fixture must build: ${b.stdout}${b.stderr}`);
      const run = backend === 'llvm' ? [join(d, 'out/program')] : [process.execPath, join(d, 'out/program.mjs')];
      const r = spawnSync(run[0], run.slice(1), { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
      assert.equal(r.status, 0, `the program must exit 0, not free a block it does not own: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, c.out, 'the program prints its own line');
      const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', fx(c.file)], { encoding: 'utf8' });
      assert.equal(r.stdout, interp.stdout, 'and it is the interpreter\'s own bytes');
    });
  }
}
