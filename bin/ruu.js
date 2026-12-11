#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Command line entry point. Every command listed in usage() really works; anything
// else exits non-zero instead of pretending.

import { readFileSync, writeSync, writeFileSync, mkdirSync, chmodSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, basename, relative } from 'node:path';
import { runTestsFile, loadFile, Trap, CheckFailed, MissingMain, setFsRoot, setNetAllow, setCaps, setProgramArgs, ProgramExit, pipeSink } from '../compiler/interpreter/interpreter.js';
import { runIrFile, compileFileToIr } from '../compiler/ir/run.js';
import { printIr } from '../compiler/ir/print.js';
import { LexError } from '../compiler/lexer/lexer.js';
import { ParseError } from '../compiler/parser/parser.js';
import { describeInternalError, installCrashHandlers, writeCrashReport, exitAfterDrain } from '../compiler/tools/internal-error.js';
import { getBackend, listBackends, BackendError } from '../compiler/backend/index.js';
import { SURFACE_BY_TARGET } from '../compiler/modules/loader.js';
import { PackageError, renderPackageError } from '../compiler/package/errors.js';
import { addDependency, findProjectRoot, importChecker, prepareEntry, removeDependency, relock, verifyProject, renderTree } from '../compiler/package/project.js';
import { cacheList, cacheVerify, cacheClean } from '../compiler/package/cache.js';
import { renderDiagnostic } from '../compiler/semantic/snippet.js';
import { pipeGone } from '../compiler/backend/pipe_gone.js';

// Downstream readers may deliberately stop early (head, tail -0).
process.stdout._handle?.setBlocking?.(true);process.stderr._handle?.setBlocking?.(true);
// A reader that closed the pipe is normal termination, and it is the same termination a
// native program gets from SIGPIPE: stop with 128+13 and say nothing. stderr is not the
// program's output, so a closed stderr is ignored and the run continues. Which errors count as a
// closed reader is decided in one place, compiler/backend/pipe_gone.js.
const pipeError = (fd) => (error) => { if(pipeGone(error)){ if(fd===1)process.exit(141); return; } throw error; };
process.stdout.on('error',pipeError(1));process.stderr.on('error',pipeError(2));
// pipeError is curried - it hands back the handler for one fd - so the handler has to be called
// with the error. Calling pipeError(error) built a handler whose fd was the error object, returned
// it and threw it away: the catch consumed the exception, the bytes were dropped, a closed reader
// produced no 141, and a real write failure was reported as success.
function forward(fd,data){try{writeSync(fd,data);}catch(error){pipeError(fd)(error);}}

// Run user code on a measured 64 MiB worker stack, not Node's small default stack.
const { isMainThread, Worker } = await import('node:worker_threads');
if (isMainThread && process.argv[2] === 'lsp') {
  // The language server talks over this process's own stdin and stdout, so it does not get a worker.
  const { runServer } = await import('../compiler/lsp/server.js');
  runServer();
  await new Promise(() => {});
}
// The file being processed, for a crash report. The subcommand is not a file, and neither is a
// flag, so the first argument that is neither is the one the user was compiling.
const VERBS = new Set(['check', 'run', 'test', 'build', 'add', 'remove', 'lock', 'verify', 'tree', 'cache', 'backends', 'fmt', 'audit', 'clean', 'lsp', 'site', 'keygen']);
function fileArg() {
  return process.argv.slice(2).find((a) => !a.startsWith('-') && !VERBS.has(a)) ?? null;
}
if (isMainThread) {
  // A throw or an unawaited rejection in this thread has nothing above it: without this, a failure
  // before the worker exists leaves a bare Node stack and no report.
  installCrashHandlers(fileArg, 'main');
  // Node's default old-space cap (about 1 GiB) is far below what a legal program needs: the
  // interpreter keeps every live local of every call in memory, and the language allows 10000
  // nested calls. Allow 80% of physical memory (at least the default, at most 16 GiB);
  // RUU_HEAP_MB overrides it.
  const osMb = Math.floor((await import('node:os')).totalmem() / 1048576);
  const envMb = Number(process.env.RUU_HEAP_MB);
  const heapMb = envMb > 0 ? Math.floor(envMb) : Math.min(16384, Math.max(2048, Math.floor(osMb * 0.8)));
  const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), resourceLimits: { stackSizeMb: 64, maxOldGenerationSizeMb: heapMb }, stdout: true, stderr: true });
  worker.stdout.on('data', data => forward(1, data));
  worker.stderr.on('data', data => forward(2, data));
  worker.on('error', error => {
    if (error && error.code === 'ERR_WORKER_OUT_OF_MEMORY') {
      // Running out of memory is not a compiler bug, so this does not print the internal-error
      // sentence; it still leaves a report, because the stack and the arguments are what says which
      // allocation was refused.
      const report = writeCrashReport(error, fileArg(), { thread: 'worker', note: 'the worker ran out of memory' });
      console.error(`ruu: the program ran out of memory (limit ${heapMb} MB). Set RUU_HEAP_MB to raise it.${report ? ` The stack and the arguments are in ${report}` : ''}`);
    } else {
      // A crash that reached the worker's own handler has already written its report from inside the
      // worker; one that killed the worker before it could gets written here, with the stack the
      // worker thread handed over. Both name a file, and RUU_DEBUG adds the stack to the terminal.
      // The file is the first argument that is neither a flag nor the subcommand itself.
      const lines = describeInternalError(error, fileArg(), !!process.env.RUU_DEBUG, { thread: 'worker' });
      for (const line of lines) console.error(line);
    }
    process.exitCode = 1;
  });
  const code = await new Promise(resolve => worker.on('exit', resolve));
  // The worker's exit code is not the whole answer: the error handler above records a failure in
  // process.exitCode, and process.exit(code) would throw that away and skip the drain. exitAfterDrain
  // exits with process.exitCode ?? code, so a recorded failure wins over a 0 read from the worker.
  await exitAfterDrain(code);
}

const argv = process.argv.slice(2);

// Everything after a bare `--` belongs to the program being run: os::args() returns it, and
// none of it is read as a flag or a file name here.
const dashdash = argv.indexOf('--');
const programArgs = dashdash >= 0 ? argv.splice(dashdash).slice(1) : [];

// `-o <dir>` and `-o=<dir>` are the spelling a C compiler taught everyone; they are the same
// thing as `--out=<dir>`. Normalize them before the flags are split off, because a single-dash
// token used to fall into `rest`, where it was neither the command nor the file and so was
// dropped without a word: `ruu build p.ruu -o out` wrote to build/ and looked like it worked.
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a !== '-o' && !a.startsWith('-o=')) continue;
  const value = a === '-o' ? argv[i + 1] : a.slice(3);
  if (!value || value.startsWith('-')) {
    console.error('ruu: -o needs the directory to write to, as -o <dir> or -o=<dir>');
    process.exit(2);
  }
  argv.splice(i, a === '-o' ? 2 : 1, `--out=${value}`);
}

