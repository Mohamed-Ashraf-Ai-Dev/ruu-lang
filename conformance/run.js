#!/usr/bin/env node
// Cross-backend conformance runner. See conformance/README.md.
//
//   node conformance/run.js [--no-write] [--only=<backend,..>] [file.ruu ...]
//
// For every program it runs the reference (`ruu run`, the interpreter) and every other
// backend the tree lists in `ruu backends`, then classifies each cell:
//   PASS      stdout bytes, exit code and trap (message + line:col) are identical to the reference
//   REFUSED   the backend rejected the program with a located E-BACKEND diagnostic before running
//   MISMATCH  it ran (or failed without a located refusal) and something differs. Always a bug.
//   SKIP      the backend cannot be used here (reason recorded)
//   NONDETERMINISTIC  the reference output differs between two runs of the same program (e.g. random
//             key material). Exact output is not comparable, so the cell only checks what can still be
//             checked: same exit code, same trap, same line count, and every line that was identical
//             across the two reference runs is identical in the backend's output. A failure there is MISMATCH.
// Exit status: 1 if any cell is MISMATCH or an oracle check (<program>.expected) fails, 2 if a program is invalid (the reference itself
// refuses it), else 0.

import { spawnSync } from 'node:child_process';
import { readdirSync, mkdtempSync, copyFileSync, rmSync, writeFileSync, existsSync, readFileSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CLI = join(ROOT, 'bin', 'ruu.js');
const TIMEOUT_MS = 60000;

const args = process.argv.slice(2);
const noWrite = args.includes('--no-write');
const only = (args.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
// --shard=k/n runs only the k-th of n shards of the program list; on write, the shard's rows
// are merged into the existing results.json (replacing that shard's programs) and MATRIX.md is
// regenerated from the merged set, so a full matrix can be built across wall-clock-limited runs.
const [shardK, shardN] = ((args.find((a) => a.startsWith('--shard=')) ?? '--shard=0/1').slice(8)).split('/').map(Number);
const explicit = args.filter((a) => !a.startsWith('--'));

function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { cwd: opts.cwd ?? ROOT, timeout: TIMEOUT_MS, maxBuffer: 64 << 20, ...opts });
  return {
    status: r.status, signal: r.signal, timedOut: r.error?.code === 'ETIMEDOUT',
    stdout: r.stdout ?? Buffer.alloc(0), stderr: (r.stderr ?? Buffer.alloc(0)).toString('utf8'),
    error: r.error && r.error.code !== 'ETIMEDOUT' ? String(r.error.message) : null,
  };
}

