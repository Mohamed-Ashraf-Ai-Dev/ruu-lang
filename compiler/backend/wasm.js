// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// WebAssembly backend: the same lowering as the llvm backend, assembled for
// wasm32-wasi and linked with the same C runtime, so a compiled program keeps its
// checked arithmetic and its trap messages.
//
// The artifact is program.ll (the LLVM IR), program.wasm (the module) and program.mjs,
// a harness that runs the module on node's WASI implementation, forwarding stdout,
// stderr and the exit code. `node program.mjs` is all it takes; there is no Ruu or zig
// involvement at run time.
//
// The accepted subset is exactly the llvm backend's: anything it refuses, this refuses,
// because they share one code generator (compiler/backend/llvm.js).

import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UnsupportedByBackend, BackendEnvironmentRefusal } from './errors.js';
import { pipeGone } from './pipe_gone.js';
import { llvmInternals } from './llvm.js';
import { sourceDir as sourceDirOf } from './js.js';
import { wasmHtml } from './wasm_html.js';
import { ruuWasmImports } from './wasm_host.js';

const { Generator, RUU_RT_C, findZig, fsDefines, fsRootDef, capDefines, minizWasmArchive, minizUses, MINIZ_INC, pcre2WasmArchive, pcre2Uses, PCRE2_INC } = llvmInternals;