const flags = new Set(argv.filter((a) => a.startsWith('--') || a === '-v' || a === '-h'));
const rest = argv.filter((a) => !a.startsWith('--') && a !== '-v' && a !== '-h');
const [cmd, file] = rest;
// A throw from a callback, and a rejection nothing awaited, do not reach the try/catch around the
// command below; they end the process instead. Installed once the file is known, so the report can
// name it. The exit code matters more than the report: a build that failed this way must not exit 0.
installCrashHandlers(() => file ?? null, 'worker');

// Anything still starting with a dash is an option this CLI does not have. Saying so is the
// difference between a typo and a silent wrong answer.
const stray = rest.find((a) => a.startsWith('-'));
if (stray) {
  console.error(`ruu: unknown option ${stray}`);
  console.error('       flags are written --name=<value>; see `ruu` for the list');
  process.exit(2);
}

// A positional word that the command does not use used to be dropped in silence: `ruu run p.ruu
// 24 60` ran p.ruu's defaults, `ruu build a.ruu b.ruu` built a.ruu and said nothing about b.ruu.
// That is the failure a parameterised program cannot show you, so every command that takes a
// fixed number of positional words calls this with that number (counting the command itself).
const noExtra = (used, hint) => {
  const extra = rest.slice(used);
  if (!extra.length) return;
  console.error(`ruu: ${extra.map((a) => `'${a}'`).join(' ')} would be dropped: ${hint}`);
  process.exit(2);
};

// A misspelled flag is just as silent: `--alllow=fs.read` grants nothing and tells no one.
// One table, one parser. The usage text, the three checks below and tests/cli_flags.test.js all read
// this list, so a flag cannot be documented in one place and refused in another. That drift is what
// hid --allow-backup, --large-heap and --soft-input from the command line for three releases: the
// usage line offered them and the parser answered "unknown option".
const FLAGS = {
  // a switch: no value, and `--name=<anything>` is refused
  switch: ['-v', '-h', '--help', '--wasm', '--version', '--emit-ir', '--lto', '--check', '--quiet',
    '--deps-only', '--fs-open', '--include-dependencies', '--android-gfx', '--no-fullscreen',
    '--report-gate', '--full-bleed', '--force', '--warn', '--allow-backup', '--no-allow-backup', '--large-heap'],
  // a value flag: written `--name=<value>`, and a bare `--name` is refused by name
  value: ['--backend', '--out', '--mode', '--target', '--jni-class', '--link', '--advisories', '--allow',
    '--fs-root', '--cap', '--net-allow', '--module-root', '--registry', '--rev', '--name', '--port',
    '--package', '--icon', '--permission', '--type', '--keystore', '--key-alias', '--keystore-pass-file',
    '--version-code', '--version-name', '--cn', '--alias', '--test-steps', '--test-timeout-ms',
    '--links', '--queries', '--soft-input'],
  // exact spellings that carry their value in the flag itself
  literal: ['--emit-ir=raw'],
};
const SWITCH_FLAGS = new Set(FLAGS.switch);
const VALUE_FLAGS = new Set(FLAGS.value);
const KNOWN_FLAGS = new Set([...FLAGS.switch, ...FLAGS.value, ...FLAGS.literal]);
for (const f of flags) {
  if (FLAGS.literal.includes(f)) continue;
  const eq = f.indexOf('=');
  const name = eq < 0 ? f : f.slice(0, eq);
  if (!KNOWN_FLAGS.has(name) && !KNOWN_FLAGS.has(f)) {
    console.error(`ruu: unknown option ${name}`);
    console.error('       flags are written --name=<value>; see `ruu` for the list');
    process.exit(2);
  }
  // A value flag written with a space (`--net-allow example.com`) parses as a bare switch plus a
  // stray positional: the value is silently dropped and the program runs with no grant at all, so
  // the space form and the empty form are refused by name instead of ignored.
  // `--allow=` with nothing after it is not an empty value: it is the deny-all grant, and the
  // capability tests run on it. Every other value flag needs something after the `=`.
  if (VALUE_FLAGS.has(name) && (eq < 0 || (eq === f.length - 1 && name !== '--allow'))) {
    console.error(`ruu: ${name} needs a value, as ${name}=<value>`);
    process.exit(2);
  }
  if (SWITCH_FLAGS.has(name) && eq >= 0) {
    console.error(`ruu: ${name} takes no value`);
    process.exit(2);
  }
}

// The version and the build id are read from the package.json that sits next to this file, so the tarball and
// the CLI cannot drift apart. It resolves through import.meta.url, which survives `npm i -g`
// and a symlink in the prefix's bin/; a cwd-relative read would not.
const PKG = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  } catch {
    return {};
  }
})();
const VERSION = PKG.buildId || 'unknown';
const RELEASE = PKG.version || 'unknown';

// `--name=value` flags. Everything else is a bare switch.
function flagValue(name) {
  const hit = argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : null;
}

// --net-allow=host[,host]: the only hosts net:: may reach. Only flags before a bare `--` count, so
// the program's own arguments can never grant network access.
function netAllowList() {
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const out = [];
  for (const a of own) if (a.startsWith('--net-allow=')) for (const h of a.slice(12).split(',')) if (h.trim()) out.push(h.trim().toLowerCase());
  return out;
}

// --links=scheme://host[,scheme://host] and --queries=pkg[,pkg]: repeatable lists for the Android
// manifest (deep links and the packages the app may look up). Only flags before a bare `--` count.
function listFlags(name) {
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const out = [];
  for (const a of own) if (a.startsWith(name + '=')) for (const v of a.slice(name.length + 1).split(',')) if (v.trim()) out.push(v.trim());
  return out;
}

// --cap=env[,args,spawn]: what os:: may read, and whether process:: may start a child. Default is
// none: os::env, os::args and process::run/process::spawn trap with os::denied / process::denied.
// It applies to check, run, test and native builds; an Android build refuses it by name, because an
// app has no command line and no process:: to gate (see the build android branch).
// Like --net-allow, only flags before a bare `--` count, so a program argument never grants one.
const CAPS = ['env', 'args', 'spawn'];
function capList() {
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const out = [];
  for (const a of own) {
    if (!a.startsWith('--cap=')) continue;
    for (const c of a.slice(6).split(',')) {
      const n = c.trim();
      if (!n) continue;
      if (!CAPS.includes(n)) { console.error(`error: unknown capability '${n}' in --cap (known: ${CAPS.join(', ')})`); process.exit(2); }
      if (!out.includes(n)) out.push(n);
    }
  }
  return out;
}

