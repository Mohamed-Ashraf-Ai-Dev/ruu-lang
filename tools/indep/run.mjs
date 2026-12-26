// Differential runner for generated Ruu programs.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
//   node tools/indep/run.mjs --seed 1 --count 50 [--backends js,llvm,wasm] [--timeout 15000]
//                            [--out DIR] [--only UNIT] [--units N] [--no-shrink] [--slow 90000]
//
//   node tools/indep/run.mjs --program FILE [--program FILE ...] [--backends js,llvm,wasm]
//
// --program puts a hand-written program through the same comparison a generated seed gets, with no
// model to compare against: the interpreter is the reference, every compiled backend is compared to
// it on stdout bytes, exit status and the trap, each backend runs twice, and a timeout is retried
// long before it is called a hang. It exists so that "do the backends agree about this program" is
// a command instead of a bespoke script. A divergence that tools/indep/known.mjs already tracks is
// reported as KNOWN and does not fail the run; one of those that stops reproducing is STALE-KNOWN
// and does.
//
// For every seed it generates a program whose answer the model computed (tools/indep/gen.mjs),
// then compares three things:
//
//   1. the model against the interpreter (`ruu run`), on stdout lines and exit status;
//   2. the model against each compiled backend, the same way;
//   3. each compiled backend against the interpreter, on stdout bytes, exit status and the
//      trap (message, line, column), exactly as conformance/run.js compares.
//
// A disagreement between backends is not automatically a bug on the compiled side, and a
// disagreement with the model is not automatically a bug in the compiler: the model is written
// from docs/REFERENCE.md and the finding records what the reference says, so the judgement can
// be made from the evidence instead of from which side ran.
//
// Every backend is run twice, so a program whose own output changes is `nondet` rather than a
// pass. A run that hits the timeout is retried with the long timeout: a program that finishes
// then is `slow` (reported with its time), not a `hang`.
//
// Exit status: 0 when every seed came back clean or REFUSED, 1 when any finding was recorded.

import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genProgram, assemble, UNIT_NAMES } from './gen.mjs';
import { KNOWN, knownByText, knownFor, staleKnown } from './known.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..', '..');
export const CLI = join(ROOT, 'bin', 'ruu.js');

export function sh(cmd, argv, opts = {}) {
  const started = Date.now();
  const r = spawnSync(cmd, argv, {
    encoding: 'buffer', timeout: opts.timeout ?? 30000, maxBuffer: 64 << 20, cwd: opts.cwd,
  });
  return {
    status: r.status, signal: r.signal, timedOut: r.error?.code === 'ETIMEDOUT',
    stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8'),
    error: r.error && r.error.code !== 'ETIMEDOUT' ? String(r.error.message) : null,
    ms: Date.now() - started,
  };
}

