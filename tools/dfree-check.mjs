#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// A double-free detector, and the proof that it fires.
//
// Why this exists. A shim that reports fires=0 is not evidence that nothing was double freed: it
// may be broken, and the lane whose fix depends on the zero is the worst possible judge of that.
// This tool answers one question - does the detector on this machine actually catch a double free
// in a program this compiler produced - and it answers it in both directions on every run:
//
//   1. it takes the IR the compiler just emitted, duplicates the Vec free call in it, relinks that
//      with AddressSanitizer, and requires the report "attempting double-free" and a nonzero exit;
//   2. it relinks the untouched program the same way and requires no sanitizer report, the same
//      exit status, and the same output the normal build prints.
//
// A run where step 1 does not fire, or step 2 does fire or changes the answer, exits 1 and names
// which. A machine where the detector cannot be built exits 2 and says so, rather than reporting a
// clean zero it cannot justify.
//
// How the detector is built. `zig cc -fsanitize=address` does not link on this toolchain (zig
// 0.17.1, x86_64-linux-gnu: undefined __asan_unregister_elf_globals, so the instrumented objects
// cannot be completed). The route is the one the backend already leaves open: the build emits
// program.ll and a cached ruu_rt.o, and both are ordinary ELF objects, so gcc's ASan runtime can be
// linked against them. The runtime object is NOT instrumented and does not need to be: ASan
// intercepts malloc and free by symbol, so a double free that happens inside the uninstrumented
// runtime is still caught, and the report names ruu_rt_vec_free in ruu_rt.c, which was never
// compiled with ASan.
//
// Two things about the IR that this tool depends on and that are easy to trip over:
//   - the exported program.ll is not quite the IR that was compiled: the backend prepends
//     `@ruu_fs_root_default = constant ptr null` (or the --fs-root value) before compiling and does
//     not export it. It is prepended here too, as null, which is only wrong for a program that
//     reads files through a baked-in root.
//   - the double free is injected by duplicating every `call void @ruu_rt_vec_free(ptr %x)` in the
//     IR. That is a genuine double free of a block the compiler itself decided to free, not a
//     hand-written C fixture that happens to also call free twice. Every site, not one: a fixture
//     with a dispatch table has a free in each shape's function, and only the shape this run
//     selects is executed, so a single site chosen by position is usually a free that never runs.
//     The first run of this tool made exactly that mistake and reported a clean result for a
//     program it had not made fail.
//
// What it cannot see, and therefore cannot report:
//   - a double free the optimizer removed. At -O1 a malloc/free pair whose result never escapes is
//     deleted, so there is nothing left to detect. This is why the self-proof uses a fixed
//     allocation whose address escapes into a call.
//   - memory the runtime takes from anywhere other than malloc/free (an arena, mmap): the
//     interceptors never see it.
//   - a program whose IR has no runtime free call at all, and a run whose selected path executes
//     none of them: there is nothing to duplicate, so nothing can be made to fail. Both refuse with
//     exit 2 rather than passing, because a run this tool cannot make fail proves nothing. The
//     nested-copy shape in examples/leak is the second kind: its function allocates four blocks,
//     frees two, and the frees it does make are not of the buffer the shape leaks, so a run of that
//     shape alone gives this tool nothing to duplicate.
//   - leaks. LeakSanitizer is switched off on purpose (ASAN_OPTIONS=detect_leaks=0): it reports a
//     leak for shapes that are not leaks, and that verdict belongs to tools/leak-check.mjs.
//
// Cost, measured on this machine: about 9 s per run, of which roughly 7 s is the compiler's own
// llvm build of the fixture; the ASan relink is 0.2 s and the doctored run is a few ms.
//
// usage:
//   node tools/dfree-check.mjs
//   node tools/dfree-check.mjs --program=examples/leak/leakcheck.ruu --program-arg=vecint --program-arg=1
//   node tools/dfree-check.mjs --json
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = process.env.RUU_ZIG || 'zig';
const cc = process.env.RUU_CC || 'gcc';
const json = process.argv.includes('--json');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const argsOf = (name) => process.argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
const programArgs = argsOf('program-arg');
const say = (s) => { if (!json) console.log(s); };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return {
    status: r.status,
    signal: r.signal,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    out: (r.stdout || '') + (r.stderr || ''),
    error: r.error ? String(r.error.message) : null,
  };
}
function cannotAnswer(why) {
  if (json) console.log(JSON.stringify({ verdict: 'cannot-answer', reason: why }, null, 2));
  else { console.log(`CANNOT ANSWER: ${why}`); }
  process.exit(2);
}

const started = Date.now();
const work = mkdtempSync(join(tmpdir(), 'ruu-dfree-'));

