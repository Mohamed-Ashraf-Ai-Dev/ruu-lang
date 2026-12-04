// wasm-crash-probe: build a short list of minimal programs to wasm and run each one as a child,
// printing what the child actually did - status, signal, error code, stdout bytes, stderr head.
//
// Why this exists: a whole lane of tests went red with children that die by SIGSEGV, empty
// stdout and empty stderr, and none of it reproduces on a developer box. Guessing at the cause
// from the outside costs hours; this narrows it to one small program on the machine that shows
// the fault, in about two minutes. It is an instrument, not a gate: it prints a DIED line per
// case that died and a summary, and exits 0 either way. Read the log.
//
//   node tools/wasm-crash-probe.mjs                      # every case
//   node tools/wasm-crash-probe.mjs --only=fs_roundtrip   # one case, for bisecting
//   node tools/wasm-crash-probe.mjs --stdin-bytes=1000000 # override the stdin sizes
//
// RUU_ZIG must point at a zig that can compile to wasm32-wasi (the same one the backend uses).
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, appendFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { openSync, closeSync, readFileSync as readText, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasm = getBackend('wasm');

function flag(name) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : undefined;
}
const ONLY = (flag('only') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const STDIN_OVERRIDE = flag('stdin-bytes') ? Number(flag('stdin-bytes')) : undefined;
// A case that hangs tells you less than a case that dies, and a cancelled job tells you nothing:
// the job timeout used to swallow the whole probe before it printed a single CASE line. Every
// case now gets its own deadline, and a case that passes it is reported as HUNG with whatever the
// child had already written.
const CASE_TIMEOUT_MS = Number(flag('case-timeout') ?? 20) * 1000;
// When a case is still alive this long, gdb attaches and takes a backtrace before the kill: a
// process spinning in wasm, one blocked in a host import and one blocked in node's own fs call
// look identical from outside and completely different in the backtrace.
const GDB_AT_MS = Math.min(CASE_TIMEOUT_MS - 2000, Number(flag('gdb-at') ?? 15) * 1000);

// One case per suspected trigger. Keep each program as small as it can be while still doing the
// one thing: a crash in a six-line program names its own cause, a crash in a 200-line one does not.
const CASES = [
  { name: 'print_only', source: 'fn main() {\n  print("hi");\n}\n' },
  {
    name: 'alloc_grow',
    source: 'fn main() {\n  var v: Vec<int64> = Vec::new();\n  var i: int64 = 0;\n  while i < 200000 { v.push(i); i += 1; }\n  var s = "";\n  var j: int64 = 0;\n  while j < 5000 { s = s + "x"; j += 1; }\n  print(to_string(v.len()) + " " + to_string(len(s)));\n}\n',
  },
  {
    name: 'fs_roundtrip',
    source: 'fn main() {\n  match fs::write_text("a.txt", "hello\\n") { Ok(_) => print("wrote"), Err(e) => print(e.code) }\n  match fs::append_text("a.txt", "second") { Ok(_) => print("appended"), Err(e) => print(e.code) }\n  match fs::read_text("a.txt") { Ok(s) => print(to_string(len(s))), Err(e) => print(e.code) }\n  match fs::size("a.txt") { Ok(n) => print(to_string(n)), Err(e) => print(e.code) }\n  match fs::remove_file("a.txt") { Ok(_) => print("removed"), Err(e) => print(e.code) }\n}\n',
  },
  {
    name: 'fs_missing',
    source: 'fn main() {\n  match fs::read_text("nope.txt") { Ok(s) => print("got"), Err(e) => print(e.code) }\n}\n',
  },
  {
    // The two halves of the 58 prefix, apart: "the first fs call of any kind" and "reading a name
    // that is not there". 58 prints false from fs::exists and then reads the same missing file.
    name: 'fs_exists',
    source: 'fn main() {\n  print(to_string(fs::exists("nope.txt")));\n}\n',
  },
  {
    name: 'fs_exists_then_read',
    source: 'fn main() {\n  print(to_string(fs::exists("nope.txt")));\n  match fs::read_text("nope.txt") { Ok(s) => print("got"), Err(e) => print(e.code) }\n}\n',
  },
  {
    // The same read after a successful write: if this one is fine and fs_missing is not, the
    // missing file is the trigger; if both hang, the fs import itself is.
    name: 'fs_write_then_read',
    source: 'fn main() {\n  match fs::write_text("a.txt", "hello\\n") { Ok(_) => print("wrote"), Err(e) => print(e.code) }\n  match fs::read_text("a.txt") { Ok(s) => print(to_string(len(s))), Err(e) => print(e.code) }\n}\n',
  },
  {
    name: 'fs_list',
    source: 'fn main() {\n  match fs::write_text("a.txt", "x") { Ok(_) => print("wrote"), Err(e) => print(e.code) }\n  match fs::list_dir(".") { Ok(v) => print(to_string(v.len())), Err(e) => print(e.code) }\n}\n',
  },
  {
    name: 'io_read_all',
    stdin: 1 << 20,
    source: 'fn main() {\n  match io::read_all() {\n    Ok(s) => print(to_string(string::byte_len(s))),\n    Err(err) => print("err"),\n  }\n}\n',
  },
  {
    name: 'io_read_all_20mb',
    stdin: 20000000,
    source: 'fn main() {\n  match io::read_all() {\n    Ok(s) => print(to_string(string::byte_len(s))),\n    Err(err) => print("err"),\n  }\n}\n',
  },
  {
    name: 'string_pad_cap',
    source: 'fn main() {\n  print("before");\n  print(string::pad_left("x", 30000000, "a"));\n}\n',
  },
  {
    name: 'gc_alloc',
    gc: true,
    source: 'fn main() {\n  var i: int64 = 0;\n  var keep = "";\n  while i < 2000 { keep = keep + "abc"; i += 1; }\n  print(to_string(len(keep)));\n}\n',
  },
  {
    // A program that never finishes, on purpose: the only way to test the probe's own HUNG path -
    // the deadline, the process snapshot, the diagnostic report and its raw stack text - without
    // waiting for the runner to hang. It runs only when named with --only.
    name: 'spin_forever',
    slow: true,
    source: 'fn main() {\n  var i: int64 = 0;\n  while i >= 0 { i += 1; }\n}\n',
  },
  {
    name: 'kvstore',
    file: join(root, 'examples/kvstore.ruu'),
    stdin: 0,
  },
];

function describe(r) {
  const err = r.error ? (r.error.code ?? r.error.message) : 'none';
  const out = r.stdout ?? '';
  const errOut = r.stderr ?? '';
  return `status=${r.status} signal=${r.signal} error=${err} stdout_bytes=${Buffer.byteLength(out)}`
    + ` stdout_head=${JSON.stringify(out.slice(0, 60))} stderr_head=${JSON.stringify(errOut.slice(0, 300))}`;
}

// Run one built program: stdout and stderr go to files, not pipes, so a crash or a kill cannot
// take the lines the child already wrote with it. A deadline kills the case and, just before the
// kill, gdb attaches and takes a backtrace of every thread.
function runChild(dir, outDir, env, stdinFd) {
  return new Promise((resolve) => {
    const outPath = join(dir, 'child.out');
    const errPath = join(dir, 'child.err');
    const outFd = openSync(outPath, 'w');
    const errFd = openSync(errPath, 'w');
    const child = spawn(process.execPath, [
      '--no-warnings', '--report-on-signal', '--report-signal=SIGSEGV',
      `--report-directory=${dir}`, '--report-filename=report.json',
      join(outDir, 'program.mjs'),
    ], { cwd: outDir, env, stdio: [stdinFd === null ? 'ignore' : stdinFd, outFd, errFd] });
    let timedOut = false;
    let diag = '';
    let gdb = '';
    let gdbDone = false;
    const attach = () => {
      if (gdbDone || child.exitCode !== null) return;
      gdbDone = true;
      const g = spawnSync('gdb', ['-batch', '-nx', '-ex', 'thread apply all bt 15', '-p', String(child.pid)], { encoding: 'utf8', timeout: 15000 });
      gdb = g ? `${g.stdout ?? ''}${g.stderr ?? ''}`.trim() : '';
      if (!gdb) gdb = 'gdb-unavailable';
    };
    const gdbTimer = setTimeout(attach, Math.max(1000, GDB_AT_MS));
    // When gdb cannot attach (ptrace_scope on a hosted runner refuses), fall back to the child's
    // own diagnostic report: --report-on-signal is armed for SIGSEGV, so sending it makes node
    // write report.json - JS stack, native stack, memory - before the process dies. That is a
    // backtrace without ptrace, and it is the only one available on a runner that forbids gdb.
    const reportTimer = setTimeout(() => {
      if (child.exitCode !== null) return;
      if (gdb && gdb !== 'gdb-unavailable') return;
      try { child.kill('SIGSEGV'); } catch {}
    }, Math.max(800, Math.floor(CASE_TIMEOUT_MS * 0.6)));
    // What the child was doing when the deadline came: resident size, threads, the cgroup's own
    // memory accounting, and which kernel wait each thread is parked in. A write that never
    // returns and a thread starved of memory look identical from outside and completely different
    // in wchan and memory.events.
    const snapshot = () => {
      const pid = child.pid;
      const read = (p) => { try { return readText(p, 'utf8'); } catch { return ''; } };
      const out = [];
      const st = read(`/proc/${pid}/status`);
      for (const key of ['VmRSS', 'VmSize', 'VmSwap', 'Threads']) {
        const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(st);
        if (m) out.push(`${key}=${m[1].trim()}`);
      }
      const cg = read(`/proc/${pid}/cgroup`).trim().split('\n').filter(Boolean).pop() ?? '';
      if (cg) {
        const rel = cg.split(':').pop();
        for (const f of ['memory.current', 'memory.events', 'memory.max', 'cpu.stat']) {
          const v = read(`/sys/fs/cgroup${rel}/${f}`).trim().replace(/\n/g, ';');
          if (v) out.push(`${f}=${v.slice(0, 200)}`);
        }
      }
      const tasks = (() => { try { return readdirSync(`/proc/${pid}/task`); } catch { return []; } })();
      const waits = tasks.map((t) => `${t}:${read(`/proc/${pid}/task/${t}/wchan`).trim() || '?'}`).slice(0, 8);
      if (waits.length) out.push(`wchan=${waits.join(',')}`);
      return out.join(' ');
    };
    const killTimer = setTimeout(() => {
      timedOut = true;
      diag = snapshot();
      child.kill('SIGKILL');
    }, CASE_TIMEOUT_MS);

    child.on('close', (code, signal) => {
      clearTimeout(killTimer);
      clearTimeout(gdbTimer);
      clearTimeout(reportTimer);
      closeSync(outFd); closeSync(errFd);
      let stdout = '', stderr = '';
      try { stdout = readText(outPath, 'utf8'); } catch {}
      try { stderr = readText(errPath, 'utf8'); } catch {}
      resolve({ status: code, signal, error: null, stdout, stderr, timedOut, gdb, diag });
    });
    child.on('error', (e) => {
      clearTimeout(killTimer); clearTimeout(gdbTimer);
      closeSync(outFd); closeSync(errFd);
      resolve({ status: null, signal: null, error: e, stdout: '', stderr: '', timedOut, gdb });
    });
  });
}

async function runCase(c) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-probe-'));
  const src = c.file ? readFileSync(c.file, 'utf8') : c.source;
  const prog = join(dir, 'p.ruu');
  writeFileSync(prog, src);
  const buildEnv = { ...process.env };
  if (c.gc) buildEnv.RUU_WASM_GC = '1';
  let artifact;
  const prevEnv = process.env.RUU_WASM_GC;
  if (c.gc) process.env.RUU_WASM_GC = '1';
  try {
    const { optimized } = compileFileToIr(prog);
    artifact = wasm.emit(optimized);
  } catch (e) {
    return { line: `CASE ${c.name} BUILD-FAILED ${JSON.stringify(String(e.message).slice(0, 300))}`, died: false, buildFailed: true };
  } finally {
    if (c.gc) { if (prevEnv === undefined) delete process.env.RUU_WASM_GC; else process.env.RUU_WASM_GC = prevEnv; }
  }
  const outDir = join(dir, 'out');
  mkdirSync(outDir);
  for (const f of artifact.files) writeFileSync(join(outDir, f.path), f.contents);
  const bytes = STDIN_OVERRIDE ?? c.stdin ?? 0;
  // The child's stdin is a file, not a pipe: 20 MB pushed through a pipe can take the parent down
  // with the child (EPIPE, or the write itself), and a probe that dies while measuring a case
  // measures nothing.
  let stdinFd = null;
  if (bytes > 0) {
    const p = join(dir, 'stdin.bin');
    writeFileSync(p, Buffer.alloc(bytes, 97));
    stdinFd = openSync(p, 'r');
  }
  // Node's own diagnostic report is the one thing that can name a native fault from inside a
  // child: it is written when the process dies by a signal, and it carries the native stack and
  // the JS frames. Without it a SIGSEGV on CI is a bare "signal=SIGSEGV" and nothing else.
  const reportPath = join(dir, 'report.json');
  const r = await runChild(dir, outDir, buildEnv, stdinFd);
  if (stdinFd !== null) { try { closeSync(stdinFd); } catch {} }
  const died = r.signal !== null || r.status === null;
  const verdict = r.timedOut ? 'HUNG' : (died ? 'DIED' : 'ok');
  let line = `CASE ${c.name} ${verdict} ${describe(r)}`;
  // Where the child ran and what it took for its filesystem root: a missing-file read that blocks
  // on one machine and not another is a path-resolution difference until it is proven otherwise.
  // The runtime resolves its filesystem root as RUU_FS_ROOT || the root it was handed || cwd
  // (compiler/backend/runtime.js); print that value, not just the env var, so a runner whose
  // root lands somewhere unexpected says so in the CASE line.
  line += ` cwd=${outDir} fs_root=${JSON.stringify(buildEnv.RUU_FS_ROOT ?? '(unset)')} fs_root_resolved=${resolve(buildEnv.RUU_FS_ROOT ?? outDir)}`;
  if (r.timedOut) line += ` last_stdout=${JSON.stringify(r.stdout.slice(-300))} last_stderr=${JSON.stringify(r.stderr.slice(-300))}`;
  if (r.diag) line += ` diag=${JSON.stringify(r.diag.slice(0, 900))}`;
  if (r.gdb) line += ` gdb=${JSON.stringify(r.gdb.slice(0, 900))}`;
  if (died) {
    // Re-run the same child with the harness tracing every host import: the last trace line names
    // the import that was running and the wasm memory size at that moment, which is the one fact a
    // bare signal does not carry.
    // The trace rerun has its own deadline: it re-runs the same program, so if the program hangs
    // this rerun hangs too, and without a timeout it hung the probe itself - the instrument
    // waiting for ever on the thing it is measuring.
    const tr = spawnSync(process.execPath, ['--no-warnings', join(outDir, 'program.mjs')], {
      input: stdinFd === null ? undefined : readFileSync(join(dir, 'stdin.bin')),
      encoding: 'utf8', maxBuffer: 1 << 26, cwd: outDir, env: { ...buildEnv, RUU_WASM_TRACE: '1' },
      timeout: CASE_TIMEOUT_MS, killSignal: 'SIGKILL',
    });
    const traces = String(tr.stderr ?? '').split('\n').filter((l) => l.startsWith('trace '));
    line += ` trace_rerun_status=${tr.status} trace_rerun_signal=${tr.signal} trace_lines=${traces.length}`
      + ` trace_last=${JSON.stringify(traces.slice(-5).join(' | ').slice(0, 600))}`;
  }
  if (died || r.timedOut) {
    // The report is written while the process is dying, so it can be truncated: wait for its size
    // to stop growing, then read it as text. JSON.parse on a half-written report was throwing
    // away the one stack we had.
    for (let i = 0; i < 40; i++) {
      let a = -1, b = 0;
      try { a = readFileSync(reportPath).length; } catch { break; }
      await new Promise((r2) => setTimeout(r2, 100));
      try { b = readFileSync(reportPath).length; } catch { b = 0; }
      if (a === b && a > 0) break;
    }
    try {
      const raw = readText(reportPath, 'utf8');
      const grab = (name) => {
        const at = raw.indexOf(name);
        if (at < 0) return '';
        return raw.slice(at, at + 1600).replace(/\\n/g, ' | ').slice(0, 1200);
      };
      line += ` report_size=${raw.length} report_js=${JSON.stringify(grab('javascriptStack'))} report_native=${JSON.stringify(grab('nativeStack'))}`;
    } catch (e) {
      line += ` report=none (${String(e.message).slice(0, 80)})`;
    }
    try {
      const rep = JSON.parse(readFileSync(reportPath, 'utf8'));
      const frames = (rep.javascriptStack && rep.javascriptStack.stack) || '';
      const native = rep.nativeStack || [];
      const head = String(native).split('\n').slice(0, 12).join(' | ');
      line += ` report_trigger=${rep.header && rep.header.event} report_frames=${JSON.stringify(frames.slice(0, 300))}`
        + ` report_native=${JSON.stringify(head.slice(0, 600))}`
        + ` report_mem=${JSON.stringify((rep.javascriptHeap && JSON.stringify(rep.javascriptHeap)) || '')}`;
    } catch (e) {
      line += ` report=none (${String(e.message).slice(0, 80)})`;
    }
  }
  return { line, died };
}

