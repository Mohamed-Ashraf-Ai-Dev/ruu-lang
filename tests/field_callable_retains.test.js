import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A CALL THROUGH A VALUE HELD IN A FIELD: two rows, both UNKNOWN, both pinned here with their numbers
// so a fix has to move them deliberately rather than discover them.
//
// ROW 1 - THE CALLER'S TEMPORARY. `(s.eq)("x", k)` hands a by-value string to a closure stored in a
// struct field. The escape summary answers "does this callee keep the parameter", and for this call
// there is no callee to read: the call node carries `callee.name = "eq"`, `target = null`,
// `callKind = "value"` and no resolved body, so the summary denies it under its own reason,
// `fieldCallable`. The caller's temporary is therefore never freed: one block a call, and it is the
// shape map::find has, which is why the Map costs 100 blocks a fill that 0032's comparison fix does
// not reach.
//
// WHY IT IS NOT FIXED HERE, in the words the row needs rather than a promise: the answer is not
// available where the call is written. 0031 was a name the resolver had already computed and the
// summary looked up wrongly; 0032 was a use the walk read as a keep. This is neither - a value held in
// a field has no body attached to it at the call site. The two ways out are a promise the checker
// enforces (a `borrowed` closure parameter, which the emitter would then consume) or whole-program
// dataflow over every construction of the type, and the second one is out by design: every other row
// in this series is a proof made where the call is written.
//
// ROW 2 - THE STRUCT HOLDING THE FN VALUE. Even with a literal passed instead of a temporary, the same
// fixture costs one block a fill: `var s = S { eq: |a, b| a == b }` built and dropped in a loop leaks
// the closure value. That is a separate defect with a separate number, reported by the containers lane
// hours before it was measured here, and it is not the field-call door.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/field_callable_retains');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fcr-')); dirs.push(d); return d; };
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

// ROW 1: 4001 at 2000 calls and 8001 at 4000 - two blocks a call, one of them the caller's temporary.
// The number is pinned at its MEASURED value, not at a hoped-for one: this row has no fix, and the day
// it does the fix moves this number and says so in its own commit.
test('a string handed to a call through a field value leaks its temporary, and the number is pinned', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const expected = { 2000: 4001, 4000: 8001 };
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`call_${n}`), so);
    assert.equal(out, 'done\n', `call_${n} output`);
    assert.equal(blocks, expected[n], `call_${n}: the field-call door costs a block a call until it is closed`);
  }
});

// ROW 2: the same fixture with the call removed. One block a fill, and it is the struct holding the fn
// value rather than anything the call does.
test('a struct holding a fn value as a local leaks a block a fill', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const expected = { 2000: 2001, 4000: 4001 };
  for (const n of [2000, 4000]) {
    const { blocks } = run(build(`nocall_${n}`), so);
    assert.equal(blocks, expected[n], `nocall_${n}: the closure value itself`);
  }
});

// THE DIFFERENCE THAT LOCALISES ROW 1: a literal instead of a temporary reads the same as the call
// removed, so the extra block in row 1 is the caller's temporary and nothing else.
test('a literal argument to the same call reads what the call removed reads', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const a = run(build(`literal_${n}`), so).blocks;
    const b = run(build(`nocall_${n}`), so).blocks;
    assert.equal(a, b, `literal_${n} and nocall_${n} must read the same`);
  }
});
