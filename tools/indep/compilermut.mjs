#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Would the corpus notice a broken compiler?
//
// mutcheck.mjs breaks each unit's own generated program and requires that program to go red. That
// answers "can this unit fail at all". It says nothing about the third column: if the compiler
// itself were wrong, would this unit's program notice? A fixture that passes against a broken
// compiler is coverage that cannot report, and no green run can tell you which fixtures those are.
//
// So this tool breaks the compiler instead of the program. Each mutation is one narrow edit to a
// product source file, applied inside a throwaway git worktree at HEAD - never in the working tree,
// never committed, and reverted before the next mutation. Then the whole fixture set runs against
// the mutated compiler, on the backends named on the command line, and every fixture/backend pair
// that goes red is recorded.
//
// The number that matters is the BLAST RADIUS: which fixtures see the mutation and which backends
// see it. A mutation that reddens one fixture tells you that fixture is narrow, not that the
// compiler is checked. A mutation that reddens every fixture on every backend tells you the
// fixtures all lean on the same construct. Both are answers, and neither is visible from a count.
//
// A mutation that reddens NOTHING is the finding this column exists for: the corpus ran, the
// compiler was wrong, and no fixture said so. It is reported as GREEN and it fails the run.
//
// usage:
//   node tools/indep/compilermut.mjs                              # every mutation, interpreter and js
//   node tools/indep/compilermut.mjs --backends=interp,js,llvm    # add a slow backend
//   node tools/indep/compilermut.mjs --only=js-i64-add-is-sub     # one mutation
//   node tools/indep/compilermut.mjs --units=arith,bool,contract  # a fixture subset
//
// The worktree is removed on the way out, including when a mutation throws.
import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync, mkdirSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genProgram, UNIT_NAMES } from './gen.mjs';
import { runInterp, build, vsModel, vsRefusal, ROOT } from './run.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const SEED = Number(argOf('seed', '900'));
// Per-backend budget for one fixture, build plus run. A mutation that breaks a loop condition turns
// the fixture into a hang, and a hang costs the whole budget, so these are tight on purpose: a
// fixture that needs longer than this is a slow fixture and should be seen as one.
// Derived from measurement, not from a run that did not finish. Measured 2026-12-10, seed 900,
// x86_64 host, eight fixtures (arith, struct, refs, vecofstruct, nested, closure, ifptr, mapset):
// llvm slowest 9,180 ms for arith including a cold zig build, mean 1,509 ms; interpreter slowest
// 276 ms, mean 270 ms. The budgets are roughly five to ten times the slowest measured fixture.
// The one fixture that eats a whole window is `loop` on llvm: with the checked add emitted as sub
// its counter runs backwards, it never terminates, and it was stopped at 52 s. That is a
// nontermination witness, not a slow fixture, and it is recorded as one.
// wasm is a zig build plus a wasi run: measured 2026-12-10, seed 900, x86_64 host, two fixtures
// (arith, struct): mean 5,834 ms, slowest arith 9,740 ms. 60 s is roughly six times the slowest
// measured fixture, and it keeps one hang inside one command window instead of three.
const BUILD_TIMEOUT = { interp: 8000, js: 8000, llvm: 52000, wasm: 60000 };
const ONLY = argOf('only', '');
const BACKENDS = argOf('backends', 'interp,js').split(',').filter(Boolean);
const UNITS = argOf('units', '') ? argOf('units', '').split(',').filter(Boolean) : null;
const SWEEP = process.argv.includes('--sweep');