// The deliberately hanging case is opt-in: a default run must not spend its deadline on it.
const cases = ONLY.length ? CASES.filter((c) => ONLY.includes(c.name)) : CASES.filter((c) => !c.slow);
if (!cases.length) {
  console.log(`no cases matched --only=${ONLY.join(',')}; known: ${CASES.map((c) => c.name).join(',')}`);
  process.exit(0);
}
// Every line also goes straight to PROBE_LOG when the workflow sets one. console.log through a
// pipe is buffered in node, and a cancelled job loses whatever had not been flushed - which is how
// a probe that printed nothing looked like a probe that hung before its first line. A file written
// synchronously cannot be lost that way.
// A one-case child writes to stdout only: its line reaches the log through the parent, once.
const LOG = flag('run-one') ? null : process.env.PROBE_LOG;
function emit(line) {
  console.log(line);
  if (LOG) { try { appendFileSync(LOG, line + '\n'); } catch {} }
}

const RUN_ONE = flag('run-one');
if (RUN_ONE) {
  // Child mode: one case, in this process, so the parent survives whatever this case does.
  const one = CASES.filter((c) => c.name === RUN_ONE);
  if (!one.length) { emit(`CASE ${RUN_ONE} UNKNOWN`); process.exit(0); }
  const res = await runCase(one[0]);
  emit(res.line);
  process.exit(0);
}

