import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// `borrowed` IS A CHECKER-ONLY MODIFIER TODAY, AND THE PROMISE HAS A HOLE. The modifier says the callee
// keeps nothing of the argument; the checker refuses storing and returning it INSIDE the same function,
// and it cannot see a hand-off, because it has no summary of what a callee keeps. So this program
//
//   var g: string = "";
//   fn stash(x: string) { g = x; }
//   fn takes(borrowed s: string) { stash(s); }
//
// checks clean and builds, and the value the promise says nobody keeps is in `g`.
//
// THE SEVERITY, MEASURED RATHER THAN ASSUMED: there is no use-after-free today, because nothing in the
// emitter reads the modifier either. The caller's temporary is not freed (one block a call, below), so
// the program is a LEAK with a broken promise, not a crash. The danger is latent and specific: any
// consumer that arms the caller's free on the strength of `borrowed` turns the store case into a
// use-after-free, which is why the modifier must not be consumed until the checker can answer "does
// this callee keep its argument". That answer is the same one the backend walk already computes, and
// making it one proof shared by the checker and the emitter is the row that follows this one.
//
// THESE ROWS PIN THE CURRENT BEHAVIOUR. They are not a fix and they are not a defence of it: the day
// the checker refuses these programs, these rows change from "it builds and leaks" to "it does not
// build", deliberately, in the commit that makes it true.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/borrowed_not_enforced');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-bne-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};

// THE HOLE ITSELF: the checker accepts a borrowed parameter handed to a callee that stores it.
test('the checker accepts a borrowed value handed to a callee that stores it', () => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'check', join(FIX, 'store_temp_2000.ruu')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the checker is expected to ACCEPT this today, and the row is that it does: ${r.stdout}${r.stderr}`);
});

// AND WHAT IT COSTS TODAY: a leak of one block a call, with the stored value still readable because
// nothing freed it. If this ever goes to 1 the emitter started consuming the modifier, and the local
// form below is where that would show as a crash.
test('a borrowed value stored through a hand-off leaks one block a call and does not crash', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const expected = { 2000: 2001, 4000: 4001 };
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`store_temp_${n}`), so);
    assert.equal(out, `after: k${n - 1}\n`, `store_temp_${n}: the stored value is still readable`);
    assert.equal(blocks, expected[n], `store_temp_${n}: one block a call, not freed`);
  }
});

// THE LATENT USE-AFTER-FREE: the local is dead at the end of its block and the global is read after.
// Today it reads correctly and the block is never freed (1 is the runtime's own arena). A consumer of
// `borrowed` that frees the caller's value makes this row crash or print garbage under
// MALLOC_CHECK_/MALLOC_PERTURB_, which is the reason the modifier is not consumed yet.
test('the dead-local form reads correctly today because nothing frees it', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const { out, blocks } = run(build('store_local'), so);
  assert.equal(out, 'after: kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk\n');
  assert.equal(blocks, 1, 'the local is never freed: the hazard is latent, not live');
});
