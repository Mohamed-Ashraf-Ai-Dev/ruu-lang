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
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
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

function runCase(c) {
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
  const input = bytes > 0 ? Buffer.alloc(bytes, 97) : undefined;
  // Node's own diagnostic report is the one thing that can name a native fault from inside a
  // child: it is written when the process dies by a signal, and it carries the native stack and
  // the JS frames. Without it a SIGSEGV on CI is a bare "signal=SIGSEGV" and nothing else.
  const reportPath = join(dir, 'report.json');
  const r = spawnSync(process.execPath, [
    '--no-warnings', '--report-on-signal', '--report-signal=SIGSEGV',
    `--report-directory=${dir}`, '--report-filename=report.json',
    join(outDir, 'program.mjs'),
  ], {
    input, encoding: 'utf8', maxBuffer: 1 << 26, cwd: outDir, env: buildEnv,
  });
  const died = r.signal !== null || r.status === null;
  let line = `CASE ${c.name} ${died ? 'DIED' : 'ok'} ${describe(r)}`;
  if (died) {
    // Re-run the same child with the harness tracing every host import: the last trace line names
    // the import that was running and the wasm memory size at that moment, which is the one fact a
    // bare signal does not carry.
    const tr = spawnSync(process.execPath, ['--no-warnings', join(outDir, 'program.mjs')], {
      input, encoding: 'utf8', maxBuffer: 1 << 26, cwd: outDir, env: { ...buildEnv, RUU_WASM_TRACE: '1' },
    });
    const traces = String(tr.stderr ?? '').split('\n').filter((l) => l.startsWith('trace '));
    line += ` trace_rerun_status=${tr.status} trace_rerun_signal=${tr.signal} trace_lines=${traces.length}`
      + ` trace_last=${JSON.stringify(traces.slice(-5).join(' | ').slice(0, 600))}`;
  }
  if (died) {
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

const cases = ONLY.length ? CASES.filter((c) => ONLY.includes(c.name)) : CASES;
if (!cases.length) {
  console.log(`no cases matched --only=${ONLY.join(',')}; known: ${CASES.map((c) => c.name).join(',')}`);
  process.exit(0);
}
const results = [];
for (const c of cases) {
  const res = runCase(c);
  console.log(res.line);
  results.push(res);
}
const died = results.filter((r) => r.died).length;
const failed = results.filter((r) => r.buildFailed).length;
console.log(`SUMMARY cases=${results.length} died=${died} build_failed=${failed} node=${process.version} zig=${process.env.RUU_ZIG ?? '(unset)'}`);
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