// The four harnesses below all decide "the reader of this stream is gone" in order to end a run at
// 141. They are emitted text, so they cannot import the compiler: the predicate's own source
// (compiler/backend/pipe_gone.js) is written into each of them with pipeGone.toString(), which
// keeps one definition of which errno means that instead of four that can drift apart.
//
// The harness is copied verbatim into the build output, so it must not import anything
// beyond node builtins. It reads program.wasm from its own directory.
const HARNESS = `// Runs the wasm32-wasi program built by \`ruu build --backend=wasm\`.
import { readFileSync, writeSync, readSync } from 'node:fs';
import { isMainThread, Worker } from 'node:worker_threads';
if (isMainThread) {
 process.stdout._handle?.setBlocking?.(true);process.stderr._handle?.setBlocking?.(true);
 // The parent forwards the worker's output to its own stdout. A write that returns 0 without
 // throwing used to spin here for ever with no wait at all - a busy loop in the parent, which
 // looks exactly like a program that printed everything and then hung. Bound it, like fd_write.
 // The parent's own streams can lose their reader too: the worker's output arrives here and is
 // written on to the process's stdout. A closed stdout ends the run as SIGPIPE would, 141 and
 // silent; a closed stderr is ignored, because stderr is not the output the reader asked for.
 // A closed reader is not always reported as EPIPE: Node surfaces ECONNRESET when the other end
 // goes away mid-write, and ERR_STREAM_DESTROYED when the stream was destroyed under it. All three
 // mean the same thing here - the reader is gone - and treating only EPIPE as that turned a closed
 // pipe into a harness crash with an exit code of 70. Which codes count is decided in one place,
 // compiler/backend/pipe_gone.js, and the harness cannot import it, so its source is written in.
 const pipeGone=${pipeGone.toString()};
 const parentPipe=(fd)=>(error)=>{if(pipeGone(error)){if(fd===1)process.exit(141);return;}throw error;};
 process.stdout.on('error',parentPipe(1));process.stderr.on('error',parentPipe(2));
 const nap=new Int32Array(new SharedArrayBuffer(4));
 const dead={1:false,2:false};
 const forward=(fd,data)=>{if(dead[fd])return;let at=0,stall=0;while(at<data.length){try{const n=writeSync(fd,data,at,data.length-at);if(!n){if(++stall>2000)throw new Error('forwarding output made no progress on fd '+fd+' at '+at+' of '+data.length+' bytes');Atomics.wait(nap,0,0,1);continue;}stall=0;at+=n;}catch(error){if(pipeGone(error)){if(fd===2){dead[2]=true;return;}process.exit(141);}if(error?.code==='EINTR'){if(++stall>2000)throw new Error('forwarding output kept hitting EINTR on fd '+fd);continue;}throw error;}}};
 const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), resourceLimits: { stackSizeMb: 64 }, stdout: true, stderr: true });
 const drained=stream=>new Promise(resolve=>stream.on('end',resolve));
 const stdoutDone=drained(worker.stdout),stderrDone=drained(worker.stderr);
 worker.stdout.on('data',data=>forward(1,data));worker.stderr.on('data',data=>forward(2,data));
 worker.on('error', error => { console.error(error.message); process.exitCode = 1; });
 const code=await new Promise(resolve => worker.on('exit', resolve));
 // A worker that dies by a signal can leave its stdio streams open for good: awaiting 'end' on
 // them then hangs the parent with every byte the program printed already written, which is the
 // shape of "printed nothing and never exits" on CI, and it is the parent that hangs, not the
 // program. Wait a bounded moment for the pipes, then leave with what is already out.
 await Promise.race([Promise.all([stdoutDone,stderrDone]), new Promise(resolve => setTimeout(resolve, 500))]);
 // exit gives undefined when the worker was killed by a signal, and an undefined exitCode means
 // success: a crashed program must not be reported as one that ran and printed nothing.
 process.exitCode=(typeof code==='number')?code:1;
} else {
// node:wasi prints an ExperimentalWarning when it is imported; that warning is about
// the platform, not this program, so it is filtered here and everything else still prints.
const wasiEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => { if (!String(warning).includes('WASI')) wasiEmitWarning(warning, ...args); };
const { WASI } = await import('node:wasi');
process.emitWarning = wasiEmitWarning;
const wasi = new WASI({ version: 'preview1', args: ['program', ...process.argv.slice(2)], env: { ...process.env, RUU_CWD: process.cwd() }, preopens: { '/': '/' }, returnOnExit: true });
const bytes = readFileSync(new URL('./program.wasm', import.meta.url));
let memory;
const imports={...wasi.wasiImport};
const sleep=new Int32Array(new SharedArrayBuffer(4));
const pipeGone=${pipeGone.toString()};
const originalWrite=imports.fd_write;
imports.fd_write=(fd,iovs,count,written)=>{
 if(fd!==1 && fd!==2)return originalWrite(fd,iovs,count,written);
 const view=new DataView(memory.buffer);let total=0;
 for(let i=0;i<count;i++){
  const ptr=view.getUint32(iovs+i*8,true),len=view.getUint32(iovs+i*8+4,true);
  let offset=0;
  // A write that neither advances nor fails would spin here for ever: the program looks like it
  // blocked inside fd_write, with everything it printed already written. Give the retry a
  // deadline and turn a stuck write into an error that names itself.
  let spins=0;
  while(offset<len){
   try{const n=writeSync(fd,new Uint8Array(memory.buffer,ptr+offset,len-offset));if(!n){if(++spins>2000)throw new Error('fd_write made no progress on fd '+fd+' at '+offset+' of '+len+' bytes');Atomics.wait(sleep,0,0,1);continue;}spins=0;offset+=n;total+=n;}
   catch(error){
    if(error?.code==='EAGAIN'||error?.code==='EINTR'){if(++spins>2000)throw new Error('fd_write kept returning '+error.code+' on fd '+fd+' at '+offset+' of '+len+' bytes');Atomics.wait(sleep,0,0,1);continue;}
    // A reader that closed the pipe ends the program the way SIGPIPE ends a native one: 128+13,
    // silently. stderr is not the program's output, so a closed stderr is ignored and the run
    // continues, which keeps a program whose stderr reader left from stopping.
    if(pipeGone(error)){if(fd===2){total+=len-offset;offset=len;continue;}process.exit(141);}
    view.setUint32(written,total,true);
    // Returning an error code here would drop the line: the C library gives up on the first
    // failed write, so the program would exit 0 with empty or truncated output and nothing on
    // stderr - a silent wrong answer. Throw, so the failure names itself.
    throw new Error('writing to fd '+fd+' failed after '+total+' bytes: '+(error&&(error.code||error.message)||error));
   }
  }
 }
 view.setUint32(written,total,true);return 0;
};
// fd_read is done here, not left to node:wasi. node:wasi keeps its own view of the wasm
// memory; when the program grows the heap mid-read (a 20 MB read at a small initial memory)
// that view goes stale and the host dies inside fd_read with no error of its own.
// Reading with a fresh view on every call, exactly like fd_write above, keeps it correct.
const originalRead=imports.fd_read;
imports.fd_read=(fd,iovs,count,read)=>{
 if(fd!==0)return originalRead(fd,iovs,count,read);
 let total=0;
 for(let i=0;i<count;i++){
  const view=new DataView(memory.buffer);
  const ptr=view.getUint32(iovs+i*8,true),len=view.getUint32(iovs+i*8+4,true);
  if(!len)continue;
  let n=0;
  for(let spins=0;;spins++){
   try{n=readSync(0,new Uint8Array(memory.buffer,ptr,len),0,len,null);break;}
   catch(error){
    if(error?.code==='EAGAIN'||error?.code==='EINTR'){if(spins>2000){new DataView(memory.buffer).setUint32(read,total,true);return 0;}Atomics.wait(sleep,0,0,1);continue;}
    if(error?.code==='EOF'){n=0;break;}
    throw new Error('reading fd 0 failed after '+total+' bytes: '+(error&&(error.code||error.message)||error));
   }
  }
  total+=n;
  // A short read means the buffer is empty right now: report what arrived, as a pipe does.
  if(n<len)break;
 }
 new DataView(memory.buffer).setUint32(read,total,true);
 return 0;
};
// RUU_WASM_TRACE=1 logs every host import call and the wasm memory size to stderr before it
// runs. A crash inside a child leaves no stack and no stderr of its own, so the last line here is
// what names the import and the memory state it died in.
if(process.env.RUU_WASM_TRACE){
 const pages=()=>{try{return memory?memory.buffer.byteLength/65536:0;}catch(e){return -1;}};
 for(const k of Object.keys(imports)){
  const f=imports[k];
  imports[k]=(...a)=>{try{writeSync(2,'trace '+k+' pages='+pages()+' args='+a.join(',')+'\\n');}catch(e){}
   const r=f(...a);
   // The done line is what says whether a hang is inside the import or after it: with only
   // the enter line, a last line of "trace fd_write" cannot tell the two apart.
   try{writeSync(2,'trace '+k+' done pages='+pages()+'\\n');}catch(e){}
   return r;};
 }
}
const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: imports });
memory=instance.exports.memory;
// A program that never runs must not look like a program that ran and printed nothing: name
// the failure on stderr and use an exit code no test expects.
try { process.exitCode = wasi.start(instance); }
catch (error) { process.stderr.write('harness: the program did not finish: ' + (error && (error.stack || error.message) || String(error)) + '\\n'); process.exitCode = 70; }
}
`;