// One entry per compiler-level mutation. `expect` is a hypothesis written before the measurement,
// so a mutation that lands somewhere else is visible as a surprise rather than as data:
//   'all'    a frontend change, every backend should see it
//   'one:X'  a backend's own codegen, only X should see it
// The `from` must occur exactly once in the file. Zero means the source moved (STALE); more than one
// means the edit is ambiguous and would be applied to the wrong place.
const MUTATIONS = [
  // The control. It is not a claim about the corpus; it is the harness proving it can see a change
  // at all. Every integer literal in every fixture is one larger, so every fixture that prints a
  // number must go red on every backend. If this one comes back green, the tool is broken and no
  // other row in the table means anything.
  {
    label: 'control: every integer literal is one larger',
    file: 'compiler/lexer/lexer.js',
    from: "else push(T.Int, BigInt(s), sl, sc);",
    to: "else push(T.Int, BigInt(s) + 1n, sl, sc);",
    expect: 'all',
    control: true,
  },
  {
    label: 'interp: int add becomes subtract',
    file: 'compiler/interpreter/interpreter.js',
    from: "case '+': return this.fit(a + b, t, n);",
    to: "case '+': return this.fit(a - b, t, n);",
    expect: 'one:interp',
  },
  {
    label: 'js: i64 add is emitted as sub',
    file: 'compiler/backend/js.js',
    from: "{ '+': 'addB', '-': 'subB',",
    to: "{ '+': 'subB', '-': 'subB',",
    expect: 'one:js',
  },
  {
    label: 'llvm: i64 add is emitted as sub',
    file: 'compiler/backend/llvm.js',
    from: "{'+':'add','-':'sub','*':'mul'}[op]",
    to: "{'+':'sub','-':'sub','*':'mul'}[op]",
    expect: 'one:llvm',
  },
  // A wasm-only mutation. Ruu has no wasm assembler or linker of its own - zig assembles the
  // shared llvm lowering for wasm32-wasi and links the same C runtime - so the only wasm-only code
  // in this tree is the boundary: the harness that runs the module and the imports it is given.
  // This edit is in the harness, and it must leave llvm untouched and change only the wasm
  // artefact: every program that stops by a trap or a nonzero exit reports success instead.
  {
    label: 'wasm: the harness reports exit 0 whatever the program did',
    file: 'compiler/backend/wasm.js',
    from: "process.exitCode=(typeof code==='number')?code:1;",
    to: "process.exitCode=0;",
    expect: 'one:wasm',
  },
  {
    label: 'parser: * binds like +',
    file: 'compiler/parser/parser.js',
    from: "'+': 10, '-': 10, '*': 11, '/': 11, '%': 11,",
    to: "'+': 10, '-': 10, '*': 10, '/': 11, '%': 11,",
    expect: 'all',
  },
];

const runSh = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { encoding: 'utf8', timeout: opts.timeout ?? 120000, maxBuffer: 64 << 20, cwd: opts.cwd });

