// A METHOD'S STRING RESULT IS THE CALLER'S BLOCK WHEN ITS BODY BUILDS IT, AND THE SAME BODY AS A
// NAMED FUNCTION IS THE CONTROL THAT SAYS SO.
//
// A method call is emitted on its own path in compiler/backend/llvm.js and that path used to end by
// handing back a plain V, so a method returning a freshly built string was never marked fresh, the
// binding's freshLet stayed false, and the block-end free never fired. Measured on 2b194165 with the
// live counter: 1.00 block / 3.00 B a call as a method, flat as the same body written as a named
// function, with the allocation count IDENTICAL at 2.00 a call in both arms - which is what says the
// difference was ownership of the returned block and not the argument temporaries.
//
// TWO ROWS BELOW ARE DECLARED LEAKS, NOT PASSES. two_methods calls A::name and B::name, two owners
// with the same method name. fnByName is keyed by the BARE name, so one of the two declarations fails
// the owner check the call site now makes and that arm is not marked: the answer is right, nothing is
// freed twice, and 1.00 block a call stays. The row pins that, so closing it with an owner-keyed
// lookup has to come here and re-declare the number rather than move it quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/method_string');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-meth-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const run = (name, n, so) => {
  const d = dir();
  // The fixtures take their bound from argv, so the two sizes are the same program at two n - no
  // rewrite of the source between the two runs, which is what makes the pair a comparison.
  const raw = readFileSync(join(FIX, `${name}.ruu`), 'utf8');
  writeFileSync(join(d, 'main.ruu'), raw);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', '--cap=args', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+) load=[0-9.]+ lost_insert=\d+ lost_chain=\d+ allocs=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), allocs: Number(m[3]) };
};

// The printed answer, computed here rather than taken from the compiler: each fixture counts the
// iterations whose string matched, so the total is n for a single match and 11n for two (1 and 10).
const ANSWER = { method_local: 1, method_inline: 1, named_local: 1, two_methods: 11, borrow_return: 1 };
// Blocks that stay live a call. Zero for the three arms the fix owns. ONE for two_methods, which is
// the declared leak described above.
const BLOCKS = { method_local: 0, method_inline: 0, named_local: 0, two_methods: 1, borrow_return: 0 };
// Allocations a call: a concat and a to_string in the four building arms, and NOTHING in borrow_return,
// which hands back the field it already had. That row is the borrow proof: a method declared to return
// a borrowed string is not marked fresh, so nothing frees the caller's block - the answer stays right,
// the counter stays flat and the program does not abort, on this tree and on the parent tree alike.
const ALLOCS = { method_local: 2, method_inline: 2, named_local: 2, two_methods: 2, borrow_return: 0 };

test('a method that builds its string hands the block to the caller, as a named function does', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of Object.keys(BLOCKS)) {
    const a = run(name, 2000, so);
    const b = run(name, 4000, so);
    assert.equal(a.out, String(ANSWER[name] * 2000), `${name} at n=2000: printed ${a.out}, expected ${ANSWER[name] * 2000}`);
    assert.equal(b.out, String(ANSWER[name] * 4000), `${name} at n=4000: printed ${b.out}, expected ${ANSWER[name] * 4000}`);
    const perCall = (b.blocks - a.blocks) / 2000;
    const allocsPerCall = (b.allocs - a.allocs) / 2000;
    assert.equal(perCall.toFixed(2), BLOCKS[name].toFixed(2), `${name}: ${perCall} blocks a call stayed live, expected ${BLOCKS[name]}`);
    assert.equal(allocsPerCall.toFixed(2), ALLOCS[name].toFixed(2), `${name}: ${allocsPerCall} allocations a call, expected ${ALLOCS[name]}`);
  }
});