// A reactor module has exports instead of _start. This harness initializes it, runs the
// program's main once (ruu_main) and exits with its code; calling the exports is the host's job.
const REACTOR_HARNESS = `// Runs the wasm32-wasi reactor built by \`ruu build --backend=wasm\` (a program with export fn).
import { readFileSync, writeSync, readSync } from 'node:fs';
// node:wasi prints an ExperimentalWarning when it is imported; that warning is about
// the platform, not this program, so it is filtered here and everything else still prints.
const wasiEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => { if (!String(warning).includes('WASI')) wasiEmitWarning(warning, ...args); };
const { WASI } = await import('node:wasi');
process.emitWarning = wasiEmitWarning;
const wasi = new WASI({ version: 'preview1', args: [], env: { RUU_CWD: process.cwd() }, preopens: { '/': '/' }, returnOnExit: true });
const bytes = readFileSync(new URL('./program.wasm', import.meta.url));
let memory = null;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const pipeGone = ${pipeGone.toString()};
// A pipe can be full: writeSync then throws EAGAIN or writes only part, and the C library gives up
// on the first short or failed write, which truncated piped output. Keep going until all is out.
const fdWrite = (fd, iovs, iovsLen, nwritten) => {
 if (fd !== 1 && fd !== 2) return wasi.wasiImport.fd_write(fd, iovs, iovsLen, nwritten);
 const view = new DataView(memory.buffer);
 let total = 0;
 for (let i = 0; i < iovsLen; i++) {
  const ptr = view.getUint32(iovs + i * 8, true);
  const len = view.getUint32(iovs + i * 8 + 4, true);
  const chunk = new Uint8Array(memory.buffer, ptr, len);
  let off = 0;
  // Same deadline as the program harness: a write that stops making progress must become an
  // error, not a hang.
  let spins = 0;
  while (off < len) {
   try { const n = writeSync(fd, chunk, off, len - off); if (!n) { if (++spins > 2000) throw new Error('fd_write made no progress on fd ' + fd + ' at ' + off + ' of ' + len + ' bytes'); Atomics.wait(sleeper, 0, 0, 1); continue; } spins = 0; off += n; }
   catch (e) {
    if (e.code === 'EAGAIN' || e.code === 'EINTR') { if (++spins > 2000) throw new Error('fd_write kept returning ' + e.code + ' on fd ' + fd + ' at ' + off + ' of ' + len + ' bytes'); Atomics.wait(sleeper, 0, 0, 1); continue; }
    // A reader that closed the pipe ends the program the way SIGPIPE ends a native one: 141,
    // silently. A closed stderr is ignored: stderr is not the output the reader asked for.
    if (pipeGone(e)) { if (fd === 2) { total += len - off; off = len; continue; } process.exit(141); }
    // A dropped write is a silent wrong answer, not an exit code: throw so it is visible.
    view.setUint32(nwritten, total, true);
    throw new Error('writing to fd ' + fd + ' failed after ' + total + ' bytes: ' + (e.code || e.message || e));
   }
  }
  total += len;
 }
 view.setUint32(nwritten, total, true);
 return 0;
};
// fd_read is the harness's own for the same reason as fd_write: node:wasi's view of the wasm
// memory goes stale when the program grows the heap mid-read, and the host dies or hangs with no
// error of its own. A fresh view per call is safe across a grow.
const fdRead = (fd, iovs, iovsLen, nread) => {
 if (fd !== 0) return wasi.wasiImport.fd_read(fd, iovs, iovsLen, nread);
 let total = 0;
 for (let i = 0; i < iovsLen; i++) {
  const view = new DataView(memory.buffer);
  const ptr = view.getUint32(iovs + i * 8, true);
  const len = view.getUint32(iovs + i * 8 + 4, true);
  if (!len) continue;
  let n = 0;
  for (let spins = 0; ; spins++) {
   try { n = readSync(0, new Uint8Array(memory.buffer, ptr, len), 0, len, null); break; }
   catch (e) {
    if (e.code === 'EAGAIN' || e.code === 'EINTR') { if (spins > 2000) { new DataView(memory.buffer).setUint32(nread, total, true); return 0; } Atomics.wait(sleeper, 0, 0, 1); continue; }
    if (e.code === 'EOF') { n = 0; break; }
    throw new Error('reading fd 0 failed after ' + total + ' bytes: ' + (e.code || e.message || e));
   }
  }
  total += n;
  if (n < len) break;
 }
 new DataView(memory.buffer).setUint32(nread, total, true);
 return 0;
};
const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: { ...wasi.wasiImport, fd_write: fdWrite, fd_read: fdRead } });
memory = instance.exports.memory;
try {
 wasi.initialize(instance);
 process.exit(instance.exports.ruu_main());
} catch (error) {
 process.stderr.write('harness: the program did not finish: ' + (error && (error.stack || error.message) || String(error)) + '\\n');
 process.exit(70);
}
`;