function usage() {
  console.error(`usage: ruu <check|run|test|build|add|remove|lock|verify|tree|cache|backends|fmt|audit|clean|lsp|site|keygen> <file.ruu> [flags]
  check   type check and ownership check; prints diagnostics
  run     check, lower to IR, optimize, then interpret
  test    run every fn test_*() in the program
  build   compile to a backend's artifact (default: js) and write it to --out=<dir>
  add     add a dependency, vendor it into deps/, and write ruu.json and ruu.lock
  remove  remove a direct dependency and re-resolve the graph
  lock    re-resolve every dependency and rewrite ruu.lock, printing what changed
  verify  check deps/ against ruu.json and ruu.lock (no network, no writes)
  tree    print the locked dependency graph
  cache   the package cache: ruu cache list | verify | clean
  backends list the backends, what they produce and whether they can run here
  lsp     language server on stdin/stdout (diagnostics, hover, go to definition)
  fmt     rewrite the file (or --check to only report) in canonical style
  audit   run the security and ownership checks and report findings
  clean   remove build artifacts (build/)
  site    build or serve a static site from a Ruu project (site build <dir>, site serve <dir>)
  keygen  write an Android signing key and print its cert sha256 (ruu keygen --out=<path> --alias=<name>)

flags: --emit-ir  print the optimized IR,  --emit-ir=raw  print it before optimization,
       --backend=<id>  (build) which backend (ruu build android takes llvm, which is what it builds),  --out=<dir>  (build) where to write,  -o <dir> is the same,
       --warn  print the checker's warnings (an unused binding, a value thrown away) instead of holding them back
       --mode=<m>  (build, llvm) debug, release (default), audit or hardened (wasm: debug keeps the debug info and function names, any other mode strips them); ruu build android is always release and refuses --mode=<m>: --type=<type> says what the artifact is
       --lto  (build, llvm) link-time optimization; ruu build android refuses it (not supported for Android yet)
       --target=<t>  (build, llvm/wasm) host (default), aarch64-linux-android, x86_64-linux-android, x86_64-windows, aarch64-linux, armv7-linux, x86_64-linux; ruu build android takes the two android targets (it ships both ABIs) and refuses any other
       --jni-class=<a.b.C>  (llvm, --target=aarch64-linux-android) JNI class; ruu build android refuses it, the wrapper's class is fixed
       --check  (fmt) report instead of writing,  --quiet  (clean) print nothing
       --deps-only  (audit) only the dependency audit,  --advisories=<file>  (audit) local advisory list (also ruu-advisories.json in the project)
       --allow=<cap,cap>  (check, run, test, build) the only std capabilities any package may use; ruu.caps.json grants per package
       --fs-root=<dir>  let fs:: reach this directory (default: the working directory, for run, test and a built artifact alike); an Android build refuses it, the app's sandbox is the boundary
       --fs-root=program  the program's own directory, the old default for run and test
       --fs-open  let fs:: reach the whole filesystem; an Android build refuses it for the same reason
       --module-root=<dir>  (check, run, test, build) a directory imports also resolve in, for a program built straight from a file with no ruu.json (repeatable; ruu.json "modules" does the same for a project)
       --cap=<env[,args]>  (check, run, test, native builds) let os::env / os::args work (default: none, they trap with os::denied); an Android build refuses it
       --cap=spawn         (check, run, test, native builds) let process::run / process::spawn start a child (default: none, process::denied); an Android build refuses it
       --net-allow=<host[,host]>  let net:: reach these hosts, by exact name (default: none; http only)
       -- <args>  (run, test) everything after a bare -- is the program's os::args()
       --registry=<url>  (add) registry for <name>@<version> sources,
       --rev=<rev>  (add) exact revision for a git source,
       --name=<name>  (add) the dependency name, when the source does not carry one

Tests: --include-dependencies includes dependency package tests (off by default).
       --test-steps=<n> caps each test (default 1000000 steps).
       --test-timeout-ms=<n> adds a per-test time cap (default 5000 ms).
A program inside a package (a directory with a ruu.json) resolves imports through
packages vendored into deps/. See docs/PACKAGES.md.

Created by Mohamed Ashraf - https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang`);
  process.exit(2);
}

// Diagnostics render with the source line and a caret; the head line keeps the
// file:line:col: severity[code]: message shape it has always had.
const srcCache = new Map();
function srcOf(p) {
  if (!srcCache.has(p)) { try { srcCache.set(p, readFileSync(p, 'utf8')); } catch { srcCache.set(p, null); } }
  return srcCache.get(p);
}
function render(file, d) {
  const f = d.file ?? file;
  return renderDiagnostic(f, srcOf(f), d);
}

function fail(file, e) {
  if(pipeGone(e))process.exit(141);
  if (e instanceof PackageError) {
    console.error(renderPackageError(e));
  } else if (e instanceof CheckFailed) {
    for (const d of e.diagnostics) console.error(render(file, d));
  } else if (e instanceof LexError || e instanceof ParseError) {
    console.error(renderDiagnostic(file, srcOf(file), { line: e.line, col: e.col, code: e.code, severity: 'error', message: e.message }));
  } else if (e instanceof Trap) {
    console.error(`${e.file ? relative(dirname(resolve(file)), resolve(e.file)).replace(/\\/g, '/') : basename(file)}:${e.line}:${e.col}: runtime error ${e.message}`);
  } else if (e instanceof MissingMain) {
    // The program is fine as a library; it just has nothing to start at. Say so, with the
    // file, instead of reporting a compiler bug.
    console.error(`${file}: error[E-MAIN]: ${e.message}`);
    console.error('  a program needs fn main() before it can be run or built');
  } else if (e instanceof BackendError) {
    const where = e.line ? `${e.line}:${e.col}: ` : '';
    console.error(`${file}:${where}error[E-BACKEND]: ${e.message}`);
  } else if (e?.code === 'E-REFUSED') {
    // A tool refusing to act on this target is a normal answer about the target, not a crash in
    // the compiler. One line, the same exit code a diagnostic gets, and no crash report.
    console.error(`ruu: ${e.message}`);
  } else if (e && ['ENOENT', 'EISDIR', 'EACCES'].includes(e.code)) {
    // The same branch catches a failed read and a failed write, so name the actual problem
    // instead of calling every one of them a read.
    const what = { ENOENT: 'cannot read file', EISDIR: 'is a directory', EACCES: 'permission denied' }[e.code];
    console.error(`${file}: ${what}: ${e.message}`);
  } else {
    for (const l of describeInternalError(e, file, !!process.env.RUU_DEBUG)) console.error(l);
  }
  process.exit(1);
}

if (flags.has('--version') || flags.has('-v')) {
  console.log(`ruu ${RELEASE} (build ${VERSION})`);
  await exitAfterDrain(0);
}

if (!cmd) usage();

// Build-only flags are rejected everywhere else rather than ignored. `ruu run` interprets the
// optimized IR and never touches a backend, so `run --backend=llvm` used to print the
// interpreter's answer while looking like a backend test. That silent ignore produced a whole
// day of false "verified on all four backends" claims; a flag that cannot take effect is an
// error, not a no-op.
if (cmd !== 'build' && cmd !== 'backends' && cmd !== 'site' && cmd !== 'keygen') {
  for (const name of ['--backend', '--target', '--jni-class', '--out', '--link']) {
    if (flagValue(name) !== null) {
      console.error(name === '--out'
        ? `ruu ${cmd}: --out (and -o) applies to build only. \`ruu ${cmd}\` writes no files; to get an artifact use \`ruu build <file.ruu> --out=<dir>\`.`
        : `ruu ${cmd}: ${name} applies to build only. \`ruu run\` interprets the optimized IR; to exercise a backend use \`ruu build ${name}=<value>\` and execute the artifact it writes.`);
      process.exit(2);
    }
  }
}

