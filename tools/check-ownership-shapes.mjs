#!/usr/bin/env node
// THE PRE-SEND CHECK FOR A CHANGE THAT TOUCHES THE OWNERSHIP PREDICATE.
//
// #653's enum-payload patch was correct on the shape it was written for and wrong one shape out: it
// granted a free in a nested pattern and produced "free(): invalid pointer" on patterns_nested.ruu
// (llvm and wasm) and "double free or corruption (out)" on patterns_nested_more.ruu (llvm). Both
// fixtures were already in the tree. Nothing local ran them, so the first thing to see the double
// free was the gate, an hour later.
//
// This runs them before the patch is sent: the two nested-pattern fixtures through the differential
// comparison, and the nine ownership-edge rows through the leak counter, failing loudly on a crash
// and on a moved number.
//
// THE TRIGGER IS DERIVED, NOT FILTERED. With --since <ref> it builds every source in the set at the
// base and at the working tree and compares the generated LLVM IR. A shape whose IR is identical has
// not had its ownership path touched, whatever the diff says and whatever the functions are called;
// a shape whose IR moved is asserted. So there is no path filter to be too broad and no list of
// function names to go stale: the set of sources comes from the fixtures directory and from
// tools/leak/shapes.mjs, and "did this change touch it" comes from the compiler's own output.
//
//   node tools/check-ownership-shapes.mjs                 # run everything (the gate's mode)
//   node tools/check-ownership-shapes.mjs --since <ref>   # assert only the shapes whose IR moved
//   node tools/check-ownership-shapes.mjs --n=2000        # iteration count for the counter rows
//
// Exit 0 when every asserted shape is clean, 1 when one crashed or moved, 2 when the check could not
// run (no zig, no git, a missing source) - the three-state convention the rest of the tree uses.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const since = arg('since', '');
const N = Number(arg('n', '2000'));
// ASSERT AT THE BASE TOO, when asked. A lane that only runs at its own head cannot tell a new break
// from an old one: #653's gate blamed the enum-payload commit and the break was one commit earlier,
// in the binding registration, which building both revisions is what showed. With --assert-base the
// fixtures and the counter rows run at the --since commit as well, so a red says whether it arrived
// with this change or was already there.
const assertBase = process.argv.includes('--assert-base');

const fail = (msg) => { console.error(`check-ownership-shapes: ${msg}`); process.exit(1); };
const cannot = (msg) => { console.error(`check-ownership-shapes: cannot run: ${msg}`); process.exit(2); };

const zigOk = (() => {
  const r = spawnSync(process.env.RUU_ZIG || 'zig', ['version'], { encoding: 'utf8' });
  return r.status === 0;
})();
if (!zigOk) cannot('zig is not on PATH and RUU_ZIG is not set; the llvm backend needs it, and a check that skips is the defect this file exists to prevent');

// THE PATTERN FIXTURES ARE DISCOVERED. A third one added tomorrow is in the set with no edit here.
const fixDir = join(root, 'tests/fixtures/std_llvm');
const patterns = readdirSync(fixDir).filter((f) => /^patterns.*\.ruu$/.test(f)).sort();
if (!patterns.length) cannot(`no pattern fixtures under ${relative(root, fixDir)}`);

// THE OWNERSHIP ROWS COME FROM THE TABLE ITSELF.
const rows = SHAPES.filter((s) => s.shape.startsWith('ownership-edge'));
if (!rows.length) cannot('tools/leak/shapes.mjs has no ownership-edge rows');

const sources = new Set(patterns.map((f) => join('tests/fixtures/std_llvm', f)));
for (const r of rows) sources.add(r.src);

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-own-')); dirs.push(d); return d; };
const cleanup = () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); };

const build = (tree, src, out) => {
  const r = spawnSync(process.execPath, [join(tree, 'bin/ruu.js'), 'build', join(tree, src), '--backend=llvm', `--out=${out}`],
    { encoding: 'utf8', env: process.env });
  return r;
};
const irOf = (tree, src) => {
  const out = tmp();
  const r = build(tree, src, out);
  if (r.status !== 0) return { ok: false, why: (r.stdout + r.stderr).trim().slice(0, 400) };
  const ll = join(out, 'program.ll');
  if (!existsSync(ll)) return { ok: false, why: 'no program.ll' };
  // The path is embedded in the IR's module id and in nothing else that matters here.
  return { ok: true, ir: readFileSync(ll, 'utf8').replace(new RegExp(out, 'g'), '<out>') };
};