// A trap is `<file>:<line>:<col>: runtime error <message>` on stderr. The file part is not
// compared (backends print it differently); message, line and column are.
export function parseTrap(stderr) {
  const m = stderr.match(/^.*?:(\d+):(\d+): runtime error (.*)$/m);
  return m ? { line: Number(m[1]), col: Number(m[2]), message: m[3].trim() } : null;
}
export const isLocated = (stderr) => /:\d+:\d+: .*error\[/.test(stderr);
export const isBackendRefusal = (stderr) => /:\d+:\d+: error\[E-BACKEND\]/.test(stderr);

const linesOf = (buf) => {
  const s = buf.toString('utf8');
  if (s === '') return [];
  const ls = s.split('\n');
  if (ls[ls.length - 1] === '') ls.pop();
  return ls;
};

// A fresh working directory with the program in it as prog.ruu, the conformance cwd contract:
// every execution gets its own empty directory, so fs:: and relative paths see the same sandbox
// on every backend and no run sees another run's files.
function freshDir(programPath, root) {
  const d = mkdtempSync(join(root, 'wd-'));
  copyFileSync(programPath, join(d, 'prog.ruu'));
  return d;
}

export function runInterp(programPath, root, timeout) {
  const wd = freshDir(programPath, root);
  try {
    const r = sh(process.execPath, [CLI, 'run', '--cap=args,env', 'prog.ruu'], { cwd: wd, timeout });
    return { ...r, trap: parseTrap(r.stderr) };
  } finally { rmSync(wd, { recursive: true, force: true }); }
}

export function build(programPath, backend, root, timeout) {
  const wd = freshDir(programPath, root);
  const out = join(root, `out-${backend}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    const b = sh(process.execPath, [CLI, 'build', '--cap=args,env', 'prog.ruu', `--backend=${backend}`, `--out=${out}`], { cwd: wd, timeout });
    const runLine = b.stdout.toString('utf8').match(/^run it with: (.*)$/m);
    if (b.status !== 0 || !runLine) return { ok: false, build: b, out };
    const parts = runLine[1].trim().split(/\s+/);
    const cmd = parts[0] === 'node' ? process.execPath : resolve(wd, parts[0]);
    const argv = parts[0] === 'node' ? parts.slice(1).map((p) => resolve(wd, p)) : parts.slice(1);
    const runWd = mkdtempSync(join(root, 'run-'));
    try {
      const r = sh(cmd, argv, { cwd: runWd, timeout });
      // `out` is returned on success too, not only on failure. It was missing here, so a caller that
      // wanted the artefact fell back to dirname(cmd[0]) - which is the program's own directory for
      // llvm (right by luck) and /usr/bin for wasm, whose cmd is node. That made a wasm artefact
      // diff compare the host's bin directory and report UNCHANGED, a false witness.
      return { ok: true, build: b, out, run: { ...r, trap: parseTrap(r.stderr) }, cmd: [cmd, ...argv] };
    } finally { rmSync(runWd, { recursive: true, force: true }); }
  } finally { rmSync(wd, { recursive: true, force: true }); }
}

// Run an already-built artifact again, in a fresh directory: the determinism check must ask
// whether the program prints the same thing twice, not whether the build is reproducible.
export function rerun(cmd, root, timeout) {
  const wd = mkdtempSync(join(root, 'rerun-'));
  try {
    const r = sh(cmd[0], cmd.slice(1), { cwd: wd, timeout });
    return { ...r, trap: parseTrap(r.stderr) };
  } finally { rmSync(wd, { recursive: true, force: true }); }
}

export function check(programPath, timeout) {
  const wd = freshDir(programPath, ROOT);
  try {
    const r = sh(process.execPath, [CLI, 'check', 'prog.ruu'], { cwd: wd, timeout });
    return { ...r };
  } finally { rmSync(wd, { recursive: true, force: true }); }
}

// ---- comparison ----
export function firstDiffLine(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return { index: i, left: a[i] ?? null, right: b[i] ?? null };
  }
  return null;
}

// A build refusal is the third kind of termination, next to a clean exit and a trap: the backend
// declines to build the program and says why, carrying an error code. A fixture declares it as
// termination { kind: 'refused', code: 'E-BACKEND', backends: ['llvm', 'wasm'] }. On a listed
// backend the build must be refused carrying that code; on any other backend the ordinary
// lines/exit/trap expectation applies, so a refusal there is a finding too.
//
// A refusal the fixture does not declare is recorded in the REFUSED column and no assertion looks
// at it. That is the gap this kind exists to close: a program a backend cannot build is not a hang
// and not a clean exit, and without a declaration nothing says which of the two it was meant to be.
export function vsRefusal(expected, backend, outcome) {
  const t = expected && expected.termination;
  if (!t || t.kind !== 'refused') return null;
  if (!t.code) return { cls: 'undeclared-termination', detail: 'a refused termination must name the error code the refusal carries' };
  const listed = Array.isArray(t.backends) && t.backends.includes(backend);
  if (listed && outcome.built) {
    return { cls: 'model-refusal', detail: `${backend} was declared to refuse this program with ${t.code}, and it built it` };
  }
  if (!listed && !outcome.built) {
    return { cls: 'model-refusal', detail: `${backend} was not declared to refuse this program, and it refused the build: ${String(outcome.stderr ?? '').split('\n')[0]}` };
  }
  if (!listed) return null;
  const line = String(outcome.stderr ?? '').split('\n').find((l) => l.includes(t.code));
  if (!line) {
    return { cls: 'model-refusal', detail: `${backend} refused the build without ${t.code}: ${String(outcome.stderr ?? '').split('\n')[0]}` };
  }
  return null;
}

// Compare a run against the model's expectation. Returns null when they agree, else a detail.
export function vsModel(run, expected) {
  // A fixture that declares no expected termination is red, never clean. Defaulting here would make
  // "expects a clean exit" and "never thought about it" the same thing, and the second is an omission
  // that no value comparison can report.
  if (!expected.termination || !['clean', 'trap', 'refused'].includes(expected.termination.kind)) {
    return { cls: 'undeclared-termination', detail: 'this fixture declares no expected termination, so a clean exit would be assumed rather than asserted' };
  }
  const got = linesOf(run.stdout);
  if (expected.trap) {
    if (run.timedOut) return { cls: 'hang', detail: 'timed out, model expects a trap' };
    const t = run.trap;
    if (!t) return { cls: 'model-trap', detail: `model expects trap [${expected.trap.code}] ${expected.trap.message}, got no trap (exit ${run.status})` };
    const want = `[${expected.trap.code}] ${expected.trap.message}`;
    if (t.message !== want) return { cls: 'model-trap', detail: `trap message: model ${JSON.stringify(want)} got ${JSON.stringify(t.message)}` };
    if (run.status === 0) return { cls: 'model-exit', detail: 'trapped but exited 0' };
    if (JSON.stringify(got) !== JSON.stringify(expected.lines)) {
      const d = firstDiffLine(expected.lines, got);
      return { cls: 'model-stdout', detail: `output before the trap differs at line ${d.index + 1}: model ${JSON.stringify(d.left)} got ${JSON.stringify(d.right)}` };
    }
    return null;
  }
  if (run.timedOut) return { cls: 'hang', detail: 'timed out' };
  if (run.status !== expected.exit) return { cls: 'model-exit', detail: `exit: model ${expected.exit} got ${run.status}${run.trap ? ` (trap ${run.trap.message})` : ''}` };
  if (JSON.stringify(got) !== JSON.stringify(expected.lines)) {
    const d = firstDiffLine(expected.lines, got);
    if (d && d.right === null && got.length < expected.lines.length) {
      return { cls: 'model-stdout', detail: `silent loss: ${expected.lines.length - got.length} line(s) missing after line ${d.index} (exit ${run.status})` };
    }
    return { cls: 'model-stdout', detail: `line ${d ? d.index + 1 : '?'}: model ${JSON.stringify(d?.left)} got ${JSON.stringify(d?.right)}` };
  }
  return null;
}

// Compare a backend against the interpreter, on bytes, status and trap location.
export function vsRef(ref, got) {
  const d = [];
  if (!ref.stdout.equals(got.stdout)) {
    const a = linesOf(ref.stdout), b = linesOf(got.stdout);
    const f = firstDiffLine(a, b);
    d.push(f ? `stdout line ${f.index + 1}: interpreter ${JSON.stringify(f.left)} backend ${JSON.stringify(f.right)}`
      : `stdout differs in bytes only (${ref.stdout.length} vs ${got.stdout.length})`);
  }
  if (ref.status !== got.status || ref.signal !== got.signal) d.push(`exit: interpreter ${ref.status ?? ref.signal} backend ${got.status ?? got.signal}`);
  const f = (t) => (t ? `${t.line}:${t.col} ${t.message}` : 'no trap');
  if (JSON.stringify(ref.trap) !== JSON.stringify(got.trap)) {
    d.push(JSON.stringify(ref.trap) === JSON.stringify(got.trap) ? '' : `trap: interpreter ${f(ref.trap)} backend ${f(got.trap)}`);
  }
  return d.length ? d.join('; ') : null;
}

// ---- one program ----
//
// The comparison for a single program file: the model when there is one, the interpreter, and
// every compiled backend, on stdout bytes, exit status and the trap's message and position. Each
// backend is run twice, so a program whose own output changes is nondet rather than a pass, and a
// timeout is retried with the long timeout before it can be called a hang. A generated seed and a
// hand-written program get the same treatment; the only difference is that a hand-written program
// has no model to compare against, which is why expected is allowed to be null.
export function compareFile(file, opts, expected, unitNames) {
  const root = opts.root;
  const res = { units: unitNames ?? [], findings: [], refused: {}, slow: {}, file };

  const ck = check(file, opts.timeout);
  const wantRefusal = expected && expected.checkRefused ? expected.checkRefused : null;
  if (ck.status !== 0) {
    if (wantRefusal) {
      // THE UNIT DECLARES THE CODE, and the code is what is checked: "it refused" would be satisfied
      // by refusing for the wrong reason, which is the same defect as a test that passes on the
      // wrong error. A different code is a finding, not a pass and not an invalid corpus entry.
      const got = (String(ck.stderr).match(/error\[(E\d+)\]/) || [])[1] ?? null;
      if (got === wantRefusal.code) { res.checkRefused = wantRefusal.code; return res; }
      res.findings.push({ cls: 'check-refused-wrong-code',
        detail: `the unit declares a check refusal with ${wantRefusal.code}; the check refused with ${got ?? 'no code'}: ${String(ck.stderr).split('\n')[0]}` });
      return res;
    }
    if (ck.timedOut) res.findings.push({ cls: 'check-hang', detail: 'ruu check timed out' });
    else if (!isLocated(ck.stderr)) res.findings.push({ cls: 'check-crash', detail: ck.stderr.split('\n').slice(0, 4).join(' | ') });
    else res.findings.push({ cls: 'invalid', detail: ck.stderr.split('\n').slice(0, 2).join(' | ') });
    return res;
  }
  if (wantRefusal) {
    // A GUARD THAT STOPS FIRING IS WHAT NOBODY NOTICES: the program passed the check the unit says
    // must refuse it, so the guard either moved or was bypassed.
    res.findings.push({ cls: 'check-refused-missing',
      detail: `the unit declares a check refusal with ${wantRefusal.code} and the program PASSED the check, so the guard that was supposed to fire did not` });
    return res;
  }

  const ref = runInterp(file, root, opts.timeout);
  if (ref.timedOut) {
    const again = runInterp(file, root, opts.slow);
    if (again.timedOut) res.findings.push({ cls: 'hang', target: 'interpreter', detail: `still running after ${opts.slow} ms` });
    else { res.slow.interpreter = again.ms; res.ref = again; }
  }
  if (!res.ref) res.ref = ref;
  if (res.ref && !res.slow.interpreter && expected) {
    const d = vsModel(res.ref, expected);
    if (d) res.findings.push({ ...d, target: 'interpreter' });
  }

  for (const backend of opts.backends) {
    const b = build(file, backend, root, opts.timeout);
    if (!b.ok) {
      if (b.build.timedOut) {
        const again = build(file, backend, root, opts.slow);
        if (again.ok) { res.slow[backend] = again.run.ms; res.backends = { ...(res.backends ?? {}), [backend]: again }; }
        else res.findings.push({ cls: 'hang', target: backend, detail: `build still running after ${opts.slow} ms` });
        continue;
      }
      if (isBackendRefusal(b.build.stderr)) {
        res.refused[backend] = b.build.stderr.split('\n').find((l) => /E-BACKEND/.test(l))?.trim() ?? 'E-BACKEND';
        const d = vsRefusal(expected, backend, { built: false, stderr: b.build.stderr });
        if (d) res.findings.push({ ...d, target: backend });
        continue;
      }
      res.findings.push({ cls: 'build-failed', target: backend, detail: b.build.stderr.split('\n').slice(0, 3).join(' | ') });
      continue;
    }
    const builtDeclaredRefused = vsRefusal(expected, backend, { built: true });
    if (builtDeclaredRefused) res.findings.push({ ...builtDeclaredRefused, target: backend });
    let run = b.run;
    if (run.timedOut) {
      const again = build(file, backend, root, opts.slow);
      if (again.ok && !again.run.timedOut) { res.slow[backend] = again.run.ms; run = again.run; }
      else { res.findings.push({ cls: 'hang', target: backend, detail: `still running after ${opts.slow} ms` }); continue; }
    }
    res.backends = { ...(res.backends ?? {}), [backend]: run };
    // determinism: the same artifact run again must print the same bytes and exit the same way
    const againRun = rerun(b.cmd, root, opts.timeout);
    if (!againRun.timedOut) {
      if (!againRun.stdout.equals(run.stdout) || againRun.status !== run.status) {
        res.findings.push({ cls: 'nondet', target: backend, detail: `two runs of the same program differ: ${JSON.stringify(linesOf(run.stdout).slice(0, 3))} vs ${JSON.stringify(linesOf(againRun.stdout).slice(0, 3))}` });
      }
    }
    // the interpreter is checked the same way: two runs, same bytes
    const ref2 = runInterp(file, root, opts.timeout);
    if (!ref2.timedOut && (!ref2.stdout.equals(res.ref.stdout) || ref2.status !== res.ref.status)) {
      res.findings.push({ cls: 'nondet', target: 'interpreter', detail: `two runs of the same program differ: ${JSON.stringify(linesOf(res.ref.stdout).slice(0, 3))} vs ${JSON.stringify(linesOf(ref2.stdout).slice(0, 3))}` });
    }
    const vsm = expected ? vsModel(run, expected) : null;
    if (vsm) res.findings.push({ ...vsm, target: backend });
    const vsr = vsRef(res.ref, run);
    if (vsr) res.findings.push({ cls: 'diff', target: backend, detail: vsr });
  }

  return res;
}

// ---- one seed ----
export function runSeed(seed, opts) {
  const program = genProgram(seed, { only: opts.only, units: opts.units });
  const dir = join(opts.root, `s${seed}`);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'program.ruu');
  writeFileSync(file, program.source);
  const res = compareFile(file, opts, program.expected, program.units.map((u) => u.name));
  res.seed = seed;
  res.program = program;
  return res;
}

// ---- shrinking: drop units while the same finding survives ----
export function shrink(res, finding, opts) {
  if (res.units.length < 2) return { units: res.units, source: res.program.source };
  let units = res.program.units.slice();
  let best = { units, source: assemble(units) };
  const reproduces = (src) => {
    const dir = mkdtempSync(join(opts.root, 'shrink-'));
    const f = join(dir, 'program.ruu');
    writeFileSync(f, src);
    try {
      const ck = check(f, opts.timeout);
      if (ck.status !== 0) return false;
      if (finding.target === 'interpreter') {
        const r = runInterp(f, opts.root, opts.timeout);
        const d = vsModel(r, genProgram(res.seed, { only: opts.only, units: opts.units }).expected);
        return !!d && d.cls === finding.cls;
      }
      const b = build(f, finding.target, opts.root, opts.timeout);
      if (!b.ok) return finding.cls === 'build-failed';
      const d = vsModel(b.run, res.program.expected);
      if (d && d.cls === finding.cls) return true;
      if (finding.cls === 'diff') {
        const ref = runInterp(f, opts.root, opts.timeout);
        return !!vsRef(ref, b.run);
      }
      return false;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  for (let i = units.length - 1; i >= 0; i--) {
    const trial = units.filter((_, k) => k !== i);
    if (!trial.length) continue;
    const src = assemble(trial);
    if (reproduces(src)) { units = trial; best = { units, source: src }; }
  }
  return best;
}

// ---- main ----
function parseArgs(argv) {
  const a = { seed: 1, count: 10, backends: ['js', 'llvm', 'wasm'], timeout: 20000, slow: 90000, out: join(ROOT, 'indep-findings'), shrink: true, only: null, units: undefined, quiet: false, minPerUnit: 0, programs: [] };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    const next = () => argv[++i];
    if (v === '--seed') a.seed = Number(next());
    else if (v === '--count') a.count = Number(next());
    else if (v === '--backends') a.backends = next().split(',').filter(Boolean);
    else if (v === '--timeout') a.timeout = Number(next());
    else if (v === '--slow') a.slow = Number(next());
    else if (v === '--out') a.out = resolve(next());
    else if (v === '--only') a.only = next();
    else if (v === '--units') a.units = Number(next());
    else if (v === '--min-per-unit') a.minPerUnit = Number(next());
    else if (v === '--no-shrink') a.shrink = false;
    else if (v === '--quiet') a.quiet = true;
    else if (v === '--program') a.programs.push(next());
    else if (v === '--help' || v === '-h') { console.log('see the header of tools/indep/run.mjs'); process.exit(0); }
    else { console.error(`unknown option ${v}`); process.exit(2); }
  }
  return a;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const startedAt = new Date();
const opts = parseArgs(process.argv.slice(2));
  const root = mkdtempSync(join(tmpdir(), 'ruu-indep-'));
  opts.root = root;
  process.on('exit', () => rmSync(root, { recursive: true, force: true }));
  mkdirSync(opts.out, { recursive: true });

  // ---- hand-written programs ----
  if (opts.programs.length) {
    let bad = 0;
    let invalid = 0;
    const fired = new Set();
    const show = (r) => (r.status === 0 ? 'ok' : `exit ${r.status}${r.trap ? ` trap ${r.trap.message}` : ''}`);
    for (const prog of opts.programs) {
      const file = resolve(prog);
      const res = compareFile(file, opts, null, []);
      const cells = [];
      if (!res.ref) cells.push('interp not run');
      else cells.push(`interp ${show(res.ref)} ${linesOf(res.ref.stdout).length} line(s)`);
      for (const b of opts.backends) {
        if (res.refused[b]) cells.push(`${b} REFUSED`);
        else if (res.backends?.[b]) cells.push(`${b} ${show(res.backends[b])} ${linesOf(res.backends[b].stdout).length} line(s)`);
        else cells.push(`${b} not run`);
      }
      console.log(`${prog}: ${cells.join(' | ')}`);
      for (const f of res.findings) {
        const tag = f.cls === 'invalid' ? 'INVALID' : 'FINDING';
        // A hand-written program has no unit names, so the registry is matched on the target and the
        // trap text alone here. The entry is printed rather than used to pass silently.
        const entry = f.cls === 'invalid' ? null : knownByText(f);
        if (entry) { fired.add(entry.id); console.log(`  KNOWN ${entry.id} [${f.target}]: ${f.detail}`); continue; }
        console.log(`  ${tag} ${f.cls}${f.target ? ` [${f.target}]` : ''}: ${f.detail}`);
        if (f.cls !== 'invalid') bad++;
        else invalid++;
      }
      const d = join(opts.out, `program-${file.split('/').pop().replace(/\.ruu$/, '')}`);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'meta.json'), JSON.stringify({ program: file, refused: res.refused, findings: res.findings, interp: res.ref ? { exit: res.ref.status, lines: linesOf(res.ref.stdout), trap: res.ref.trap } : null, backends: Object.fromEntries(Object.entries(res.backends ?? {}).map(([b, r]) => [b, { exit: r.status, lines: linesOf(r.stdout), trap: r.trap }])) }, null, 2));
    }
    console.log(`\n${opts.programs.length} hand-written program(s) x backends ${opts.backends.join(',')}: ${bad ? `${bad} finding(s)` : 'no findings'}${invalid ? `, ${invalid} refused by the front end` : ''}`);
    // A program that is meant to be valid and is refused by the front end is a defect in the corpus
    // or in the generator, not a divergence, and it tested nothing. It used to leave exit 0 behind.
    if (invalid) {
      console.log(`INVALID: ${invalid} program(s) were refused by the front end, so those slots tested nothing.`);
      process.exit(2);
    }
    process.exit(bad ? 1 : 0);
  }
  const seen = new Map();
  // Coverage is a property of the budget, not a hope of the weights: a construct that never
  // appears was never tested, and a run that reports "no findings" about it is reporting nothing.
  // Counts accumulate in <out>/coverage.json so a budget split across several invocations is
  // judged as one budget.
  const covFile = join(opts.out, 'coverage.json');
  let coverage = {};
  try { coverage = JSON.parse(readFileSync(covFile, 'utf8')); } catch { coverage = {}; }
  const bump = (units) => { for (const u of units) { const k = String(u).split('#')[0]; coverage[k] = (coverage[k] ?? 0) + 1; } };
  const counts = { clean: 0, refused: 0, checkRefused: 0, slow: 0, findings: 0, invalid: 0, dropped: 0, known: 0 };
  const knownFired = new Set();
  const unitsSeen = new Set();
  const dropList = [];
  for (let s = opts.seed; s < opts.seed + opts.count; s++) {
    const res = runSeed(s, opts);
    bump(res.units ?? []);
    for (const u of res.units ?? []) unitsSeen.add(String(u).split('#')[0]);
    for (const d of res.program?.drops ?? []) { counts.dropped++; dropList.push({ seed: s, ...d }); }
    const firedKnown = new Set();
    for (const f of res.findings) {
      const k = knownFor(f, res.units);
      if (k) { f.known = k.id; firedKnown.add(k.id); }
    }
    for (const id of firedKnown) knownFired.add(id);
    const real = res.findings.filter((f) => f.cls !== 'invalid' && !f.known);
    if (res.findings.some((f) => f.cls === 'invalid')) counts.invalid++;
    if (Object.keys(res.refused).length) counts.refused++;
    if (res.checkRefused) { counts.checkRefused++; if (!opts.quiet) console.log(`seed ${s}: check-refused ${res.checkRefused} as declared (${(res.units ?? []).join(', ')})`); }
    if (Object.keys(res.slow).length) counts.slow++;
    if (!real.length && !res.checkRefused) counts.clean++;  // a check-refused program is not a clean run: nothing executed
    for (const f of res.findings) {
      if (f.known) { counts.known++; if (!opts.quiet) console.log(`KNOWN ${f.known}${f.target ? ` [${f.target}]` : ''} seed ${s} (${(res.units ?? []).join(', ')}): ${f.detail}`); continue; }
      counts.findings++;
      // The line names the units this seed drew, because a reader diagnosing a red night at 3am
      // should not have to open meta.json to learn which construct was being exercised.
      const sig = `${f.cls}|${f.target ?? '-'}|${(f.detail ?? '').slice(0, 120)}`;
      const dup = seen.get(sig);
      if (dup) { dup.seeds.push(s); continue; }
      const rec = { seed: s, ...f, units: res.units, refused: res.refused, seeds: [s] };
      seen.set(sig, rec);
      if (f.cls === 'invalid') { rec.source = res.program.source; rec.detail = f.detail; }
      if (opts.shrink && f.cls !== 'invalid' && f.cls !== 'hang' && res.program) {
        try { rec.shrunk = shrink(res, f, opts); } catch { /* shrinking is best effort; the seed reproduces */ }
      }
      const d = join(opts.out, `${f.cls}-${f.target ?? 'check'}-seed${s}`);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'program.ruu'), rec.shrunk?.source ?? res.program.source);
      writeFileSync(join(d, 'meta.json'), JSON.stringify({ seed: s, class: f.cls, target: f.target ?? null, detail: f.detail, units: res.units, refused: res.refused, model: res.program.expected, got: { exit: res.ref?.status, lines: res.ref ? linesOf(res.ref.stdout) : null, backend: res.backends?.[f.target] ? linesOf(res.backends[f.target].stdout) : null }, repro: `node tools/indep/run.mjs --seed ${s} --count 1 --backends ${opts.backends.join(',')}` }, null, 2));
      if (!opts.quiet) console.log(`FINDING ${f.cls}${f.target ? ` [${f.target}]` : ''} seed ${s} (${(res.units ?? []).join(', ')}): ${f.detail}`);
    }
    if (!opts.quiet && !real.length && !res.checkRefused && !Object.keys(res.refused).length) process.stdout.write(`seed ${s}: clean (${res.units.join(', ')})\n`);
    else if (!opts.quiet && !real.length) process.stdout.write(`seed ${s}: ${Object.keys(res.refused).map((b) => `${b}=REFUSED`).join(' ')}\n`);
  }
  const classes = {};
  for (const r of seen.values()) classes[r.cls] = (classes[r.cls] ?? 0) + 1;
  // WHEN THIS RAN, IN ITS OWN OUTPUT. A scheduled run's record is stamped with the time GitHub MEANT to
  // start it, and this repository's scheduled runs arrive 6 to 23 hours late (measured across ten days
  // and every workflow), so a record dated 17 Dec can be a reading taken late on the 17th or early on
  // the 18th. Anyone comparing that record to a commit is comparing it to the wrong tree. The run says
  // when it actually ran, so the record carries the time rather than the intention.
  console.log(`\nrun started ${startedAt.toISOString()} finished ${new Date().toISOString()} after ${((Date.now() - startedAt.getTime()) / 1000).toFixed(0)}s`);
  console.log(`${opts.count} programs (seeds ${opts.seed}..${opts.seed + opts.count - 1}) x backends ${opts.backends.join(',')}`);
  // Coverage is written before every exit path, not after the summary: the first version wrote it
  // after a stale-known exit, so a run that exited 2 recorded none of the draws it had made, and the
  // distribution it left behind was missing a whole budget's worth of slots. A counter that loses
  // the thing it counted on one exit path is the same defect as a check that certifies a fallback.
  writeFileSync(covFile, JSON.stringify(coverage, null, 2));
  // THREE NUMBERS, THREE UNITS, NAMED. counts.findings counts OCCURRENCES while the class tally counts
  // DISTINCT SIGNATURES (duplicates are merged and not printed), so one line used to report "findings
  // 44" beside "(model-refusal:2)" - two different units under one word, which is the probe defect
  // this board spent 25 Dec fixing. Each number now says what it counts.
  console.log(`clean ${counts.clean}, with a REFUSED column ${counts.refused}, check-refused as declared ${counts.checkRefused}, slow ${counts.slow}, invalid ${counts.invalid}, ` +
    `findings ${counts.findings} occurrence(s) in ${seen.size} distinct signature(s) (${Object.entries(classes).map(([k, v]) => `${k}:${v}`).join(', ') || 'none'} by signature), ` +
    `known divergences ${counts.known} occurrence(s), units dropped while generating ${counts.dropped}`);
  // An entry in known.mjs whose units appeared here and did not fire is a fixed defect with a stale
  // excuse attached, and the excuse has to go. Both directions, or the registry is a hiding place.
  // The targets this run could observe: a js-only budget cannot witness an llvm divergence, so it
  // must not call that entry stale. That false red happened once, here, on the first js-only run.
  const stale = staleKnown([...unitsSeen], knownFired, opts.backends);
  for (const k of stale) console.log(`STALE-KNOWN ${k.id}: its units ran and the divergence did not reproduce, so it is fixed and the entry must be deleted.`);
  if (stale.length) process.exit(2);
  const all = UNIT_NAMES.slice().sort();
  const seenTypes = all.filter((n) => (coverage[n] ?? 0) > 0).length;
  // WHAT FILE, OVER WHAT WINDOW. The counts are cumulative across invocations on purpose - a budget
  // split over several runs is judged as one budget, which is how a 400-program set ran as two - but
  // "so far" read as a claim about THIS run to anyone who did not write it. So the line now names the
  // file, the window, and this run's own draw count, and the minimum below is labelled with the same
  // window because it is judged against the file and not against this run.
  // ONE HEADER, BEFORE THE BLOCK IT DESCRIBES, and outside the min-per-unit branch: the previous
  // placement said "the coverage lines below" AFTER the first of them had printed, and only existed
  // when --min-per-unit was set, so a run without it printed a coverage line with no header at all.
  console.log('answer: the coverage lines below - this run\'s draw count, then the cumulative file, then SHORTFALL or minimum met when --min-per-unit is set; DROPPED and INVALID after them say what this run did not test');
  console.log(`coverage: this run drew ${unitsSeen.size}/${all.length} unit types; ${covFile} holds ${seenTypes}/${all.length} cumulative over every run that has written it`);
  if (opts.minPerUnit > 0) {
    const short = all.filter((n) => (coverage[n] ?? 0) < opts.minPerUnit);
    const lowest = all.slice().sort((a, b) => (coverage[a] ?? 0) - (coverage[b] ?? 0) || a.localeCompare(b)).slice(0, 8);
    console.log(`lowest coverage (cumulative, ${covFile}): ${lowest.map((n) => `${n}=${coverage[n] ?? 0}`).join(', ')}`);
    if (short.length) {
      console.log(`SHORTFALL: ${short.length} of ${all.length} unit types are below the declared minimum of ${opts.minPerUnit}: ${short.map((n) => `${n}=${coverage[n] ?? 0}`).join(', ')}`);
      console.log('A run that never exercised a construct has not tested it; this budget is not evidence about the units named above.');
      process.exit(2);
    }
    console.log(`coverage minimum met (cumulative, ${covFile}): every one of ${all.length} unit types appeared at least ${opts.minPerUnit} times across the runs that wrote that file`);
  }
  // A dropped unit is a construct that was never tested. It is a hard failure, not a count: the
  // try/catch that swallows a throwing generator is how 8.7% of draws vanished while every run
  // reported clean, and an exit code is the only thing that stops that from happening quietly.
  if (counts.dropped > 0) {
    for (const d of dropList.slice(0, 10)) console.log(`DROPPED seed ${d.seed}: ${d.name}: ${d.error}${d.stack ? ` [${d.stack}]` : ''}`);
    console.log(`DROPPED: ${counts.dropped} unit draw(s) threw while generating, so those constructs were never tested. Fix the generator; a run that drops units is not evidence about them.`);
    process.exit(2);
  }
  // Same rule for a generated budget: an invalid program is a corpus defect and a slot that tested
  // nothing, and the run that reported `clean 96 ... invalid 1` exited 0 over it. Exit 2 makes it
  // the harness's fault, which is where the fix is.
  if (counts.invalid > 0) {
    console.log(`INVALID: ${counts.invalid} generated program(s) were refused by the front end, so those slots tested nothing. A generated program is meant to be valid; fix the generator.`);
    process.exit(2);
  }
  process.exit(counts.findings ? 1 : 0);
}
