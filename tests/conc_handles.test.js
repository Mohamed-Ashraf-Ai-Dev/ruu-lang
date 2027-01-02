// CONC_HANDLES IS WHAT TELLS THE BACKEND A HANDLE IS A POINTER, NOT AN AGGREGATE.
//
// llvm.js:153 lists the concurrency handle types, and isJoinHandleTy feeds isAggType at :163 with a
// negation: a handle is NOT an aggregate, because copying the value copies the runtime pointer and
// never a field block. Get that wrong and the backend clones or frees a handle as if it were a struct.
//
// THE WITNESS IS THE PROGRAM'S OWN ANSWER, not a count. Measured on f454d766 with a loop of
// `let h = concurrent::spawn_int64(work, i); acc += concurrent::join_int64(h)`: the shipped compiler
// prints done 20100, and a compiler with 'JoinInt64' deleted from CONC_HANDLES fails at run with
// "runtime error [concurrency] worker failed: worker exited without returning" at the join's own
// line:column. The program is the same source in both arms, so the difference is the classification.
//
// The control is proved live before it is measured: the variant must contain the edited set and must
// fail to build with a syntax error injected into the same file. A control that edits a handle type the
// fixture does not use leaves both arms printing done 20100, which is how this test is known to be
// measuring the member rather than the fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/conc_handles/join_loop.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-conch-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const build = (compilerRoot, out) => spawnSync(process.execPath, [join(compilerRoot, 'bin/ruu.js'), 'build', FIX, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
const run = (compilerRoot) => {
  const out = join(dir(), 'out');
  const b = build(compilerRoot, out);
  assert.equal(b.status, 0, `build with ${compilerRoot}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  return { status: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};

const MEMBER = "const CONC_HANDLES = new Set(['JoinInt64', 'SenderInt64',";
const MEMBER_EDITED = "const CONC_HANDLES = new Set(['SenderInt64',";

const variant = (edited = MEMBER_EDITED) => {
  const d = dir();
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  const src = readFileSync(p, 'utf8');
  assert.equal(src.split(MEMBER).length - 1, 1, 'the CONC_HANDLES line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
  rmSync(p);
  writeFileSync(p, src.split(MEMBER).join(edited));
  const applied = readFileSync(p, 'utf8');
  assert.equal(applied.split(MEMBER).length - 1, 0, 'the variant still contains the unedited CONC_HANDLES line, so a reading from it would be a reading of the unedited compiler');
  writeFileSync(p, `const BROKEN = ;\n${applied}`);
  const broken = build(d, join(dir(), 'broken'));
  writeFileSync(p, applied);
  assert.notEqual(broken.status, 0, 'a syntax error injected into the variant did not stop the build, so the variant is not the compiler being used and this control cannot be trusted');
  return d;
};

test('a JoinInt64 handle is classified as a handle: the program that joins it prints its answer', () => {
  const real = run(root);
  assert.equal(real.status, 0, `the shipped compiler must run the fixture: ${real.out}${real.err}`);
  assert.equal(real.out, 'done 20100', 'sum of i+1 for i in 0..199; a handle treated as an aggregate would not produce this');
});

test('with JoinInt64 out of CONC_HANDLES the same program fails at the join, not at a count', () => {
  const control = run(variant());
  assert.notEqual(control.status, 0,
    `with 'JoinInt64' deleted from CONC_HANDLES the handle stops being classified as a handle and the program must fail; it exited 0 printing ${JSON.stringify(control.out)} - if that is a correct answer, the classification is not load-bearing for this shape and this test must not claim it is`);
  assert.match(control.err, /worker failed/,
    `the failure must be the concurrency runtime's own, naming the worker; it read ${JSON.stringify(control.err.slice(0, 400))}`);
});