let baseTree = null;
if (since) {
  baseTree = tmp();
  const add = spawnSync('git', ['-C', root, 'worktree', 'add', '--detach', baseTree, since], { encoding: 'utf8' });
  if (add.status !== 0) cannot(`git worktree add at ${since}: ${(add.stdout + add.stderr).trim()}`);
}

const moved = [];
if (since) {
  for (const src of sources) {
    const a = irOf(baseTree, src);
    const b = irOf(root, src);
    if (!a.ok) cannot(`${src} does not build at ${since}: ${a.why}`);
    if (!b.ok) fail(`${src} does not build here: ${b.why}`);
    if (a.ir !== b.ir) moved.push(src);
  }
  console.log(`check-ownership-shapes: ${moved.length} of ${sources.size} sources changed IR since ${since}`);
  for (const s of moved) console.log(`  moved: ${s}`);
  if (!moved.length) {
    console.log('check-ownership-shapes: no ownership shape changed, nothing to assert');
    cleanup();
    process.exit(0);
  }
}

// 1. THE NESTED PATTERNS, THROUGH THE SAME COMPARISON THE GATE MAKES.
let bad = 0;
const trees = [[root, 'head']];
if (assertBase && baseTree) trees.push([baseTree, `base ${since}`]);
for (const [tree, label] of trees) {
for (const f of patterns) {
  const src = join('tests/fixtures/std_llvm', f);
  if (label === 'head' && since && !moved.includes(src)) continue;
  const interp = spawnSync(process.execPath, [join(tree, 'bin/ruu.js'), 'run', join(tree, src)], { encoding: 'utf8' });
  if (interp.status !== 0) fail(`${src} does not run on the interpreter at ${label}: ${(interp.stdout + interp.stderr).slice(0, 400)}`);
  const out = tmp();
  const b = build(tree, src, out);
  if (b.status !== 0) { console.error(`FAIL ${src}: does not build for llvm\n${(b.stdout + b.stderr).slice(0, 800)}`); bad++; continue; }
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  const crashed = run.status !== 0 || /invalid pointer|double free|corruption|munmap_chunk/.test(run.stderr);
  if (crashed) {
    console.error(`FAIL ${src}: the llvm program did not finish cleanly (exit ${run.status}) - ${run.stderr.trim().split('\n').slice(0, 3).join(' | ')}`);
    bad++;
    continue;
  }
  if (run.stdout !== interp.stdout) {
    console.error(`FAIL ${src}: llvm printed something the interpreter did not\n  interpreter: ${interp.stdout.trim().slice(0, 200)}\n  llvm:        ${run.stdout.trim().slice(0, 200)}`);
    bad++;
    continue;
  }
  console.log(`ok   ${src} (${label})`);
}
}

// 2. THE NINE OWNERSHIP ROWS, THROUGH THE LEAK COUNTER THE GATE USES.
// EACH ROW AT ITS OWN n, because a floor is measured at the n the row declares and a row run at a
// different n reads a different number: at n=2000 the closure row reads 22.00 B against a floor of
// 23 set at n=100000, and the check would fail on its own arithmetic rather than on the patch. A
// --n on the command line overrides the row's n only when the caller asks for it, and says so.
for (const r of rows) {
  const n = arg('n', '') ? N : (r.n || N);
  for (const [tree, label] of trees) {
  const leak = spawnSync(process.execPath, [join(tree, 'tools/leak-check.mjs'), '--backend=llvm', `--n=${n}`, `--rows=${r.shape}`],
    { encoding: 'utf8', env: { ...process.env }, cwd: tree });
  if (leak.status !== 0) {
    console.error(`FAIL ${r.shape} did not pass the counter at n=${n}`);
    console.error((leak.stdout + leak.stderr).split('\n').filter((l) => /ownership-edge|FAIL|crash|LEAK/i.test(l)).slice(0, 6).join('\n'));
    bad++;
  } else {
    const line = (leak.stdout || '').split('\n').find((l) => l.includes(r.shape)) || '';
    console.log(`ok   ${r.shape} at n=${n} (${label})  ${line.trim().slice(0, 140)}`);
  }
  }
}

cleanup();
if (bad) { console.error(`check-ownership-shapes: ${bad} failed`); process.exit(1); }
console.log('check-ownership-shapes: PASS');