// ---- step 0: can this machine detect a double free at all -----------------------------------
// A plain C double free, before any of this compiler's output is involved. If this does not fire,
// nothing further in this run means anything.
const probeC = join(work, 'probe_df.c');
writeFileSync(probeC, [
  '#include <stdlib.h>',
  '#include <stdio.h>',
  'static void sink(void *p) { printf("%p\\n", p); }',
  'int main(void) { char *p = malloc(16); sink(p); free(p); free(p); printf("survived\\n"); return 0; }',
  '',
].join('\n'));
const probeExe = join(work, 'probe_df');
const probeBuild = run(cc, ['-O0', '-g', '-fsanitize=address', probeC, '-o', probeExe]);
if (probeBuild.status !== 0) cannotAnswer(`${cc} could not build a program with -fsanitize=address: ${probeBuild.out.trim().split('\n').slice(-3).join(' | ')}`);
const probeRun = run(probeExe, []);
if (probeRun.status === 0 || !/double-free/i.test(probeRun.out)) {
  cannotAnswer(`the AddressSanitizer runtime on this machine did not report a plain C double free (exit ${probeRun.status}), so a clean verdict from it would mean nothing`);
}
say(`detector: ${cc} -fsanitize=address, and it fired on a plain C double free (exit ${probeRun.status})`);

