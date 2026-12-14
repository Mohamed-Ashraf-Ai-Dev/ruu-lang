// Four natives that are fresh on every return path, matched at the call site. The Result block they
// build belongs to the caller, so the match must free it; before FRESH_RESULT_NATIVES listed them, it
// leaked one block per call.
//
// Measured on the host llvm build, n=200 against n=400:
//   rand::int_in   1 block / 16 B a call  ->  0 blocks a call after the mark
//   rand::pick     1 block / 16 B a call  ->  0 blocks a call after the mark
//   string::insert 2 blocks / 23 B a call ->  1 block  a call after the mark
//   string::remove 2 blocks / 20 B a call ->  1 block  a call after the mark
//
// The remaining block on insert and remove is the produced STRING, not the Result: a returned string is
// never freed at the caller, which is a separate defect with its own fixture
// (tests/leak_return_contract.test.js). These pins move when that one is fixed, and the commit that
// moves them says which pin moved, from what to what, and on which fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-resultprobe-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const b = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(`could not build the counter: ${b.stderr}`);

// mode, blocks a call the fixture may still leak (0 for the two that return a plain value, 1 for the
// two that also return a fresh string), and the bytes' own source for the comment above.
const CASES = [
  ['rand-int-in', 0],
  ['rand-pick', 0],
  ['str-insert', 1],
  ['str-remove', 1],
];

test('the four fresh natives free their Result block at the match', { skip: !ZIG && 'Zig unavailable' }, () => {
  const out = join(dir, 'probe');
  const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/resultprobe.ruu'),
    '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the fixture did not build: ${(build.stdout + build.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  const bin = join(out, 'program');
  for (const [mode, want] of CASES) {
    const at = (n) => {
      const r = spawnSync(bin, [mode, String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
      assert.ok(m, `${mode} at n=${n}: no total (exit ${r.status})`);
      assert.equal(r.status, 0, `${mode} at n=${n}: the fixture failed`);
      return Number(m[1]);
    };
    const a200 = at(200), a400 = at(400);
    const perCall = (a400 - a200) / 200;
    assert.equal(perCall, want, `${mode}: ${want} block(s) a call after the mark; measured ${perCall}`);
  }
});