// Trap = `<file>:<line>:<col>: runtime error <message>` on stderr. The file part is not compared
// (backends print it differently); message, line and col are.
function parseTrap(stderr) {
  const m = stderr.match(/^.*?:(\d+):(\d+): runtime error (.*)$/m);
  return m ? { line: Number(m[1]), col: Number(m[2]), message: m[3].trim() } : null;
}
const isLocated = (stderr) => /:\d+:\d+: .*error\[/.test(stderr) || /:\d+:\d+: error\[E-BACKEND\]/.test(stderr);

// ---- discover backends ----
const listing = sh(process.execPath, [CLI, 'backends']).stdout.toString('utf8').split('\n');
const backends = [];
for (const line of listing) {
  const m = line.match(/^(\S+)\s+(\S+)\s+(ready|unavailable: (.*))$/);
  if (m) backends.push({ id: m[1], ready: m[3] === 'ready', reason: m[4] ?? null });
}
const REF = backends.find((b) => b.id === 'interpreted') ? 'interpreted' : null;
if (!REF) { console.error('conformance: no interpreter backend listed by `ruu backends`'); process.exit(3); }
let columns = backends.filter((b) => b.id !== REF);
if (!columns.some((b) => b.id === 'wasm')) {
  columns.push({ id: 'wasm', ready: false, reason: 'no `wasm` backend is registered in this tree (`ruu backends` does not list it)', absent: true });
}
if (only.length) columns = columns.filter((b) => only.includes(b.id));

// ---- discover programs ----
const ls = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.ruu')).sort().map((f) => join(d, f)) : []);
const programs0 = (explicit.length ? explicit.map((p) => resolve(p)) : [...ls(join(ROOT, 'examples')), ...ls(join(HERE, 'programs'))]);
const programs = programs0.filter((_, i) => shardN <= 1 || i % shardN === shardK);

const tmp = mkdtempSync(join(tmpdir(), 'ruu-conf-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

function describeRun(r) {
  const trap = parseTrap(r.stderr);
  return { exit: r.status, signal: r.signal, stdout: r.stdout, trap, stderr: r.stderr };
}
function short(s, n = 300) { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '...' : s; }
const lines = (b) => b.toString('utf8').split('\n');
function diffShape(ref, ref2, got) {
  const d = [];
  if (ref.exit !== got.exit || ref.signal !== got.signal) d.push(`exit code ref=${ref.exit ?? ref.signal} got=${got.exit ?? got.signal}`);
  if (JSON.stringify(ref.trap) !== JSON.stringify(got.trap)) {
    const f = (t) => (t ? `${t.line}:${t.col} ${t.message}` : 'no trap');
    d.push(`trap differs: ref ${f(ref.trap)} vs got ${f(got.trap)}`);
  }
  const a = lines(ref.stdout), b = lines(ref2.stdout), g = lines(got.stdout);
  if (a.length !== g.length) d.push(`line count ref=${a.length} got=${g.length}`);
  else a.forEach((l, i) => { if (l === b[i] && l !== g[i]) d.push(`stable line ${i + 1} differs: ref ${JSON.stringify(l)} vs got ${JSON.stringify(g[i])}`); });
  return d;
}
function diff(ref, got) {
  const d = [];
  if (!ref.stdout.equals(got.stdout)) {
    const a = ref.stdout.toString('utf8'), b = got.stdout.toString('utf8');
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    d.push(`stdout differs at char ${i}: ref ${JSON.stringify(a.slice(i, i + 40))} vs ${JSON.stringify(b.slice(i, i + 40))}`);
  }
  if (ref.exit !== got.exit || ref.signal !== got.signal) d.push(`exit code ref=${ref.exit ?? ref.signal} got=${got.exit ?? got.signal}`);
  const rt = ref.trap, gt = got.trap;
  if (JSON.stringify(rt) !== JSON.stringify(gt)) {
    const f = (t) => (t ? `${t.line}:${t.col} ${t.message}` : 'no trap');
    d.push(`trap differs: ref ${f(rt)} vs got ${f(gt)}`);
  }
  return d;
}

const results = [];
let invalid = 0;
let oracleFails = 0;
for (const prog of programs) {
  const name = relative(ROOT, prog);
  // Cwd contract: every program runs, on every backend, with a fresh empty directory as its
  // working directory, and the program file is copied into it as prog.ruu (so the interpreter's
  // default fs root, the program's own directory, is that same directory). Every single execution
  // (each reference run, each backend run) gets its own fresh directory, so no run sees another's files. fs:: and relative
  // paths therefore see the same empty sandbox everywhere, and nothing leaks between programs.
  const fresh = () => { const d = mkdtempSync(join(tmp, 'wd-')); copyFileSync(prog, join(d, 'prog.ruu')); return d; };
  const wd = fresh();
  const row = { program: name, reference: null, cells: {} };
  const rr = sh(process.execPath, [CLI, 'run', '--cap=args,env', 'prog.ruu'], { cwd: wd });
  let ref = describeRun(rr);
  const refRefused = !ref.trap && ref.exit !== 0 && isLocated(ref.stderr);
  let ref2 = describeRun(sh(process.execPath, [CLI, 'run', '--cap=args,env', 'prog.ruu'], { cwd: fresh() }));
  let nondet = !ref.stdout.equals(ref2.stdout) || ref.exit !== ref2.exit || JSON.stringify(ref.trap) !== JSON.stringify(ref2.trap);
  const prefix = nondet && (ref.stdout.length !== ref2.stdout.length) && (ref.stdout.length < ref2.stdout.length ? ref2.stdout.subarray(0, ref.stdout.length).equals(ref.stdout) : ref.stdout.subarray(0, ref2.stdout.length).equals(ref2.stdout));
  if (prefix) {
    row.invalid = `reference stdout is truncated on some runs (one run's output is a strict prefix of the other: ${ref.stdout.length} vs ${ref2.stdout.length} bytes). That is lost output, not randomness.`;
    invalid++;
    row.keep_going = true;
    // Redirect stdout to a file (no pipe), which does not lose bytes, and compare the backends to that.
    const f = join(tmp, 'ref-full.out');
    const fd = openSync(f, 'w');
    const full = spawnSync(process.execPath, [CLI, 'run', '--cap=args,env', 'prog.ruu'], { cwd: fresh(), stdio: ['ignore', fd, 'pipe'], timeout: TIMEOUT_MS });
    closeSync(fd);
    ref = describeRun({ status: full.status, signal: full.signal, stdout: readFileSync(f), stderr: (full.stderr ?? '').toString('utf8') });
    nondet = false;
  } else if (nondet) {
    row.nondeterministic = true;
    const src = readFileSync(prog, 'utf8');
    row.nondeterministic_reason = /random|now_millis|now_unix|\bnow\(/.test(src)
      ? `reference output differs between two runs; source uses ${[...new Set(src.match(/crypto::random\w*|time::now\w*|random\w*/g) ?? ['a clock/random call'])].join(', ')}`
      : 'reference output differs between two runs (cause not identified)';
  }
  // Independent oracle: if <program>.expected sits next to the program (or .exp for the fuzz files),
  // the reference's stdout must equal it byte for byte. This checks the interpreter itself against
  // something that is not another Ruu backend (an external implementation or a BigInt model).
  for (const ext of ['.expected', '.exp']) {
    const ef = prog.replace(/\.ruu$/, ext);
    if (existsSync(ef)) {
      const want = readFileSync(ef);
      row.oracle = want.equals(ref.stdout) ? 'PASS' : 'FAIL';
      if (row.oracle === 'FAIL') { row.oracle_note = `reference stdout differs from ${relative(ROOT, ef)}`; oracleFails++; }
      break;
    }
  }
  row.reference = {
    exit: ref.exit, trap: ref.trap, stdout_bytes: ref.stdout.length,
    summary: ref.trap ? `trap ${ref.trap.line}:${ref.trap.col} ${ref.trap.message}` : `exit ${ref.exit}`,
  };
  if (!row.keep_going && (rr.timedOut || ref.signal || refRefused || (ref.exit !== 0 && !ref.trap))) {
    row.invalid = `reference run failed without a trap: ${short(ref.stderr)}`;
    invalid++;
  }
  for (const b of columns) {
    let cell;
    if (!b.ready) cell = { status: 'SKIP', note: b.reason };
    else if (row.invalid && !row.keep_going) cell = { status: 'SKIP', note: 'reference run is invalid, nothing to compare against' };
    else {
      const out = join(tmp, `${b.id}-${basename(prog, '.ruu')}-${Math.random().toString(36).slice(2, 7)}`);
      const bwd = fresh();
      const bd = sh(process.execPath, [CLI, 'build', '--cap=args,env', 'prog.ruu', `--backend=${b.id}`, `--out=${out}`], { cwd: bwd });
      const bout = bd.stdout.toString('utf8');
      const runLine = bout.match(/^run it with: (.*)$/m);
      if (bd.timedOut) cell = { status: 'MISMATCH', note: 'build timed out' };
      else if (bd.status !== 0) {
        if (/error\[E-BACKEND\]/.test(bd.stderr) && isLocated(bd.stderr)) cell = { status: 'REFUSED', note: short(bd.stderr.split('\n').find((l) => /E-BACKEND/.test(l))) };
        else if (/is not available here/.test(bd.stderr)) cell = { status: 'SKIP', note: short(bd.stderr) };
        else cell = { status: 'MISMATCH', note: `build failed without a located E-BACKEND refusal (exit ${bd.status}): ${short(bd.stderr)}` };
      } else if (!runLine) {
        cell = { status: 'MISMATCH', note: 'build succeeded but printed no "run it with:" line' };
      } else {
        const parts = runLine[1].trim().split(/\s+/);
        const cmd = parts[0] === 'node' ? process.execPath : resolve(bwd, parts[0]);
        const argv = parts[0] === 'node' ? parts.slice(1).map((p) => resolve(bwd, p)) : parts.slice(1);
        const rn = sh(cmd, argv, { cwd: fresh() });
        if (rn.timedOut) cell = { status: 'MISMATCH', note: 'run timed out' };
        else {
          const got = describeRun(rn);
          if (nondet) {
            const d = diffShape(ref, ref2, got);
            cell = d.length ? { status: 'MISMATCH', note: `nondeterministic program, shape check failed: ${d.join('; ')}` }
              : { status: 'NONDETERMINISTIC', note: 'output not comparable byte for byte; exit code, trap, line count and the lines stable across two reference runs all match' };
          } else {
            const d = diff(ref, got);
            cell = d.length ? { status: 'MISMATCH', note: d.join('; ') } : { status: 'PASS' };
          }
        }
      }
    }
    row.cells[b.id] = cell;
  }
  results.push(row);
  process.stderr.write(`${name}: ${columns.map((b) => `${b.id}=${row.cells[b.id].status}`).join(' ')}${row.invalid ? ' INVALID' : ''}\n`);
}

// ---- summary ----
// Everything below is a pure function of the rows, so a shard run can regenerate the matrix
// from the merged results.json (its own rows plus the other shards' rows).
const STATUSES = ['PASS', 'NONDETERMINISTIC', 'REFUSED', 'MISMATCH', 'SKIP'];
// REFUSED split. The backend stops at the first unsupported construct, so the kind is that of the FIRST
// refusal reported: a missing std/native function (one library gap) versus a missing language feature.
const refusalKind = (note) => (/no function is compiled for|native '[^']*' is not in the/.test(note || '') ? 'std-or-native-call' : 'language-feature');
function summarize(results) {
  const perBackend = {};
  const total = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const b of columns) {
    perBackend[b.id] = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of results) { perBackend[b.id][r.cells[b.id].status]++; total[r.cells[b.id].status]++; }
  }
  const cellsTotal = results.length * columns.length;
  const refusalSplit = {};
  for (const b of columns) { refusalSplit[b.id] = { 'std-or-native-call': 0, 'language-feature': 0 }; for (const r of results) { const c = r.cells[b.id]; if (c.status === 'REFUSED') refusalSplit[b.id][refusalKind(c.note)]++; } }
  const invalid = results.filter((r) => r.invalid).length;
  return { perBackend, total, cellsTotal, refusalSplit, invalid };
}
const splitLine = (b, refusalSplit) => `${b.id}: ${refusalSplit[b.id]['std-or-native-call']} first refused on a missing std/native call, ${refusalSplit[b.id]['language-feature']} on a missing language feature`;
// A divergence is not a cell. A program that depends on one of these prints one thing on one backend
// and another on another, so it can only appear in the matrix above as a MISMATCH - which would make
// the divergence read as a bug in a program instead of a property of the backends. So the properties
// are recorded here, by hand, where a regeneration keeps them, each with the test that holds it.
const DIVERGENCES = [
  ['two live canvases', 'each canvas owns its `px` vector, so two canvases are two buffers', 'one framebuffer per process: a second `new_canvas` at the same size returns the same buffer, a different size frees the first canvas\'s pixels', '`tests/gfx_fbseam.test.js`'],
];
function matrix(results, { perBackend, total, cellsTotal, refusalSplit, invalid }) {
  const L = [];
  L.push('# Cross-backend conformance matrix', '');
  L.push(`Reference: \`${REF}\` (\`ruu run\`). Programs: ${results.length}. Backends compared: ${columns.map((b) => b.id).join(', ')}.`, '');
  L.push('## Summary', '');
  L.push(`**${cellsTotal} cells: ${STATUSES.map((s) => `${total[s]} ${s}`).join(', ')}**`, '');
  L.push(`| backend | ${STATUSES.join(' | ')} |`, `|---|${STATUSES.map(() => '---').join('|')}|`);
  for (const b of columns) L.push(`| ${b.id} | ${STATUSES.map((s) => perBackend[b.id][s]).join(' | ')} |`);
  L.push('', '**REFUSED split** (by the first refusal the backend reports; it stops there, so a program counted under std/native may also hit a language feature later):', '', ...columns.map((b) => `- ${splitLine(b, refusalSplit)}`));
  if (invalid) L.push('', `**${invalid} program(s) are INVALID (the reference itself failed without a trap). See the notes.**`);
  const nd = results.filter((r) => r.nondeterministic);
  L.push('', `**Nondeterministic programs: ${nd.length}**${nd.length ? ' (' + nd.map((r) => `\`${r.program}\`: ${r.nondeterministic_reason}`).join('; ') + '). Their cells are NONDETERMINISTIC, not PASS: exact output is not compared, only exit code, trap, line count and the lines that are stable across two reference runs.' : ''}`);
  L.push('', 'PASS = stdout bytes, exit code, trap message and trap line:col all identical to the reference. REFUSED = located E-BACKEND rejection before running (a smaller subset; not a pass). MISMATCH = ran or failed unlocated and differs (always a bug). SKIP = backend unavailable here.', '');
  L.push('## Matrix', '');
  L.push(`| program | reference | ${columns.map((b) => b.id).join(' | ')} |`, `|---|---|${columns.map(() => '---').join('|')}|`);
  for (const r of results) L.push(`| ${r.program} | ${r.reference.summary}${r.invalid ? ' (INVALID)' : ''}${r.nondeterministic ? ' (nondeterministic)' : ''} | ${columns.map((b) => r.cells[b.id].status).join(' | ')} |`);
  const ptrBug = results.filter((r) => columns.some((b) => /integer constant must have integer type/.test(r.cells[b.id].note || '')));
  if (ptrBug.length) L.push('', `**Diagnosis (${ptrBug.length} programs: ${ptrBug.map((r) => '\`' + r.program.replace('conformance/programs/', '') + '\`').join(', ')}):** a ptr-typed optional slot receives an integer constant in the emitted LLVM IR (\`store ptr 5, ptr %t6\`, \`call i64 @ruuf_f(ptr 4)\`), so zig cc rejects the module (llvm and wasm share the lowering). The programs that build but print wrong output (97, 98) read the same slot through a null or mis-typed pointer (SIGSEGV on llvm, empty or 0 on wasm). The fix belongs in the llvm backend's lowering of optional values, not in the programs.`);
  L.push('', '## Known divergences', '');
  L.push('The same source, different behaviour. A program that depends on one of these prints different output on different backends, so it cannot be a cell above: recorded here instead, with the test that holds each side.', '');
  L.push('| what | owns its pixels | aliases one framebuffer | held by |', '|---|---|---|---|');
  for (const d of DIVERGENCES) L.push(`| ${d[0]} | ${d[1]} | ${d[2]} | ${d[3]} |`);
  L.push('', '## Notes on every non-PASS cell', '');
  for (const r of results) {
    if (r.invalid) L.push(`- \`${r.program}\` INVALID: ${r.invalid}`);
    if (r.oracle === 'FAIL') L.push(`- \`${r.program}\` ORACLE-FAIL: ${r.oracle_note}`);
    for (const b of columns) { const c = r.cells[b.id]; if (c.status !== 'PASS' && !(c.status === 'SKIP' && r.invalid && !r.keep_going)) L.push(`- \`${r.program}\` / ${b.id} / ${c.status}: ${c.note}`); }
  }
  L.push('');
  return L.join('\n');
}

const rowsOut = (r) => ({ program: r.program, oracle: r.oracle ?? null, nondeterministic: !!r.nondeterministic, nondeterministic_reason: r.nondeterministic_reason ?? null, reference: r.reference, invalid: r.invalid ?? null, cells: r.cells });
const written = results.map(rowsOut);
if (shardN > 1) {
  // Merge this shard's rows into the stored results: the written files always describe every
  // program run so far on this tree, newest run winning per program.
  const mine = new Set(results.map((r) => r.program));
  try {
    const old = JSON.parse(readFileSync(join(HERE, 'results.json'), 'utf8'));
    for (const r of old.programs ?? []) if (!mine.has(r.program)) written.push(r);
  } catch { /* no prior results yet */ }
  written.sort((a, b) => a.program < b.program ? -1 : 1);
}
if (!noWrite) {
  const summ = summarize(written);
  writeFileSync(join(HERE, 'MATRIX.md'), matrix(written, summ));
  writeFileSync(join(HERE, 'results.json'), JSON.stringify({
    reference: REF, backends: columns.map((b) => ({ id: b.id, ready: b.ready, reason: b.reason })),
    summary: { cells: summ.cellsTotal, total: summ.total, perBackend: summ.perBackend, refusal_split: summ.refusalSplit, invalid_programs: summ.invalid },
    programs: written,
  }, null, 2) + '\n');
}
const { perBackend, total, cellsTotal, refusalSplit } = summarize(results);
const ndn = results.filter((r) => r.nondeterministic);
console.log(`nondeterministic programs: ${ndn.length}${ndn.length ? ' (' + ndn.map((r) => `${r.program}: ${r.nondeterministic_reason}`).join('; ') + ')' : ''}`);
console.log(`conformance: ${results.length} programs x ${columns.length} backends = ${cellsTotal} cells: ${STATUSES.map((s) => `${total[s]} ${s}`).join(', ')}`);
for (const b of columns) console.log(`  ${b.id.padEnd(8)} ${STATUSES.map((s) => `${perBackend[b.id][s]} ${s}`).join(', ')}`);
for (const b of columns) console.log(`  refused split ${splitLine(b, refusalSplit)}`);
for (const r of results) for (const b of columns) if (r.cells[b.id].status === 'MISMATCH') console.log(`MISMATCH ${r.program} [${b.id}]: ${r.cells[b.id].note}`);
for (const r of results) if (r.oracle === 'FAIL') console.log(`ORACLE-FAIL ${r.program}: ${r.oracle_note}`);
process.exit(total.MISMATCH || oracleFails ? 1 : invalid ? 2 : 0);
