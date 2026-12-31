// A closure in the block must not veto the scope-end free of a local it cannot reach.
//
// FREE_DENY listed 'Closure', so onlyPlainReads refused on the node's mere presence: a string local
// beside a closure that captured nothing and was never called stayed live at 1 block / 4.4 B an
// iteration, at any nesting depth, called or not. The veto exists for a closure that CAPTURES the
// binding, because that closure can outlive the block; the checker already records exactly those in
// e.captures, the same list that heap-promotes them and the same predicate onlyVecSafe and the vec
// element proof already use. The fix asks that question instead of refusing the node.
//
// BOTH HALVES ARE PINNED, because either alone is a trap: the RATE (a withheld free reads 1 block a
// call) and the ANSWER (the program's own total, computed here in JS, which the compiler cannot
// mutate). 'capture' is the direction that must not change: a closure that really captures the local
// keeps it refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-closure-deny-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const b = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(`could not build the counter: ${b.stderr}`);

// Every mode must free at scope end: zero blocks a call stay live. Before the fix, closure, nested
// and called each read 1.00 block a call; plain, fonly and capture read 0 for their own reasons and
// are here so a change that starts withholding a free from THEM shows up too.
const MODES = ['plain', 'closure', 'nested', 'called', 'fonly', 'capture'];
// The answer each fixture must print, computed here from the source's own rule: the sum of the
// decimal lengths of 0..n-1, except 'fonly', which adds 1 a pass and touches no string.
const digitsum = (n) => { let t = 0; for (let i = 0; i < n; i++) t += String(i).length; return t; };
const expected = (mode, n) => (mode === 'fonly' ? n : digitsum(n));

test('a closure that cannot reach the local does not block its free', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const mode of MODES) {
    const out = join(dir, mode);
    const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build',
      join(root, `tests/fixtures/closure_deny/${mode}.ruu`), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(build.status, 0, `${mode}: the fixture did not build: ${(build.stdout + build.stderr).trim().split('\n').slice(-2).join(' | ')}`);
    const bin = join(out, 'program');
    const at = (n) => {
      const r = spawnSync(bin, [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
      assert.ok(m, `${mode} at n=${n}: no total (exit ${r.status})`);
      assert.equal(r.status, 0, `${mode} at n=${n}: the fixture failed: ${(r.stderr || '').trim().split('\n').slice(-2).join(' | ')}`);
      assert.equal(r.stdout.trim(), String(expected(mode, n)),
        `${mode} at n=${n}: the program printed ${r.stdout.trim()}, expected ${expected(mode, n)}`);
      return Number(m[1]);
    };
    const a200 = at(200), a400 = at(400);
    const perCall = (a400 - a200) / 200;
    assert.equal(perCall, 0, `${mode}: the local must be FREED at scope end; ${perCall} block(s) a call stayed live`);
  }
});