// fs:: is confined to one directory unless told otherwise, so a program you downloaded cannot
// read or write outside the place you ran it from. That directory is the working directory, which
// is what a built artifact uses and what every language the user already knows uses, so a relative
// path means the same thing in `ruu run` and in the binary it becomes. `--fs-root=program` asks
// for the old behaviour (the program's own directory), and `--fs-open` lifts the confinement.
if (file && (cmd === 'run' || cmd === 'test')) {
  setNetAllow(netAllowList());
  setCaps(capList());
  const rootFlag = flagValue('--fs-root');
  if (flags.has('--fs-open')) setFsRoot(null);
  else if (rootFlag === 'program') setFsRoot(dirname(resolve(file)));
  else setFsRoot(resolve(process.env.RUU_FS_ROOT || rootFlag || process.cwd()));
}

if (programArgs.length && !(file && (cmd === 'run' || cmd === 'test'))) {
  console.error(`ruu: arguments after -- go to the program, so they only make sense with \`ruu run <file.ruu> -- ...\`${cmd === 'build' ? '; a built program takes its arguments when you run it' : ''}`);
  process.exit(2);
}
// A bare word that is neither the command nor the file used to be dropped without a word:
// `ruu run p.ruu 24 60` ran p.ruu's defaults and looked parameterised, and a measurement repeated
// with different numbers came back identical. Nothing else in this CLI is allowed to be silent
// about a word it does not use, so this is an error that names the `--` that works.
if (cmd === 'run' || cmd === 'test') {
  noExtra(2, `arguments for the program go after a bare --, as in \`ruu ${cmd} ${file} -- <arg> ...\``);
}
if (file && (cmd === 'run' || cmd === 'test')) setProgramArgs(programArgs);

// Imports resolve through deps/ when the entry file sits inside a package with a ruu.json.
// Without one this returns nothing and the compiler behaves exactly as it did before.
// `--module-root=<dir>` declares a module root for one build, the same thing a ruu.json
// "modules" entry does for a project. Repeatable. Without it, a program built straight
// from a file (a test, a one-off) has no way to say where its modules live.
function moduleRootFlags() {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--module-root' || a.startsWith('--module-root=')) {
      const v = a === '--module-root' ? argv[++i] : a.slice('--module-root='.length);
      if (!v) { console.error('ruu: --module-root needs a directory, as --module-root=<dir>'); process.exit(2); }
      out.push(resolve(v));
    }
  }
  return out;
}

// What this invocation compiles for: a module may ship gfx.llvm.ruu, gfx.wasm.ruu,
// gfx.canvas.ruu and a portable gfx.ruu, and the loader reads the file for this build.
// `run`, `check` and `test` execute in the interpreter, so that is their backend; `build`
// defaults to js, as the build path does. --target=html draws on a canvas.
function variantFor() {
  const backend = flagValue('--backend') ?? (cmd === 'build' ? 'js' : 'interpreted');
  const target = flagValue('--target');
  return { backend, surface: SURFACE_BY_TARGET[target] ?? null };
}

async function projectFor(file) {
  const variant = variantFor();
  const p = await prepareEntry(file);
  if (!p) return { moduleRoots: moduleRootFlags(), ...variant };
  for (const note of p.notes) console.error(`ruu: ${note}`);
  return { roots: p.roots, moduleRoots: [...(p.moduleRoots ?? []), ...moduleRootFlags()], checkImport: importChecker(p.manifest, p.lock, join(p.projectDir, 'deps')), ...variant };
}

// Capability gate (docs/CAPABILITIES.md): a package that names a std native it was not granted is
// an error before anything runs or builds. Opt-in: with no ruu.caps.json and no --allow, nobody
// is restricted. Returns the error lines, or [].
async function capabilityErrors(file, modules) {
  if (flags.has('--allow')) { console.error('ruu: --allow needs a value, such as --allow=fs.read,io.stdout (--allow= grants nothing)'); process.exit(2); }
  const cap = await import('../compiler/capabilities/policy.js');
  const abs = resolve(file);
  const root = findProjectRoot(dirname(abs)) ?? dirname(abs);
  let policy;
  try {
    const raw = flagValue('--allow');
    policy = cap.loadPolicy(root, { allow: raw === null ? null : cap.parseAllow(raw) });
  } catch (e) {
    if (e instanceof cap.PolicyError) { console.error(`ruu: ${e.message}`); process.exit(2); }
    throw e;
  }
  return cap.checkCapabilities(modules, root, policy).map((v) =>
    `${relative(process.cwd(), v.file) || v.file}:${v.line}:${v.col}: error[E-C001]: ${v.pkg} uses ${v.native} and needs the '${v.cap}' capability, which it was not granted${policy.path ? ` (${relative(process.cwd(), policy.path)})` : ' (--allow)'}; grant it by adding "${v.cap}" to "${v.pkg === '(root program)' ? 'root' : v.pkg}" in ruu.caps.json, or pass --allow=${v.cap}`);
}