// A program with extern "js" imports. The harness reads program.imports.json (the manifest) and
// ./host.mjs, whose default export is an object of plain JS host functions (same names and
// JS-value types the js backend's globalThis.ruuHost uses). host.out / host.err default to
// stdout / stderr. Written by the compiler; host.mjs is the embedder's to provide.
const hostHarness = () => `// Runs the wasm32-wasi program with host imports, built by \`ruu build --backend=wasm\`.
import { readFileSync, existsSync, readSync, writeSync } from 'node:fs';
${ruuWasmImports.toString().replace('export function', 'function')}
// node:wasi prints an ExperimentalWarning when it is imported; that warning is about
// the platform, not this program, so it is filtered here and everything else still prints.
const wasiEmitWarning = process.emitWarning;
process.emitWarning = (warning, ...args) => { if (!String(warning).includes('WASI')) wasiEmitWarning(warning, ...args); };
const { WASI } = await import('node:wasi');
process.emitWarning = wasiEmitWarning;

const here = (f) => new URL(f, import.meta.url);
const manifest = JSON.parse(readFileSync(here('./program.imports.json'), 'utf8'));
const user = existsSync(here('./host.mjs')) ? (await import(here('./host.mjs').href)).default : {};
const host = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s), ...user };
const wasi = new WASI({ version: 'preview1', args: [], env: { RUU_CWD: process.cwd() }, preopens: { '/': '/' }, returnOnExit: true });
const module = await WebAssembly.compile(readFileSync(here('./program.wasm')));
host.exports = () => instance.exports; // for hosts that measure or poke the module
const ruu = ruuWasmImports(manifest, host, () => instance.exports);
// Both stdio directions are the harness's own: node:wasi's view of the wasm memory goes stale
// when the program grows the heap inside a call, which crashes or hangs the host.
const pipeGone = ${pipeGone.toString()};
const stdio = (memory) => ({
 fd_read: (fd, iovs, iovsLen, nread) => {
  if (fd !== 0) return wasi.wasiImport.fd_read(fd, iovs, iovsLen, nread);
  let total = 0;
  for (let i = 0; i < iovsLen; i++) {
   const view = new DataView(memory.buffer);
   const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
   if (!len) continue;
   let n = 0;
   try { n = readSync(0, new Uint8Array(memory.buffer, ptr, len), 0, len, null); }
   catch (e) { if (e.code === 'EOF') n = 0; else throw new Error('reading fd 0 failed after ' + total + ' bytes: ' + (e.code || e.message || e)); }
   total += n;
   if (n < len) break;
  }
  new DataView(memory.buffer).setUint32(nread, total, true);
  return 0;
 },
 fd_write: (fd, iovs, iovsLen, nwritten) => {
  const view = new DataView(memory.buffer);
  let total = 0;
  for (let i = 0; i < iovsLen; i++) {
   const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
   let off = 0;
   while (off < len) {
    let n = 0;
    try { n = writeSync(fd, new Uint8Array(memory.buffer, ptr + off, len - off)); }
    catch (e) {
     // A closed stdout ends the program as SIGPIPE ends a native one: 141, silently. A closed
     // stderr is ignored, so the program keeps running.
     if (pipeGone(e)) { if (fd === 2) { total += len - off; off = len; continue; } process.exit(141); }
     throw e;
    }
    if (!n) throw new Error('fd_write made no progress on fd ' + fd + ' at ' + off + ' of ' + len + ' bytes');
    off += n; total += n;
   }
  }
  new DataView(memory.buffer).setUint32(nwritten, total, true);
  return 0;
 },
});
let instance;
const memoryProxy = { get buffer() { return instance.exports.memory.buffer; } };
const stdioImports = stdio(memoryProxy);
instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: { ...wasi.wasiImport, ...stdioImports }, ruu });
wasi.initialize(instance);
const code = instance.exports.ruu_main();
if (host.run) await host.run(instance);
process.exit(code);
`;