// ---- step 1: build the program under test ----------------------------------------------------
const fixture = join(work, 'dfree_fixture.ruu');
writeFileSync(fixture, [
  'fn main() -> Result<()> {',
  '  var v: Vec<int32> = Vec::new();',
  '  v.push(1);',
  '  print("len {v.len()}");',
  '  return core::ok(());',
  '}',
  '',
].join('\n'));
const src = argOf('program', '') || fixture;
const outDir = join(work, 'out');
const buildArgs = [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${outDir}`];
if (programArgs.length) buildArgs.push('--cap=args');
const built = run(process.execPath, buildArgs);
if (built.status !== 0) cannotAnswer(`the llvm build of ${src} failed: ${built.out.trim().split('\n').slice(-3).join(' | ')}`);

// The runtime object the build just used: the backend rewrites it into its cache on every build, so
// the newest one is the one this program was linked against.
function newestFile(dirs, name) {
  let best = null;
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const sub of readdirSync(d)) {
      const p = join(d, sub, name);
      try { const st = statSync(p); if (!best || st.mtimeMs > best.t) best = { p, t: st.mtimeMs }; } catch { /* not here */ }
    }
  }
  return best ? best.p : null;
}
const rtDirs = [join(homedir(), '.cache/ruu/rt')];
if (process.env.RUU_CACHE_DIR) rtDirs.push(join(process.env.RUU_CACHE_DIR, 'rt'));
const rtObj = newestFile(rtDirs, 'ruu_rt.o');
if (!rtObj) cannotAnswer('no ruu_rt.o in the runtime cache after a successful build, so the ASan relink has no runtime to link');
const stbDirs = [join(homedir(), '.cache/ruu/vendor')];
if (process.env.RUU_CACHE_DIR) stbDirs.push(join(process.env.RUU_CACHE_DIR, 'vendor'));
const stbLib = newestFile(stbDirs, 'libstb-host.a');

// ---- step 2: inject the double free into the compiler's own IR -------------------------------
// Every runtime free entry point, at every site. A single site chosen by position is usually a free
// the selected shape never runs, which is how the first version of this tool reported a clean
// result for a program it had not made fail.
const FREE_CALL = /^([ \t]*)(call void @(?:ruu_rt_vec_free_deep|ruu_rt_vec_free|ruu_rt_free)\(ptr %[A-Za-z0-9_.]+\)[ \t]*)$/gm;
const ir = readFileSync(join(outDir, 'program.ll'), 'utf8');
const sites = [...ir.matchAll(FREE_CALL)];
if (!sites.length) {
  cannotAnswer(`the IR of ${src} has no runtime free call in it, so there is no free this tool can duplicate into a double free`);
}
const doctoredIr = ir.replace(FREE_CALL, '$1$2\n$1$2');
const after = [...doctoredIr.matchAll(FREE_CALL)].length;
if (after !== sites.length * 2) {
  cannotAnswer(`the injection produced ${after} free calls from ${sites.length} sites, which should be twice as many; refusing rather than reporting a verdict`);
}
const rootLine = '@ruu_fs_root_default = constant ptr null\n';
const withRoot = (s) => (s.includes('@ruu_fs_root_default') ? s : rootLine + s);
const cleanIrPath = join(work, 'program_clean.ll');
const doctoredIrPath = join(work, 'program_df.ll');
writeFileSync(cleanIrPath, withRoot(ir));
writeFileSync(doctoredIrPath, withRoot(doctoredIr));

const compileIr = (llPath, objPath) => run(zig, ['cc', '-O2', '-c', llPath, '-o', objPath], { cwd: work });
const cleanObj = join(work, 'program_clean.o');
const doctoredObj = join(work, 'program_df.o');
for (const [llPath, objPath] of [[cleanIrPath, cleanObj], [doctoredIrPath, doctoredObj]]) {
  const c = compileIr(llPath, objPath);
  // "overriding the module target triple" is expected: the emitted IR carries no triple on purpose.
  const bad = c.out.split('\n').filter((l) => /error/.test(l)).join(' | ');
  if (c.status !== 0) cannotAnswer(`zig cc could not compile the IR: ${bad || c.out.trim()}`);
}

// ---- step 3: link both with AddressSanitizer, and the doctored one again without it ----------
const linkAsan = (obj, exe) => run(cc, ['-fsanitize=address', '-g', obj, rtObj, ...(stbLib ? [stbLib] : []), '-lm', '-o', exe]);
const cleanExe = join(work, 'program_clean_asan');
const doctoredExe = join(work, 'program_df_asan');
const cleanLink = linkAsan(cleanObj, cleanExe);
const doctoredLink = linkAsan(doctoredObj, doctoredExe);
if (cleanLink.status !== 0) cannotAnswer(`gcc could not link the ASan build of the program: ${cleanLink.out.trim().split('\n').slice(-3).join(' | ')}`);
if (doctoredLink.status !== 0) cannotAnswer(`gcc could not link the ASan build of the doctored program: ${doctoredLink.out.trim().split('\n').slice(-3).join(' | ')}`);
// The same doctored object linked the ordinary way, as a second opinion on whether the duplicated
// free was reached at all. glibc only notices a double free in a tcache-sized chunk, so it firing
// proves the injection landed, and it staying quiet proves nothing either way.
const doctoredPlainExe = join(work, 'program_df_plain');
const doctoredPlainLink = run(zig, ['cc', '-pie', doctoredObj, rtObj, ...(stbLib ? [stbLib] : []), '-lm', '-o', doctoredPlainExe]);

// ---- step 4: run them all, with the normal build as the answer of record ---------------------
const env = { ...process.env, ASAN_OPTIONS: 'detect_leaks=0' };
const plain = run(join(outDir, 'program'), programArgs, { env });
const doctored = run(doctoredExe, programArgs, { env });
const clean = run(cleanExe, programArgs, { env });
const doctoredPlain = doctoredPlainLink.status === 0 ? run(doctoredPlainExe, programArgs, { env }) : { status: 0, out: '', stdout: '' };

const fired = doctored.status !== 0 && /double-free/i.test(doctored.out);
const glibcFired = doctoredPlain.status !== 0 && /double[- ]free/i.test(doctoredPlain.out);
const silent = clean.status === plain.status && clean.stdout === plain.stdout && !/AddressSanitizer/.test(clean.out);
if (json) console.log(JSON.stringify({ detector: `${cc} -fsanitize=address`, fired, glibcFired, silent, program: src, sites: sites.length, ms: Date.now() - started }, null, 2));

if (!fired && !glibcFired) {
  cannotAnswer(`neither AddressSanitizer nor glibc saw a double free in the doctored program, so the duplicated frees at ${sites.length} site(s) were never reached twice in this run: a shape that only allocates, or a run that exits before its frees, has nothing here to detect. Nothing is cleared by this run`);
}
if (!fired) {
  console.log('FAIL: glibc caught the double free this tool injected and AddressSanitizer did not, so the detector is blind where it matters.');
  console.log(`  doctored plain exit ${doctoredPlain.status ?? doctoredPlain.signal}: ${(doctoredPlain.out.match(/[^\n]*double[- ]free[^\n]*/i) || [''])[0].trim()}`);
  console.log(`  doctored ASan exit ${doctored.status}: ${doctored.out.trim().split('\n').slice(0, 4).join(' | ')}`);
  process.exit(1);
}
say(`fired: the doctored program exited ${doctored.status} with "${(doctored.out.match(/[^\n]*double-free[^\n]*/i) || [''])[0].trim()}"`);
if (!silent) {
  console.log('FAIL: the detector fired on, or changed, the untouched program, so it cannot be used to clear anything.');
  console.log(`  clean exit ${clean.status}, normal exit ${plain.status}`);
  console.log(`  clean stdout ${JSON.stringify(clean.stdout)}, normal stdout ${JSON.stringify(plain.stdout)}`);
  console.log(clean.out.trim().split('\n').slice(0, 6).join('\n'));
  process.exit(1);
}
say(`silent: the untouched program exited ${clean.status} with the same output as the normal build (${JSON.stringify(plain.stdout.trim())}) and no sanitizer report`);
say(`both directions proved in ${((Date.now() - started) / 1000).toFixed(1)} s on ${src} (${sites.length} free site${sites.length === 1 ? '' : 's'} duplicated)`);
