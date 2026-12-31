#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE POISON PASS: run every fixture the table names under an allocator that poisons freed blocks, and
// report the ones that read one.
//
// WHY THIS EXISTS. The corpus compares exit code and stdout. A use-after-free that prints the RIGHT
// number passes every comparison it makes, so the class is invisible to it - three members turned up in
// one evening, each found by a person reading code. tools/leak/poison_free.c turns that class into a
// SIGSEGV; this runs the table through it.
//
// WHAT IT IS NOT, because the row that asked for it was narrowed to say so: tonight's three shapes are
// a stack use-after-scope and two leaks, and this instrument can catch neither. A stack block has no
// free() to poison and a leaked block is never freed, so nothing poisons it. This catches a heap
// use-after-free and nothing else, and the corpus on a9cee3d1 has none: 77 rows, 0 trapped.
//
// usage:
//   node tools/leak-poison.mjs                    the whole table, n=200
//   POISON_N=2000 node tools/leak-poison.mjs      a bigger n
//   POISON_ROWS=vecint,vecstring node tools/leak-poison.mjs    named rows only
// Exit: 0 no trap, 1 a fixture read a freed block, 2 the instrument could not be built or a row did not
// build (a run that measured nothing is not a pass).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES } from './leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.env.POISON_N || 200);
const only = (process.env.POISON_ROWS || '').split(',').map((s) => s.trim()).filter(Boolean);
const dir = mkdtempSync(join(tmpdir(), 'ruu-poison-'));
const cli = join(root, 'bin/ruu.js');

// THE INSTRUMENT FIRST, and a build failure is exit 2: a pass that could not interpose malloc would
// report every row clean, which is the failure this whole file is about.
const so = join(dir, 'poison.so');
const soBuild = spawnSync(process.env.CC || 'cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/poison_free.c'), '-ldl'], { encoding: 'utf8' });
if (soBuild.status !== 0) {
  console.error(`poison: could not build tools/leak/poison_free.c: ${(soBuild.stdout + soBuild.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  process.exit(2);
}
// THE INSTRUMENT'S OWN FIXTURE, RUN FIRST. A poison run that never fires is a green that measures
// nothing, and this is the last place to install one: a broken interposer would report every row clean.
// poison_selftest.c reads a byte of a block it freed, so the poison must kill it. If it does not, the
// lane exits 2 - a broken instrument is a failed lane, not a quiet pass.
const self = join(dir, 'poison_selftest');
const selfBuild = spawnSync(process.env.CC || 'cc', ['-O0', '-o', self, join(root, 'tools/leak/poison_selftest.c')], { encoding: 'utf8' });
if (selfBuild.status !== 0) {
  console.error(`poison: could not build tools/leak/poison_selftest.c: ${(selfBuild.stdout + selfBuild.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  process.exit(2);
}
const selfPlain = spawnSync(self, [], { encoding: 'utf8' });
const selfPoison = spawnSync(self, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
if (selfPlain.status !== 0) {
  console.error(`poison: the self-test exits ${selfPlain.status} even without the poison, so it is not a read of a freed block any more and proves nothing`);
  process.exit(2);
}
if (!selfPoison.signal) {
  console.error(`poison: THE INSTRUMENT DID NOT FIRE on its own self-test (exit ${selfPoison.status}, no signal). Every row below would read clean because nothing is being poisoned, so this lane fails instead of passing quietly`);
  process.exit(2);
}
console.log(`instrument: the self-test reads a freed block and dies on it (signal ${selfPoison.signal}); without the poison it exits 0`);

// The fixtures that declare extern "C" fn ruu_probe_phase need a definition to link against, exactly as
// tools/leak-check.mjs builds them.
const lib = join(dir, 'liballoc_probe.a');
spawnSync(process.env.CC || 'cc', ['-c', '-fPIC', '-O1', '-o', join(dir, 'ap.o'), join(root, 'examples/leak/alloc_probe.c')], { encoding: 'utf8' });
spawnSync('ar', ['rcs', lib, join(dir, 'ap.o')], { encoding: 'utf8' });

const rows = [];
for (const s of SHAPES) {
  if (only.length && !only.includes(s.shape)) continue;
  const src = s.src || 'examples/leak/leakcheck.ruu';
  const full = join(root, src);
  if (!existsSync(full)) { rows.push({ shape: s.shape, verdict: 'NO FIXTURE' }); continue; }
  const probe = readFileSync(full, 'utf8').includes('ruu_probe_phase');
  const out = join(dir, s.shape.replace(/[^a-z0-9]+/gi, '_'));
  const build = spawnSync(process.execPath, [cli, 'build', '--backend=llvm', '--cap=args', ...(probe ? [`--link=${lib}`] : []), `--out=${out}`, full], { encoding: 'utf8' });
  if (build.status !== 0) {
    rows.push({ shape: s.shape, verdict: `DID NOT BUILD: ${(build.stdout + build.stderr).trim().split('\n').slice(-1)[0].slice(0, 110)}` });
    continue;
  }
  const args = s.args ? s.args(N) : [s.shape, String(N)];
  const plain = spawnSync(join(out, 'program'), args, { encoding: 'utf8' });
  const poison = spawnSync(join(out, 'program'), args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const verdict = poison.status === 0 ? 'clean'
    : poison.signal ? `TRAP signal ${poison.signal}`
      : poison.status === 3 ? 'ARENA FULL (not a finding)'
        : `poison exit ${poison.status}`;
  rows.push({ shape: s.shape, plainExit: plain.status, verdict, unstable: s.unstableOutput === true, sameOutput: (plain.stdout || '') === (poison.stdout || '') });
}
const trapped = rows.filter((r) => r.verdict.startsWith('TRAP'));
const arena = rows.filter((r) => r.verdict.startsWith('ARENA'));
const broke = rows.filter((r) => r.verdict.startsWith('DID NOT BUILD') || r.verdict === 'NO FIXTURE');
// AN UNSTABLE ROW IS A DECLARATION ON THE ROW, NOT A NAME IN THIS FILE. Two runs of a row that prints a
// random number differ whatever the instrument does, so a difference there is not evidence about the
// poison. A row that did NOT declare it and still differs is the opposite: something in the run is not
// reproducible, and that is worth a line rather than a note.
const differs = rows.filter((r) => r.verdict === 'clean' && !r.sameOutput && !r.unstable);
const unstable = rows.filter((r) => r.verdict === 'clean' && !r.sameOutput && r.unstable);
for (const r of trapped) console.log(`TRAP ${r.shape}: plain exit ${r.plainExit}, ${r.verdict} - a read of a freed block`);
for (const r of arena) console.log(`${r.shape}: ${r.verdict}`);
for (const r of broke) console.log(`${r.shape}: ${r.verdict}`);
for (const r of differs) console.log(`${r.shape}: clean, but its output differs between the plain and the poisoned run AND the row does not declare unstableOutput - either the row's output is not reproducible or the poison changed it, and both are worth a look`);
for (const r of unstable) console.log(`${r.shape}: output differs between runs, declared unstableOutput on the row - not evidence either way`);
const clean = rows.filter((r) => r.verdict === 'clean').length;
console.log(`poison pass at n=${N}: ${rows.length} rows, ${clean} clean, ${trapped.length} trapped, ${arena.length} arena-full, ${broke.length} did not run, ${differs.length} output-differs, ${unstable.length} declared unstable`);
process.exit(trapped.length ? 1 : broke.length ? 2 : 0);
