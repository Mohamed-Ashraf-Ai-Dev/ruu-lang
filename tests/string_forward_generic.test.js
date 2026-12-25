import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE GENERIC DOOR: the same forwarding shape with the parameter typed `T` instead of `string`.
//
// `fn via<T>(k: T) { let t = idf(k); }` with `fn idf<T>(s: T) -> T { return s; }` leaked one block a
// call while its concrete twin was flat, and the reason was NOT a proof that could not be written -
// it was a name. A generic call's callee path is `idf` while the body the emitter builds is
// `idf<string>`, and fnByName holds only the instantiation. The summary asked for `idf`, found no
// body under that name, and answered "nothing to read" about a body it had already monomorphized.
// `callNode.target.fn` carries the name the emitter uses, and it is what calleeKeyOf reads now.
//
// SO THE ANSWER WAS AVAILABLE WHERE THE CALL IS WRITTEN, which is worth saying plainly because it is
// the opposite of what this row expected: asking at instantiation turned out not to need a new proof
// at all, only the resolved name. That is the boundary this row reports - a resolution miss, not a
// limit of the walk.
//
// AND IT IS NOT THE MAP'S DEFECT, which is why the Map's number is recorded here rather than claimed.
// map::put hands `k` to find (which keeps nothing) and then PUSHES it into a Vec<string>, and a push
// copies the string into the vector's slot: the caller's temporary is orphaned by the copy, not by a
// hand-off, so this fix does not move the Map's 209.00 blocks and 5052.00 B a fill at all. That is a
// separate shape, the one docs/FREE-CLAIMS.md already names as "a string pushed fresh still leaks".
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_forward_generic');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-sfg-')); dirs.push(d); return d; };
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

// 2001 and 4001 before the fix, one block a call; 1 after it, which is the runtime's own arena.
test('a by-value string forwarded through a generic parameter is flat, not a block a call', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`generic_${n}`), so);
    assert.equal(out, 'done\n', `generic_${n} output`);
    assert.equal(blocks, 1, `generic_${n}: the caller's temporary is freed through the instantiated callee`);
  }
});

// THE CONCRETE TWIN, flat before and after: it is here so the pair shows the door and its edge in one
// run, and so a change that closed the generic door by breaking the concrete one fails here.
test('the concrete twin of the same shape is flat at both sizes', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`concrete_${n}`), so);
    assert.equal(out, 'done\n', `concrete_${n} output`);
    assert.equal(blocks, 1, `concrete_${n}: flat`);
  }
});