// ---- sweep mode: this process is running inside the worktree, against the mutated compiler ----
if (SWEEP) {
  const outFile = argOf('out', '');
  const units = UNITS ?? UNIT_NAMES;
  const fixtures = mkdtempSync(join(tmpdir(), 'cmut-fx-'));
  const scratchRoot = mkdtempSync(join(tmpdir(), 'cmut-run-'));
  const rows = [];
  try {
    for (const unit of units) {
      const p = genProgram(SEED, { only: unit });
      const fx = join(fixtures, `${unit}.ruu`);
      writeFileSync(fx, p.source);
      for (const be of BACKENDS) {
        let run, built = null;
        const t0 = Date.now();
        if (be === 'interp') {
          run = runInterp(fx, scratchRoot, 15000);
        } else {
          built = build(fx, be, scratchRoot, BUILD_TIMEOUT[be] ?? 120000);
          if (!built.ok) {
            const err = (built.build.stderr || '').split('\n')[0];
            // A refusal the fixture declares is not a red: the unit says this backend cannot build it,
            // and that declaration is what makes the row readable. Anything else that fails to build
            // is still red, because nothing declared it.
            const declared = vsRefusal(p.expected, be, { built: false, stderr: built.build.stderr ?? '' });
            const refused = p.expected.termination?.kind === 'refused'
              && (p.expected.termination.backends ?? []).includes(be)
              && declared === null;
            rows.push({ unit, backend: be, ok: refused, refused, cls: refused ? 'refused' : 'build',
              detail: err || 'build produced no run line', ms: Date.now() - t0 });
            continue;
          }
          run = built.run;
        }
        const d = vsModel(run, p.expected);
        const ms = Date.now() - t0;
        // The artefact itself, so a red can be tied to a changed output rather than assumed from it.
        // A test that reddens for an unrelated reason is a false witness, and that is easiest to
        // mistake on the backends whose output is a binary: the hashes and sizes are the record.
        let artefact = null;
        const outPath = built?.out ?? (built?.cmd ? dirname(built.cmd[0]) : null);
        // A backend's output path is not always a directory: wasm hands back program.mjs, the
        // harness that runs the module, and readdirSync on it threw ENOTDIR. That threw inside the
        // capture, the capture recorded {error}, and the printer then crashed on .map - so a wasm
        // red could not be reported at all. Resolve the directory from the path instead.
        let outDir = null;
        if (outPath) {
          try { outDir = statSync(outPath).isDirectory() ? outPath : dirname(outPath); }
          catch { outDir = dirname(outPath); }
        }
        if (built?.ok && outDir) {
          try {
            // Entries are filtered to regular files: a build output can hold a directory (the
            // wasm out dir does), and readFileSync on one threw EISDIR, which lost the artefact for
            // the whole red. A red with no output evidence is exactly what this column exists to
            // avoid, so one unreadable entry must not take the others with it.
            artefact = readdirSync(outDir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort().map((name) => {
              const buf = readFileSync(join(outDir, name));
              const entry = { name, bytes: buf.length, sha: createHash('sha256').update(buf).digest('hex').slice(0, 16) };
              if (/\.(mjs|js|ll|wat|txt)$/.test(name) && buf.length < 300 * 1024) entry.text = buf.toString('utf8');
              return entry;
            });
          } catch (e) { artefact = { error: String(e && e.message ? e.message : e) }; }
        }
        rows.push(d ? { unit, backend: be, ok: false, cls: d.cls, detail: d.detail, artefact, ms }
          : { unit, backend: be, ok: true, artefact, ms });
      }
    }
  } finally {
    rmSync(fixtures, { recursive: true, force: true });
    rmSync(scratchRoot, { recursive: true, force: true });
  }
  writeFileSync(outFile, JSON.stringify({ seed: SEED, backends: BACKENDS, units, rows }, null, 1));
  process.exit(0);
}

// ---- driver mode ----
const git = (argv, cwd) => runSh('git', argv, { cwd, timeout: 120000 });
const head = git(['rev-parse', '--short', 'HEAD'], ROOT).stdout.trim();
// The worktree is built from HEAD, so a dirty working tree means this run would measure a tree the
// caller did not edit. That happened once and the result was a confident GREEN on a mutation the
// edited tree could see. Refusing is cheaper than remembering.
const dirty = (git(['status', '--porcelain'], ROOT).stdout || '').trim();
if (dirty) {
  console.log('compilermut: the working tree has uncommitted changes, so HEAD is not the tree you are measuring:');
  for (const line of dirty.split('\n').slice(0, 10)) console.log(`  ${line}`);
  console.log('Commit them first, or the mutation runs against a tree that does not contain your edit.');
  process.exit(2);
}
const scratch = mkdtempSync(join(tmpdir(), 'cmut-tree-'));
const tree = join(scratch, 'tree');
let worktreeAdded = false;
// The child must be the WORKTREE's copy, not this file's copy: it resolves its own ROOT from its own
// location, and a child run from the real repo would compile with the unmutated compiler and report
// every mutation as unnoticed. That is how this tool's first run came back all-green on a mutation
// that certainly changes behaviour, which is the reason the control mutation below exists.
const sweep = (outFile, treeRoot) => {
  const r = runSh(process.execPath, [join(treeRoot, 'tools/indep/compilermut.mjs'), '--sweep', `--out=${outFile}`, `--seed=${SEED}`,
    `--backends=${BACKENDS.join(',')}`, ...(UNITS ? [`--units=${UNITS.join(',')}`] : [])], { cwd: treeRoot, timeout: 30 * 60 * 1000 });
  if (r.status !== 0) throw new Error(`sweep failed in ${treeRoot}: ${(r.stderr || '').split('\n').slice(0, 4).join(' | ')}`);
  return JSON.parse(readFileSync(outFile, 'utf8'));
};

try {
  // A run that is killed by an outer timeout never reaches the finally below, and a worktree left
  // registered would make the next run's `worktree add` collide with it. Sweep up before adding.
  const stale = (git(['worktree', 'list', '--porcelain'], ROOT).stdout || '')
    .split('\n').filter((l) => l.startsWith('worktree /tmp/cmut-tree-')).map((l) => l.slice(9));
  for (const dir of stale) {
    git(['worktree', 'remove', '--force', dir], ROOT);
    rmSync(dir, { recursive: true, force: true });
  }
  git(['worktree', 'prune'], ROOT);
  mkdirSync(tree, { recursive: true });
  const add = git(['worktree', 'add', '--detach', tree, 'HEAD'], ROOT);
  if (add.status !== 0) throw new Error(`git worktree add failed: ${add.stderr.trim()}`);
  worktreeAdded = true;
  // The tool itself may be newer than HEAD (it is being written), so the child that runs inside the
  // worktree gets this file rather than whatever HEAD holds. Nothing else is copied: every file a
  // mutation touches comes from HEAD, which is the tree being measured.
  copyFileSync(SELF, join(tree, 'tools/indep/compilermut.mjs'));

  console.log(`# compiler mutations at ${head}, seed ${SEED}, backends ${BACKENDS.join('+')}, ${UNITS ? `${UNITS.length} fixtures` : `${UNIT_NAMES.length} fixtures`}`);
  const baseFile = join(scratch, 'base.json');
  const base = sweep(baseFile, tree);
  // A declared refusal is neither green nor red: the fixture says this backend cannot build it, so
  // the pair cannot witness a mutation and cannot be counted as coverage either. Counting it green
  // would put a build that never ran into the coverage figure.
  const baseGreen = new Set(base.rows.filter((r) => r.ok && !r.refused).map((r) => `${r.unit}/${r.backend}`));
  const baseRefused = base.rows.filter((r) => r.refused);
  const baseRed = base.rows.filter((r) => !r.ok);
  console.log(`baseline: ${baseGreen.size} fixture/backend pair(s) green, ${baseRefused.length} declared refused, ${baseRed.length} already red before any mutation`);
  for (const r of baseRefused) console.log(`  baseline refused ${r.unit}/${r.backend}: declared by the fixture, ${r.detail.slice(0, 90)}`);
  // What each backend actually costs, so a per-fixture budget is derived from a measurement rather
  // than from a run that failed to finish. The slowest fixture is named, because a fixture that eats
  // a window is a finding, not an inconvenience.
  for (const be of BACKENDS) {
    const timed = base.rows.filter((r) => r.backend === be && typeof r.ms === 'number').sort((a, b) => b.ms - a.ms);
    if (!timed.length) continue;
    const slow = timed[0], total = timed.reduce((s, r) => s + r.ms, 0);
    console.log(`cost ${be}: slowest ${slow.unit} ${slow.ms} ms, mean ${Math.round(total / timed.length)} ms over ${timed.length} fixture(s)`);
  }
  for (const r of baseRed) console.log(`  baseline red ${r.unit}/${r.backend}: ${r.cls} ${r.detail}`);

  const chosen = ONLY ? MUTATIONS.filter((m) => m.label.includes(ONLY)) : MUTATIONS;
  if (!chosen.length) throw new Error(`no mutation matches ${JSON.stringify(ONLY)}; known: ${MUTATIONS.map((m) => m.label).join(' | ')}`);

  let unanswered = 0;
  const summary = [];
  for (const m of chosen) {
    const path = resolve(tree, m.file);
    const src = readFileSync(path, 'utf8');
    const hits = src.split(m.from).length - 1;
    if (hits !== 1) {
      console.log(`\n${m.label}: STALE - ${JSON.stringify(m.from)} occurs ${hits} time(s) in ${m.file}, so the edit was not applied`);
      unanswered++;
      continue;
    }
    writeFileSync(path, src.replace(m.from, m.to));
    let mut;
    try {
      mut = sweep(join(scratch, `${m.label.replace(/[^a-z0-9]+/gi, '-')}.json`), tree);
    } finally {
      writeFileSync(path, src);
    }
    // A pair only counts as a witness if it was green before the mutation.
    const reds = mut.rows.filter((r) => !r.ok && baseGreen.has(`${r.unit}/${r.backend}`));
    const perBackend = {};
    for (const be of BACKENDS) perBackend[be] = reds.filter((r) => r.backend === be).length;
    const witnessable = {};
    for (const be of BACKENDS) witnessable[be] = [...baseGreen].filter((k) => k.endsWith(`/${be}`)).length;
    const backendsThatSaw = BACKENDS.filter((be) => perBackend[be] > 0);
    console.log(`\n${m.label}`);
    console.log(`  expected ${m.expect}; saw ${backendsThatSaw.length ? backendsThatSaw.join('+') : 'nothing'}`);
    console.log(`  blast radius: ${reds.length} of ${baseGreen.size} green pairs, by backend ${BACKENDS.map((be) => `${be} ${perBackend[be]}/${witnessable[be]}`).join(', ')}`);
    for (const r of reds) console.log(`    red ${r.unit}/${r.backend}: ${r.cls} ${r.detail}`);
    // The artefact diff for every red, printed before the red is counted anywhere. A binary is
    // recorded as sha256 and size; a text artefact as its first differing line.
    for (const r of reds) {
      const before = base.rows.find((x) => x.unit === r.unit && x.backend === r.backend)?.artefact;
      const after = r.artefact;
      if (!Array.isArray(before) || !Array.isArray(after)) {
        console.log(`    artefact ${r.unit}/${r.backend}: not captured (${JSON.stringify(before ?? after)}), so this red has no output evidence`);
        continue;
      }
      const b0 = before.map((f) => `${f.name}:${f.sha}:${f.bytes}`).join(' ');
      const a0 = after.map((f) => `${f.name}:${f.sha}:${f.bytes}`).join(' ');
      if (b0 === a0) { console.log(`    artefact ${r.unit}/${r.backend}: UNCHANGED (${b0}) - a red with an unchanged artefact is a false witness`); continue; }
      const f0 = before.find((f) => f.text) , f1 = after.find((f) => f.text);
      let line = '';
      if (f0?.text && f1?.text) {
        const L0 = f0.text.split('\n'), L1 = f1.text.split('\n');
        for (let i = 0; i < Math.max(L0.length, L1.length); i++) {
          if (L0[i] !== L1[i]) { line = ` first differing line ${i + 1}: ${JSON.stringify(L0[i] ?? null)} -> ${JSON.stringify(L1[i] ?? null)}`; break; }
        }
      }
      // A minified harness is one line of nine kilobytes; the record needs the fact that the line
      // changed and which one, not the whole line in a terminal.
      const shown = line.length > 240 ? `${line.slice(0, 240)}... [line truncated, ${line.length} chars]` : line;
      console.log(`    artefact ${r.unit}/${r.backend}: changed ${b0} -> ${a0}${shown}`);
    }
    // A hang is a weaker witness than a wrong number: it cannot be told apart from a slow machine,
    // so the two are counted apart and never summed into one "red" figure.
    // Three kinds of witness, never summed into one figure. An exit-status mismatch is not a wrong
    // value: the program printed what it should have printed and then failed to stop, or stopped
    // when it should have kept going, and that is the signature a value comparison cannot see.
    const byHang = reds.filter((r) => r.cls === 'hang').length;
    const byExit = reds.filter((r) => r.cls !== 'hang' && /exit|trap/.test(String(r.cls) + String(r.detail))).length;
    const byValue = reds.length - byHang - byExit;
    console.log(`  witnesses: ${byValue} by a wrong value, ${byExit} by the wrong termination, ${byHang} by nontermination`);
    const surprise = m.expect === 'all'
      ? (backendsThatSaw.length !== BACKENDS.length)
      : !(backendsThatSaw.length === 1 && backendsThatSaw[0] === m.expect.slice(4));
    if (!reds.length) {
      console.log('  GREEN: the corpus did not notice this compiler mutation, so no fixture in the set can report it');
      unanswered++;
    } else if (surprise) {
      console.log('  SURPRISE: the mutation landed somewhere other than the hypothesis said');
      unanswered++;
    }
    summary.push({ label: m.label, file: m.file, expected: m.expect, sawBackends: backendsThatSaw, perBackend, reds: reds.length, pairs: baseGreen.size });
  }

  console.log('answer: the "N mutation(s): X answered, Y unanswered" line below; the witness lines above it are the evidence for each red');
console.log(`\n${chosen.length} mutation(s): ${chosen.length - unanswered} answered as hypothesised, ${unanswered} unanswered`);
  console.log('A mutation that reddens nothing is the finding this column exists for, not a pass.');
  writeFileSync(join(tmpdir(), 'compilermut-summary.json'), JSON.stringify({ head, seed: SEED, backends: BACKENDS, summary }, null, 1));
  process.exitCode = unanswered ? 1 : 0;
} finally {
  if (worktreeAdded) git(['worktree', 'remove', '--force', tree], ROOT);
  rmSync(scratch, { recursive: true, force: true });
}