try {
  if (cmd === 'add') {
    if (!file) usage();
    const root = findProjectRoot(process.cwd());
    if (!root) {
      console.error('ruu add: no ruu.json here or in a parent directory');
      process.exit(1);
    }
    const added = await addDependency(root, file, {
      registry: flagValue('--registry'),
      rev: flagValue('--rev'),
      name: flagValue('--name'),
    });
    console.log(`added ${added.name}@${added.version} -> ${join('deps', added.name)}`);
    console.log(`wrote ruu.json and ruu.lock (${added.packages} package${added.packages === 1 ? '' : 's'} in the graph)`);
    await exitAfterDrain(0);
  }

  const needRoot = (what) => {
    const root = findProjectRoot(process.cwd());
    if (!root) { console.error(`ruu ${what}: no ruu.json here or in a parent directory`); process.exit(1); }
    return root;
  };

  if (cmd === 'remove') {
    if (!file) usage();
    const r = await removeDependency(needRoot(cmd), file);
    console.log(`removed ${r.name} (${r.packages} package${r.packages === 1 ? '' : 's'} in the graph)`);
    await exitAfterDrain(0);
  }

  if (cmd === 'lock') {
    const r = await relock(needRoot(cmd));
    for (const c of r.changes) console.log(c);
    console.log(`wrote ruu.lock (${r.packages} package${r.packages === 1 ? '' : 's'}${r.changes.length ? `, ${r.changes.length} change${r.changes.length === 1 ? '' : 's'}` : ', no changes'})`);
    await exitAfterDrain(0);
  }

  if (cmd === 'verify') {
    const r = verifyProject(needRoot(cmd));
    for (const p of r.problems) console.error(p);
    if (r.problems.length) { console.error(`ruu verify: ${r.problems.length} problem${r.problems.length === 1 ? '' : 's'}`); process.exit(1); }
    console.log(`ok: deps/ matches ruu.json and ruu.lock (${r.packages} package${r.packages === 1 ? '' : 's'})`);
    await exitAfterDrain(0);
  }

  if (cmd === 'tree') {
    console.log(renderTree(needRoot(cmd)));
    await exitAfterDrain(0);
  }

  if (cmd === 'cache') {
    if (file === 'list') {
      for (const e of cacheList()) console.log(`${e.key}  ${e.name ?? '?'}@${e.version ?? '?'}  ${e.bytes} bytes`);
      await exitAfterDrain(0);
    }
    if (file === 'verify') {
      const r = cacheVerify();
      console.log(`checked ${r.checked} cache entr${r.checked === 1 ? 'y' : 'ies'}${r.removed.length ? `, removed damaged: ${r.removed.join(', ')}` : ', all intact'}`);
      process.exit(r.removed.length ? 1 : 0);
    }
    if (file === 'clean') {
      const r = cacheClean();
      console.log(`removed ${r.removed} cache entr${r.removed === 1 ? 'y' : 'ies'} (${r.bytes} bytes)`);
      await exitAfterDrain(0);
    }
    console.error('usage: ruu cache <list|verify|clean>');
    process.exit(2);
  }

  if (cmd === 'check' || cmd === 'run' || cmd === 'test') {
    if (!file) usage();
    if (cmd === 'check') noExtra(2, '`ruu check <file.ruu>` reads one program');
    const ctx = await projectFor(file);
    const r = loadFile(file, { ...ctx, warnings: argv.includes('--warn') });
    for (const note of r.notes ?? []) console.error(`ruu: ${note}`);
    const errors = r.diagnostics.filter((d) => d.severity === 'error');
    const capErrors = await capabilityErrors(file, r.modules);
    if (cmd === 'check') {
      for (const d of r.diagnostics) console.error(render(file, d));
      for (const l of capErrors) console.error(l);
      process.exit(errors.length || capErrors.length ? 1 : 0);
    }
    if (capErrors.length) {
      for (const l of capErrors) console.error(l);
      process.exit(1);
    }
    if (errors.length) {
      for (const d of r.diagnostics) if (d.severity === 'error') console.error(render(file, d));
      process.exit(1);
    }
    if (cmd === 'test') {
      const positive = (flag, fallback) => {
        const raw = flagValue(flag);
        const value = raw === null ? fallback : Number(raw);
        // A flag given a value it cannot take is a usage error: say which flag and stop, the way
        // every other flag check here does, instead of throwing into the internal-error path.
        if (!Number.isSafeInteger(value) || value <= 0) { console.error(`error: ${flag} needs a positive integer`); process.exit(2); }
        return value;
      };
      let testSteps, testTimeoutMs;
      try {
        testSteps = positive('--test-steps', 1000000);
        testTimeoutMs = positive('--test-timeout-ms', 5000);
      } catch (e) {
        console.error(`ruu test: ${e.message}`);
        process.exit(2);
      }
      const results = runTestsFile(file, {
        out: pipeSink(1, s => writeSync(1, String(s) + '\n')), ...ctx,
        includeDependencies: flags.has('--include-dependencies'),
        testSteps,
        testTimeoutMs,
        onResult: t => writeSync(1, `${t.ok ? 'ok  ' : 'FAIL'} ${t.name}${t.ok ? '' : `  ${t.message}`}\n`),
      });
      const bad = results.filter((t) => !t.ok).length;
      console.log(`${results.length - bad} passed, ${bad} failed`);
      process.exit(bad ? 1 : 0);
    }
    if (flags.has('--emit-ir') || flags.has('--emit-ir=raw')) {
      const { unit, optimized } = compileFileToIr(file, { raw: flags.has('--emit-ir=raw'), ...ctx });
      console.log(printIr(flags.has('--emit-ir=raw') ? unit.program : optimized.program));
      if (flags.has('--emit-ir=raw')) await exitAfterDrain(0);
    }
    // The IR pipeline is what runs: lower, optimize, then interpret the result.
    //
    // Output goes out synchronously. `console.log` queues a write on a pipe and the
    // `process.exit(0)` below would drop whatever had not flushed yet: a 5000-line program
    // piped into anything lost most of its output and still exited 0. Writing to fd 1
    // directly has no queue to lose, and the exit is then only about the exit code.
    let main;
    try {
      main = await runIrFile(file, { out: pipeSink(1, (s) => writeSync(1, `${s}\n`)), ...ctx }).value;
    } catch (e) {
      if (e instanceof ProgramExit) process.exit(e.code);
      throw e;
    }
    // main may hand back an exit code (`-> int32`) or a Result (`-> Result<()>`), where an
    // Err is reported as `error: code: message` and exits 1.
    if (typeof main === 'bigint') process.exit(Number(main) & 255);
    if (main && main.$e === 'Result' && main.tag === 'Err') {
      const f = main.vals[0].f ?? main.vals[0];
      console.error(`error: ${f.code}: ${f.message}`);
      process.exit(1);
    }
    await exitAfterDrain(0);
  }

  if (cmd === 'site') {
    // `ruu site build <dir> [--out=<dir>]`: a Ruu project directory in, a static site out
    // (compiler/site/build.js).
    const [, sub, dirArg] = rest;
    noExtra(3, '`ruu site build <project-dir>` takes one directory');
    if ((sub !== 'build' && sub !== 'serve') || !dirArg) { console.error('usage: ruu site build <project-dir> [--out=<dir>]\n       ruu site serve <project-dir> [--port=N]'); process.exit(2); }
    if (sub === 'serve') {
      const { serveSite } = await import('../compiler/site/serve.js');
      const entryGuess = join(dirArg, 'src', 'main.ruu');
      const ctxFor = () => projectFor(existsSync(entryGuess) ? entryGuess : join(dirArg, 'main.ruu'));
      await serveSite(dirArg, { port: Number(flagValue('--port') ?? 8080), projectCtx: ctxFor });
      await new Promise(() => {}); // serve until killed
    }
    const { buildSite, SiteError } = await import('../compiler/site/build.js');
    try {
      const entryGuess = join(dirArg, 'src', 'main.ruu');
      const r = await buildSite(dirArg, { out: flagValue('--out'), wasm: process.argv.includes('--wasm'), projectCtx: await projectFor(existsSync(entryGuess) ? entryGuess : join(dirArg, 'main.ruu')), log: (m) => console.log(m) });
      for (const w of r.warnings) console.error(`warning: ${w}`);
      console.log(`site built: ${r.routes.length} route(s) [${r.routes.map((x) => x.route).join(' ')}] + 404.html, ${r.assets} asset file(s) -> ${r.outDir}`);
      await exitAfterDrain(0);
    } catch (e) {
      if (e instanceof SiteError) { console.error(`ruu site: ${e.message}`); process.exit(1); }
      throw e;
    }
  }

  if (cmd === 'keygen') {
    const { keygen, keystoreDefaultPath } = await import('../compiler/backend/apk/build_android.js');
    const out = flagValue('--out') ?? keystoreDefaultPath();
    let r;
    try {
      r = keygen({ out, alias: flagValue('--alias') ?? 'debug', cn: flagValue('--cn') ?? 'Ruu Debug', passFile: flagValue('--keystore-pass-file'), force: argv.includes('--force') });
    } catch (e) {
      console.error(`ruu keygen: ${e.message}`);
      process.exit(1);
    }
    console.log(`key written: ${r.out} (alias ${r.alias}, cert sha256 ${r.certSha256})`);
    await exitAfterDrain(0);
  }

  if (cmd === 'build' && file === 'android') {
    const appFile = rest[2];
    noExtra(3, '`ruu build android <app.ruu|project.zip>` builds one app');
    if (!appFile) { console.error('usage: ruu build android <app.ruu|project.zip> --package=<pkg> [--name=<label>] [--icon=<icon.png>] [--permission=<p> ...] [--type=debug-apk|release-apk|release-aab] [--keystore=<path>] [--key-alias=<a>] [--keystore-pass-file=<path>] [--no-fullscreen] [--report-gate] [--full-bleed] [--version-code=N] [--version-name=S] [--net-allow=host,...] [--links=scheme://host,...] [--queries=pkg,...] [--allow-backup|--no-allow-backup] [--large-heap] [--soft-input=<mode>] [--link=<lib>] [--out=<dir>]'); process.exit(2); }
    // Flags the parser accepts but an Android build cannot honour are refused by name instead of
    // ignored. A flag that cannot take effect is an error in this CLI (the build-only check above
    // says the same about `run --backend`), and "accepted and ignored" is worse than a refusal: the
    // person building cannot tell a grant from a no-op. Each entry says what the flag would have to
    // do and what to use instead.
    const deadOnAndroid = [
      ['--cap', 'an Android app has no command line, so os::args and os::env are always available to it, and process:: is not available for the Android target, so there is no capability left for --cap to grant. Drop it from an Android build; --allow=<cap,cap> is the flag that restricts what a package may use (docs/CAPABILITIES.md)'],
      ['--jni-class', `the wrapper's dex calls one fixed class (dev.ruu.app0.Program) and the library's JNI entry points are named after it, so a library built for another class would never be called. Drop it; --jni-class applies to a plain \`ruu build --backend=llvm --target=aarch64-linux-android\``],
      ['--fs-root', `an Android app's fs:: is already unconfined inside its own sandbox - the OS decides what the app can reach, not the build - so a root would not narrow it. Drop it; --fs-root applies to a native build`],
      ['--fs-open', `an Android app's fs:: is already open inside its own sandbox, so there is nothing to open. Drop it; --fs-open applies to a native build`],
    ];
    for (const [name, why] of deadOnAndroid) {
      const given = argv.find((a) => a === name || a.startsWith(`${name}=`));
      if (!given) continue;
      console.error(`ruu build android: ${name} does nothing for an Android build, so it is refused rather than ignored: ${why}.`);
      process.exit(2);
    }
    // --lto is refused for the other reason a flag can be: not because it means nothing here, but
    // because the backend cannot do it yet. It used to reach the backend, which threw after the app
    // had already been compiled ("--lto is not supported for the aarch64-linux-android target yet"),
    // so the person building paid for a compile to learn that the flag was never going to apply.
    if (flags.has('--lto')) {
      console.error('ruu build android: --lto is not supported for Android yet, so it is refused rather than ignored: the llvm backend rejects -flto for an android target, and an APK built with the flag would be the same APK built without it. Drop it; --lto applies to a native build.');
      process.exit(2);
    }
    // A value that cannot be honoured is refused too, but the value an Android build already uses is
    // accepted: refusing `--backend=llvm` because an Android build is an llvm build would be pedantry,
    // and ignoring `--backend=js` would be the defect.
    const flagOf = (name) => {
      const a = argv.find((x) => x === name || x.startsWith(`${name}=`));
      return a === undefined ? undefined : (a === name ? '' : a.slice(name.length + 1));
    };
    const refuseValue = (flag, why) => {
      console.error(`ruu build android: ${flag} cannot take effect on an Android build, so it is refused rather than ignored: ${why}.`);
      process.exit(2);
    };
    const ANDROID_TARGETS = ['aarch64-linux-android', 'x86_64-linux-android'];
    const backendFlag = flagOf('--backend');
    if (backendFlag !== undefined && backendFlag !== 'llvm') {
      refuseValue(`--backend=${backendFlag}`, `an Android app is an llvm build - the .so is compiled by llvm and packaged with the wrapper - so this build is already the one you asked for. Drop it; --backend applies to \`ruu build <file.ruu>\``);
    }
    const targetFlag = flagOf('--target');
    if (targetFlag !== undefined && !ANDROID_TARGETS.includes(targetFlag)) {
      refuseValue(`--target=${targetFlag}`, `an Android build packages the two ABIs it ships (${ANDROID_TARGETS.join(', ')}) and nothing else, so a different target would change nothing in the APK. Drop it; --target applies to a plain \`ruu build --backend=llvm\``);
    }
    const modeFlag = flagOf('--mode');
    if (modeFlag !== undefined && modeFlag !== 'release') {
      refuseValue(`--mode=${modeFlag}`, 'an Android build is always a release build, and --type is the flag that decides what the artifact is: --type=debug-apk (debuggable, for adb shell run-as), --type=release-apk, or --type=release-aab. Use --type');
    }
    // Compiler output controls, not target facts: these travel into the build unchanged.
    const emitIrFlag = flags.has('--emit-ir=raw') ? 'raw' : (flags.has('--emit-ir') ? 'optimized' : undefined);
    // The usage line documents one flag list for both input forms, and a flag means the same thing
    // in both: it wins over the manifest the input carries. The zip route used to take only the
    // flags its manifest does not have and drop the rest without a word, so `--name=Flagged` on a
    // zip built an app called whatever the zip's ruu.json said. A documented flag that is silently
    // ignored is the same failure as a word the CLI throws away.
    const cliPerms = argv.filter((a) => a.startsWith('--permission=')).map((a) => a.slice(13));
    if (appFile.endsWith('.zip')) {
      const { buildProjectZip } = await import('../compiler/backend/apk/project.js');
      const { builtLine } = await import('../compiler/backend/apk/build_android.js');
      try {
        const r = await buildProjectZip({
          zipPath: appFile, type: flagValue('--type'), outDir: flagValue('--out') ?? 'build',
          pkg: flagValue('--package'), label: flagValue('--name'), iconPath: flagValue('--icon'),
          permissions: cliPerms,
          versionCode: flagValue('--version-code') ? Number(flagValue('--version-code')) : undefined,
          versionName: flagValue('--version-name'),
          fullscreen: argv.includes('--no-fullscreen') ? false : undefined,
          allowBackup: argv.includes('--allow-backup') ? true : (argv.includes('--no-allow-backup') ? false : undefined),
          largeHeap: argv.includes('--large-heap') ? true : undefined,
          windowSoftInputMode: flagValue('--soft-input'),
          keystorePath: flagValue('--keystore'), keyAlias: flagValue('--key-alias'), passFile: flagValue('--keystore-pass-file'),
          warn: argv.includes('--warn'), emitIr: emitIrFlag,
          links: listFlags('--links'), queries: listFlags('--queries'),
          compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, netAllow: netAllowList(), link: argv.filter((a) => a.startsWith('--link=')).map((a) => a.slice(7)), gate: argv.includes('--report-gate'), fullBleed: argv.includes('--full-bleed'), log: (m) => console.log(m),
        });
        // writeSync, not console.log: process.exit() does not wait for a piped stdout to flush, so
        // the two lines that name the artifact - the whole point of a build - were the first to be
        // lost when the command ran with its output captured. A build that writes an APK and does
        // not say where is an answer nobody can use. The word comes from builtLine, so a bundle says
        // aab: a --type=release-aab build used to announce "apk built: <path>.aab". --emit-ir=raw
        // writes no artifact, so it prints the IR and stops rather than naming a file it did not write.
        if (!r.irOnly) writeSync(1, builtLine(r));
        await exitAfterDrain(0);
      } catch (e) { console.error(`ruu build android: ${e.message}`); process.exit(1); }
    }
    const { buildAndroid, builtLine } = await import('../compiler/backend/apk/build_android.js');
    let perms = [...cliPerms];
    try {
      // A ruu.json beside the entry file is the app's manifest; a flag on the command line wins over it.
      let bm = null;
      const besidePath = join(dirname(resolve(appFile)), 'ruu.json');
      if (existsSync(besidePath)) {
        const { parseBesideManifest } = await import('../compiler/backend/apk/project.js');
        bm = parseBesideManifest(readFileSync(besidePath, 'utf8'), basename(appFile).replace(/\.ruu$/, ''));
        console.log(`using ${relative(process.cwd(), besidePath) || 'ruu.json'} beside ${basename(appFile)} (command-line flags override it)`);
        perms = [...new Set([...(bm.permissions ?? []), ...perms])];
      }
      const bdir = dirname(resolve(appFile));
      const { androidBuildArgs } = await import('../compiler/backend/apk/build_android.js');
      const r = await buildAndroid(androidBuildArgs({
        appFile, pkg: flagValue('--package') ?? bm?.pkg ?? undefined,
        label: flagValue('--name') ?? (bm ? bm.label : undefined), iconPath: flagValue('--icon') ?? (bm?.icon ? join(bdir, bm.icon) : undefined), permissions: perms,
        versionCode: flagValue('--version-code') ? Number(flagValue('--version-code')) : bm?.versionCode,
        versionName: flagValue('--version-name') ?? bm?.versionName ?? undefined,
        orientation: bm?.orientation, minSdk: bm?.minSdk, targetSdk: bm?.targetSdk,
        type: flagValue('--type') ?? bm?.type ?? undefined, fullscreen: argv.includes('--no-fullscreen') ? false : (bm?.fullscreen ?? true), keystorePath: flagValue('--keystore') ?? (bm?.keystore ? join(bdir, bm.keystore) : undefined), keyAlias: flagValue('--key-alias') ?? bm?.keyAlias ?? undefined,
        passFile: flagValue('--keystore-pass-file') ?? (bm?.keystorePassFile ? join(bdir, bm.keystorePassFile) : undefined), outDir: flagValue('--out') ?? undefined,
        links: [...(bm?.links ?? []), ...listFlags('--links')], queries: [...(bm?.queries ?? []), ...listFlags('--queries')],
        // android:allowBackup and android:largeHeap are opt-in and android:windowSoftInputMode is a
        // value, so each flag only sets what it names; the manifest keeps the platform default otherwise.
        allowBackup: argv.includes('--allow-backup') ? true : (argv.includes('--no-allow-backup') ? false : bm?.allowBackup),
        largeHeap: argv.includes('--large-heap') ? true : bm?.largeHeap,
        windowSoftInputMode: flagValue('--soft-input') ?? bm?.windowSoftInputMode,
        // Components the project declares for itself; the wrapper's come from the channel scan.
        services: bm?.services, receivers: bm?.receivers,
        // The launch screen comes from ruu.json only: it is a declaration about the app, not a build
        // flag, and the image path is relative to the file that declares it.
        splash: bm?.splash ? { color: bm.splash.color, iconPath: bm.splash.icon ? join(bdir, bm.splash.icon) : null } : null,
        compileFileToIr, getBackend, projectFor, capabilityErrors, loadFile, capList, netAllow: netAllowList(), link: argv.filter((a) => a.startsWith('--link=')).map((a) => a.slice(7)), gate: argv.includes('--report-gate'), fullBleed: argv.includes('--full-bleed') || !!bm?.fullBleed, warn: argv.includes('--warn'), emitIr: emitIrFlag, log: (m) => console.log(m),
      }));
      // See the note above: a synchronous write before exit, or the lines are lost to the pipe, and
      // the word is builtLine's so an AAB is called an AAB. --emit-ir=raw writes no artifact, so it
      // prints the IR and stops.
      if (!r.irOnly) writeSync(1, builtLine(r));
      await exitAfterDrain(0);
    } catch (e) { console.error(`ruu build android: ${e.message}`); process.exit(1); }
  }

  if (cmd === 'backends') {
    for (const b of listBackends()) {
      const a = b.available();
      console.log(`${b.id.padEnd(12)} ${b.status.padEnd(18)} ${a.ok ? 'ready' : `unavailable: ${a.reason}`}`);
      console.log(`${' '.repeat(12)} target: ${b.target}`);
      console.log(`${' '.repeat(12)} ${b.summary}`);
    }
    await exitAfterDrain(0);
  }

  if (cmd === 'build') {
    noExtra(2, '`ruu build <file.ruu>` builds one program; a second one is not built by accident');
    if (!file) usage();
    const id = flagValue('--backend') ?? 'js';
    if (!listBackends().some((b) => b.id === id)) {
      console.error(`ruu build: unknown backend '${id}' (known backends: ${listBackends().map((b) => b.id).join(', ')})`);
      process.exit(2);
    }
    // --mode=debug|release|audit|hardened and --lto choose link and compile flags for the llvm
    // backend (compiler/backend/modes.js). Other backends have no such flags: they say so
    // instead of ignoring the request. audit mode is also a gate: it runs `ruu audit` first.
    const mode = flagValue('--mode') ?? undefined;
    const lto = flags.has('--lto');
    const modes = await import('../compiler/backend/modes.js');
    try { modes.checkMode(mode, lto); } catch (e) { console.error(`ruu build: ${e.message}`); process.exit(2); }
    const backend = getBackend(id);
    const avail = backend.available();
    if (!avail.ok) {
      console.error(`ruu build: backend '${id}' is not available here: ${avail.reason}`);
      process.exit(1);
    }
    const buildCtx = await projectFor(file);
    const preloaded = loadFile(file, { ...buildCtx, warnings: argv.includes('--warn') });
    for (const note of preloaded.notes ?? []) console.error(`ruu: ${note}`);
    const buildCaps = await capabilityErrors(file, preloaded.modules);
    if (buildCaps.length) { for (const l of buildCaps) console.error(l); process.exit(1); }
    const { optimized } = compileFileToIr(file, buildCtx);
    // A build produces something meant to run, so it needs an entry point. Without this the
    // js backend emitted `R.runMain(undefined)` and the artifact died with a ReferenceError
    // instead of saying what was missing.
    if (!optimized.env.fns.has('main')) throw new MissingMain();
    const target = flagValue('--target');
    const jniClass = flagValue('--jni-class');
    // Only an explicit root is baked in; otherwise the artifact confines fs:: to runtime cwd.
    const fsOpen = flags.has('--fs-open');
    const fsRoot = fsOpen || flagValue('--fs-root') === null ? undefined : resolve(flagValue('--fs-root'));
    if (mode === 'audit') {
      const { audit } = await import('../compiler/audit/audit.js');
      const bad = audit(file).filter((f) => f.severity === 'error' || f.severity === 'warning');
      if (bad.length) {
        for (const f of bad) console.error(`${f.file ?? file}:${f.line}:${f.col}: ${f.severity}[${f.code}]: ${f.message}`);
        console.error(`ruu build: --mode=audit refuses to build: ${bad.length} audit finding(s) at warning or error level`);
        process.exit(1);
      }
    }
    if ((mode || lto) && id !== 'llvm' && !(id === 'wasm' && !lto && (mode === 'debug' || mode === 'release'))) {
      console.error(`ruu build: note: --mode and --lto only change the llvm backend's flags; backend '${id}' ignores them${mode === 'audit' ? ' (the audit gate did run)' : ''}`);
    }
    const link = argv.filter((a) => a.startsWith('--link=')).map((a) => a.slice(7));
    if (link.some((l) => !l)) { console.error('ruu build: --link needs a path, as --link=<library.a>'); process.exit(2); }
    if (link.length && backend.id !== 'llvm') { console.error(`ruu build: --link applies to --backend=llvm only (the ${backend.id} backend cannot link C libraries)`); process.exit(2); }
    const artifact = backend.emit(optimized, { link, target, jniClass, androidGfx: flags.has('--android-gfx'), fsRoot, fsOpen, netAllow: netAllowList(), caps: capList(), mode, lto, title: basename(file).replace(/\.ruu$/, '') });
    const outDir = flagValue('--out') ?? 'build';
    for (const f of artifact.files) {
      const path = join(outDir, f.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.contents);
      if (f.mode) chmodSync(path, f.mode); // a native binary needs its executable bit
      console.log(`wrote ${path}`);
    }
    for (const w of artifact.warnings ?? []) console.error(`ruu: warning: ${w}`);
    if (artifact.note) console.log(artifact.note);
    if (artifact.entry && artifact.runHint !== false) console.log(`run it with: ${artifact.native ? '' : 'node '}${join(outDir, artifact.entry)}`);
    await exitAfterDrain(0);
  }

  if (cmd === 'fmt') {
    if (!file) usage();
    const { format } = await import('../compiler/format/formatter.js');
    // Read and format every input before writing any, so a bad path or syntax error
    // does not leave half a multi-file request rewritten.
    const prepared = [];
    for (const path of rest.slice(1)) {
      try {
        const src = readFileSync(path, 'utf8');
        prepared.push({path, src, out:format(src)});
      } catch (e) { fail(path, e); }
    }
    let dirty = false;
    for (const {path, src, out} of prepared) {
      if (out === src) continue;
      if (flags.has('--check')) { console.error(`${path}: not formatted`); dirty = true; }
      else writeFileSync(path, out);
    }
    process.exit(dirty ? 1 : 0);
  }

  if (cmd === 'audit') {
    if (!file) usage();
    const depsOnly = flags.has('--deps-only');
    const findings = [];
    // Inside a project (a ruu.json at or above the file) the dependencies are audited too.
    // Read-only: unlike run and build, this never writes a lock or vendors anything.
    const { auditDependencies, advisoryPaths, loadAdvisories } = await import('../compiler/audit/deps.js');
    const { readLock } = await import('../compiler/package/lock.js');
    const { readManifest } = await import('../compiler/package/manifest.js');
    const startAbs = resolve(file);
    const root = findProjectRoot(existsSync(startAbs) && statSync(startAbs).isDirectory() ? startAbs : dirname(startAbs));
    if (!depsOnly) {
      // Resolve imports through an existing lock and deps/ without creating either.
      let ctx = {};
      try {
        const lock = root ? readLock(root) : null;
        if (lock) ctx = {
          roots: Object.keys(lock.packages).sort().map((n) => ({ dir: join(root, 'deps', n), prefix: n, entry: lock.packages[n].entry })),
          checkImport: importChecker(readManifest(root), lock, join(root, 'deps')),
        };
      } catch { /* the dependency audit below reports an unreadable lock */ }
      const { audit } = await import('../compiler/audit/audit.js');
      findings.push(...audit(file, ctx));
    }
    let summary = null;
    if (root) {
      const adv = [];
      const advFiles = advisoryPaths(root, (flagValue('--advisories') ?? '').split(',').filter(Boolean));
      adv.push(...loadAdvisories(advFiles, findings));
      const r = auditDependencies(startAbs, { advisories: adv });
      findings.push(...r.findings);
      summary = { ...r.summary, advisoryFiles: advFiles };
    } else if (depsOnly) {
      console.error(`${file}: error[E-D000]: --deps-only needs a project (no ruu.json at or above it)`);
      process.exit(2);
    }
    for (const f of findings) console.error(`${f.file ?? file}:${f.line}:${f.col}: ${f.severity}[${f.code}]: ${f.message}`);
    const bad = findings.filter((f) => f.severity === 'error').length;
    console.log(`${findings.length} finding(s), ${bad} error(s)`);
    if (summary?.checked) console.log(`dependencies: ${summary.packages} locked package(s) checked against ${summary.lock ? 'ruu.lock' : 'no lock'}; advisories: ${summary.advisoryFiles.length ? summary.advisoryFiles.join(', ') + ` (${summary.advisories ?? 0} entries, local file, no network)` : 'none supplied (no advisory data was consulted)'}`);
    process.exit(bad ? 1 : 0);
  }

  if (cmd === 'clean') {
    const { clean } = await import('../compiler/tools/clean.js');
    const removed = clean(process.cwd());
    if (!flags.has('--quiet')) console.log(removed.length ? `removed ${removed.join(', ')}` : 'nothing to clean');
    await exitAfterDrain(0);
  }

  usage();
} catch (e) { fail(file, e); }