export default {
  id: 'wasm',
  target: 'a WebAssembly module (wasm32-wasi) plus a node harness that runs it',
  status: 'works',
  summary: 'Compiles to WebAssembly through the llvm backend\'s lowering; runs on node:wasi.',
  coverage: ['everything the llvm backend accepts (they share one code generator)'],
  rejects: ['everything the llvm backend refuses'],
  executable: false,

  available() {
    if (!findZig()) return { ok: false, reason: 'zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)' };
    try {
      const v = execFileSync(process.execPath, ['--version'], { encoding: 'utf8' });
      const major = Number(v.trim().replace(/^v/, '').split('.')[0]);
      if (major < 20) return { ok: false, reason: `node:wasi needs node 20 or later; this is ${v.trim()}` };
    } catch {
      return { ok: false, reason: 'cannot run node to check for node:wasi' };
    }
    return { ok: true };
  },

  emit(unit, opts = {}) {
    if (opts.target && opts.target !== 'host' && opts.target !== 'wasm32-wasi' && opts.target !== 'html') {
      throw new BackendEnvironmentRefusal('wasm', `the wasm backend only builds wasm32-wasi; --target '${opts.target}' belongs to --backend=llvm`);
    }
    const zig = findZig();
    if (!zig) throw new BackendEnvironmentRefusal('wasm', 'zig cc toolchain not found on this machine');
    opts = { ...opts, srcDir: opts.srcDir ?? sourceDirOf(unit.program) };
    let ll, gen;
    // The collector is a build flag (RUU_WASM_GC=1, or opts.gc), off by default. It needs a page build (host
    // imports) and no `export fn`: an export hands pointers to the host that it would not know to root.
    const gcWanted = !!(opts.gc || process.env.RUU_WASM_GC === '1');
    try {
      gen = new Generator(unit.env, { wasmExports: true, wasm: true, noNet: true, gc: gcWanted });
      ll = gen.program(unit.program);
    } catch (e) {
      // The shared lowering still says 'llvm'; the refusal must name the backend the user asked for.
      if (e instanceof UnsupportedByBackend && e.backend === 'llvm') {
        throw new UnsupportedByBackend('wasm', { type: e.nodeType, line: e.line, col: e.col }, e.message.replace(/^llvm cannot compile [^:]+? at \d+:\d+: |^llvm cannot compile [^:]+?: /, '').replace(/\bllvm backend\b/g, 'wasm backend'));
      }
      throw e;
    }
    const dir = mkdtempSync(join(tmpdir(), 'ruu-wasm-'));
    try {
      writeFileSync(join(dir, 'program.ll'), ll);
      if (gcWanted && gen.exportList.length) throw new UnsupportedByBackend('wasm', llvmInternals.firstNodeWhere(unit, (n) => n.name === gen.exportList[0].name && (n.extern !== undefined || Array.isArray(n.body))) || llvmInternals.firstNodeWhere(unit, (n) => n.type === 'Fn' || n.type === 'FnDecl'), 'RUU_WASM_GC cannot be used in a program with export fn: the host would hold pointers the collector does not know about');
      const gcOn = gcWanted && gen.externList.length > 0; // a plain command-line program has no idle point to collect at
      // Memory sizing is an experiment knob, not a policy: the defaults are what ships. The 256 MiB
      // stack has to live inside the initial linear memory, which is why the initial memory is 512
      // MiB - the heap does not need it, it grows on demand (ruu_wasm_take -> memory.grow). The
      // comment on the link line below says why it is not smaller by default.
      const stackMb = Number(process.env.RUU_WASM_STACK_MB ?? 16) || 16;
      const initialMb = Number(process.env.RUU_WASM_INITIAL_MB ?? 32) || 32;
      const gcDefs = (gcOn ? '#define RUU_WASM_GC 1\n#define RUU_WASM_INITIAL_MEM ' + (initialMb * 1048576) + 'u\n' : '') + (gcOn && process.env.RUU_WASM_GC_TEST === '1' ? '#define RUU_WASM_GC_TEST 1\n' : '');
      // zip:: is the one vendored archive the wasm backend links: miniz is portable C with no OS
      // dependencies, so the same source that serves the host and the phone is built for wasm32-wasi
      // and the compressed bytes come out identical on all three (MINIZ_NO_TIME is what makes that
      // true, see vendor/miniz/build.sh). A program that never names zip:: links nothing.
      const minizLib = minizUses(ll) ? minizWasmArchive() : null;
      if (minizUses(ll) && !minizLib) {
        throw new UnsupportedByBackend('wasm', llvmInternals.firstUseOfModule(unit, 'zip::'), 'this program uses zip:: and the vendored miniz archive for wasm32-wasi could not be built or found: run compiler/backend/vendor/miniz/build.sh (it needs zig), or drop the zip:: calls');
      }
      // PCRE2 is the second vendored archive the wasm backend links, and for the same reason: it is
      // portable C with no OS dependency, so the same sources that serve the host and the phone are
      // built for wasm32-wasi and a pattern compiles to the same behaviour on all three.
      const pcre2Lib = pcre2Uses(ll) ? pcre2WasmArchive() : null;
      if (pcre2Uses(ll) && !pcre2Lib) {
        throw new UnsupportedByBackend('wasm', llvmInternals.firstUseOfModule(unit, 'regex::'), 'this program uses regex:: and the vendored PCRE2 archive for wasm32-wasi could not be built or found: run compiler/backend/vendor/pcre2/build.sh (it needs zig), or drop the regex:: calls');
      }
      writeFileSync(join(dir, 'ruu_rt.c'), '#define RUU_BACKEND_NAME "wasm"\n' + (gen.externList.length ? '#define RUU_WASM_HOST 1\n' : '') + gcDefs + fsDefines(opts) + fsRootDef(opts) + capDefines(opts) + (minizLib ? '#define RUU_MINIZ 1\n' : '') + (pcre2Lib ? '#define RUU_PCRE2 1\n' : '') + RUU_RT_C);
      // A compiler that dies (a signal, usually the out-of-memory kill on a function with very many
      // locals) or fails must reach the user as a build refusal that names the step, the signal and
      // a memory hint, not as an internal error.
      const cc = (args) => {
        try { return execFileSync(zig, ['cc', '-target', 'wasm32-wasi', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
          const step = args.includes('-c') ? `compiling ${args[args.indexOf('-c') + 1]}` : 'linking program.wasm';
          if (e.signal || e.status === null) throw new BackendEnvironmentRefusal('wasm', `the wasm build failed while ${step}: the C compiler was killed by ${e.signal ?? 'a signal'}. This is usually the machine running out of memory: wasm code generation needs far more memory than native for a function with thousands of locals. Split the function, or build with --backend=llvm`);
          const err = String(e.stderr ?? e.message).split('\n').filter((l) => l.trim()).slice(0, 8).join('\n');
          throw new BackendEnvironmentRefusal('wasm', `the wasm build failed while ${step} (compiler exit ${e.status}):\n${err}`);
        }
      };
      // -Os on both compiles: a game-sized module is 24% smaller than at -O1 (131468 to 99816 bytes) and
      // the wasm conformance column and the four-way game suites are identical at either level.
      cc(['-Os', '-c', 'program.ll', '-o', 'program.o']);
      cc(['-Os', ...(minizLib ? ['-I', MINIZ_INC] : []), ...(pcre2Lib ? ['-I', PCRE2_INC] : []), '-c', 'ruu_rt.c', '-o', 'ruu_rt.o']);
      // A program with export fn is a reactor: no _start, the host calls _initialize and then
      // ruu_main once, and the exports stay callable afterwards.
      // 16 MiB of stack inside 32 MiB of initial memory. The stack is the reason the initial memory
      // is not smaller than it is (wasm-ld puts the stack inside the linear memory); the heap grows
      // on demand. It used to be 256 MiB / 512 MiB, and on a hosted runner that reservation is what
      // hung the wasm lane: 4-7 of 13 probe programs stalled with no output at 512 MiB, and 12 of 13
      // passed at 32 MiB with the same programs. The language's call-depth limit is 10000, so the
      // stack covers the full depth with frames up to about 1.6 KiB; a program with bigger frames
      // traps with [stack] rather than crashing, and RUU_WASM_STACK_MB raises it.
      const reactor = gen.exportList.length > 0 || gen.externList.length > 0;
      // -s drops the DWARF sections and the name section: they were 92% of a game-sized wasm (1.57 MB of
      // 1.71 MB) and 98% of hello world. `--mode=debug` keeps them. Code and data are the same either way.
      cc(['program.o', 'ruu_rt.o', ...(minizLib ? [minizLib] : []), ...(pcre2Lib ? [pcre2Lib] : []), `-Wl,-z,stack-size=${stackMb * 1048576}`, `-Wl,--initial-memory=${initialMb * 1048576}`, '-Wl,--max-memory=2147483648', ...(reactor ? ['-mexec-model=reactor', '-Wl,--export=__stack_pointer', '-Wl,--export=ruu_rt_depth_get', '-Wl,--export=ruu_rt_depth_set', '-Wl,--export=ruu_rt_heap_taken'] : []), ...(opts.mode === 'debug' ? [] : ['-s']), '-o', 'program.wasm']);
      if (opts.target === 'html') {
        return {
          backend: this.id,
          files: [{ path: 'program.html', contents: wasmHtml(readFileSync(join(dir, 'program.wasm')), gen.externList) }],
          entry: 'program.html',
          runHint: false,
          note: 'program.html is one self-contained page: open it in a browser. It runs the embedded wasm with a small WASI shim (Arguments and Input boxes, Run button, stderr in red, exit code line). There is no file system in the page.',
        };
      }
      return {
        backend: this.id,
        files: [
          { path: 'program.ll', contents: ll },
          { path: 'program.wasm', contents: readFileSync(join(dir, 'program.wasm')) },
          { path: 'program.mjs', contents: gen.externList.length ? hostHarness() : reactor ? REACTOR_HARNESS : HARNESS },
          ...(gen.externList.length ? [{ path: 'program.imports.json', contents: JSON.stringify(gen.externList, null, 1) + '\n' }] : []),
        ],
        entry: 'program.mjs',
        note: 'program.mjs runs program.wasm on node:wasi (node 20+); stdout, stderr and the exit code pass through',
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};