// Every case runs in its own process. The probe used to run them in one, and a case that took the
// probe down ended the whole run with the remaining cases unmeasured - which is what happened on
// the runner with the 20 MB stdin case.
const results = [];
for (const c of cases) {
  const args = [fileURLToPath(import.meta.url), `--run-one=${c.name}`, `--case-timeout=${CASE_TIMEOUT_MS / 1000}`];
  if (STDIN_OVERRIDE !== undefined) args.push(`--stdin-bytes=${STDIN_OVERRIDE}`);
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1 << 28, env: process.env });
  const out = String(r.stdout ?? '').trim();
  if (out) { for (const line of out.split('\n')) emit(line); }
  const ok = r.status === 0 && out.startsWith('CASE ');
  if (!ok) {
    emit(`CASE ${c.name} PROBE-DIED status=${r.status} signal=${r.signal} stderr_head=${JSON.stringify(String(r.stderr ?? '').slice(0, 200))}`);
    results.push({ line: `CASE ${c.name} PROBE-DIED`, died: true });
  } else {
    results.push({ line: out.split('\n')[0], died: / (DIED|HUNG|PROBE-DIED) /.test(out) });
  }
}
const died = results.filter((r) => r.died).length;
const failed = results.filter((r) => r.buildFailed).length;
emit(`SUMMARY cases=${results.length} died=${died} build_failed=${failed} node=${process.version} zig=${process.env.RUU_ZIG ?? '(unset)'}`);
const summaryFile = process.env.GITHUB_STEP_SUMMARY;
if (summaryFile) {
  const rows = ['| case | result | detail |', '| --- | --- | --- |',
    ...results.map((r) => {
      const m = /^CASE (\S+) (\S+) (.*)$/.exec(r.line);
      const name = m ? m[1] : '?';
      const verdict = m ? m[2] : '?';
      const detail = (m ? m[3] : r.line).replace(/\|/g, '\\|').slice(0, 300);
      return `| ${name} | ${verdict} | ${detail} |`;
    })];
  writeFileSync(summaryFile, rows.join('\n') + `\n\ncases=${results.length} died=${died} build_failed=${failed} node=${process.version}\n`, { flag: 'a' });
}
process.exit(0);
