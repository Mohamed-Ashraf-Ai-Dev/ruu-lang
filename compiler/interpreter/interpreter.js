// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Reference interpreter: runs the type-checked AST directly.
//
// It is the semantic ground truth for Ruu. Every runtime guarantee (checked
// arithmetic, bounds checks, contracts, atomic rollback) is implemented here
// first, so the IR/LLVM backends have something to be tested against.

import { writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {setEntryDir,spawnInt64,atomicBool,cloneAtomicBool,atomicLoadBool,atomicStoreBool,atomicSwapBool,atomicCompareSwapBool,mutexTryUpdate,channelString,sendString,recvString,trySendString,tryRecvString,cloneSenderString,closeSenderString,closeReceiverString,channelBytes,sendBytes,recvBytes,trySendBytes,tryRecvBytes,cloneSenderBytes,closeSenderBytes,closeReceiverBytes,joinInt64,channelInt64,sendInt64,recvInt64,closeSender,closeReceiver,atomicInt64,cloneAtomic,atomicLoad,atomicStore,atomicAdd,mutexInt64,cloneMutex,mutexUpdate,lazyInt64,awaitInt64,sleepInt64,startInt64,taskResult,cancelTask,cloneSender,trySendInt64,tryRecvInt64} from './concurrency.js';
import { parse } from '../parser/parser.js';
import { withPrelude } from '../semantic/prelude.js';
import { check } from '../semantic/checker.js';
import { CAPABILITY_OF, RESERVED_NAMESPACES } from '../audit/native-use.js';
import { loadModules } from '../modules/loader.js';
import * as ty from '../types/types.js';
import { STD_IMPL as CRYPTO_IMPL } from '../../std/crypto.js';
import { VALUE_ONLY } from '../backend/value_only.js';
import { pipeGone } from '../backend/pipe_gone.js';

// The standard library's own registry (std/registry.js) is optional: a checkout without
// std/ still compiles and runs, it just has no extra natives. It is merged over the
// crypto table so a name defined in both resolves to the registry's implementation.
// A write to a closed pipe ends the program the way SIGPIPE ends a native one: exit 141 and say
// nothing. A closed stderr is ignored, so a program whose stderr reader left still runs. The
// interpreter, the js runtime and the wasm harnesses all do this, so a pipeline sees the same
// exit status whichever backend produced the binary. Which errors count as a closed reader is
// decided in one place, compiler/backend/pipe_gone.js.
export const pipeSink = (fd, write) => (s) => {
  try { return write(s); }
  catch (error) {
    if (pipeGone(error)) { if (fd === 1) process.exit(141); return undefined; }
    throw error;
  }
};
let REGISTRY_IMPL = {};
let FS_REGISTRY = null;
try {
  const std = await import('../../std/registry.js');
  // The interpreter owns its registry so the CLI can decide which directory fs:: may touch.
  FS_REGISTRY = std.createRegistry({ out: pipeSink(1, s => writeSync(1, s)), err: pipeSink(2, s => writeSync(2, s)) });
  REGISTRY_IMPL = std.implTable(FS_REGISTRY);
} catch {
  REGISTRY_IMPL = {};
}
const STD_IMPL = { ...CRYPTO_IMPL, ...REGISTRY_IMPL };
// Limits fs:: to one directory tree. null lifts the limit. Without std/ there is no fs::,
// so this does nothing.
export function setFsRoot(root) {
  if (FS_REGISTRY) FS_REGISTRY.fsRoot = root;
}

// The hosts net:: may reach (lower-case names). Empty denies everything.
export function setCaps(caps) {
  if (FS_REGISTRY) FS_REGISTRY.caps = caps;
}
export function setNetAllow(hosts) {
  if (FS_REGISTRY) FS_REGISTRY.netAllow = hosts;
}

// The arguments os::args() returns: what the command line carried after `--`.
export function setProgramArgs(args) {
  if (FS_REGISTRY) FS_REGISTRY.args = args;
}
export { ProgramExit } from '../../std/os.js';
import { CryptoError } from '../../crypto/util.js';
import { VEC_NATIVE } from '../../std/vec.js';

import { Trap, CheckFailed, MissingMain } from './errors.js';
export { Trap, CheckFailed, MissingMain };
class ReturnSig { constructor(v) { this.v = v; } }
class BreakSig {}
class ContinueSig {}
class Binding { constructor(v, mut, shield) { this.v = v; this.mut = mut; this.shield = shield; } }

// ---- value helpers ----
// Representation: int = BigInt, float = number, bool, string, none = null, unit = undefined,
// decimal/money = {d, u, s, m} (unscaled BigInt, scale, money flag), structs/enums/tuples tagged objects.
const isDec = (v) => v !== null && typeof v === 'object' && v.d === true;
const isRef = (v) => v !== null && typeof v === 'object' && '$r' in v;
const pow10 = (n) => 10n ** BigInt(n);
const mkDec = (u, s, m) => ({ d: true, u, s, m });

function parseDec(text, money) {
  const [i, f = ''] = text.split('.');
  return mkDec(BigInt(i + f), f.length, money);
}
function align(a, b) {
  const s = Math.max(a.s, b.s);
  return [a.u * pow10(s - a.s), b.u * pow10(s - b.s), s];
}
function fmtDec(v) {
  const neg = v.u < 0n;
  let digits = (neg ? -v.u : v.u).toString();
  if (v.s === 0) return (neg ? '-' : '') + digits;
  digits = digits.padStart(v.s + 1, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -v.s)}.${digits.slice(-v.s)}`;
}

function roundDiv(n, d, mode, node) {
  let q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = d < 0n ? -d : d;
  let bump;
  switch (mode) {
    case 'down': bump = false; break;
    case 'up': bump = true; break;
    case 'floor': bump = sign < 0n; break;
    case 'ceil': bump = sign > 0n; break;
    case 'half_up': bump = twice >= den; break;
    case 'half_down': bump = twice > den; break;
    case 'half_even': bump = twice > den || (twice === den && (q % 2n !== 0n)); break;
    default: throw new Trap('arith', `unknown rounding mode "${mode}"`, node);
  }
  return bump ? q + sign : q;
}

function clone(v) {
  if (v?.$s === 'Map' && typeof v.$mapClone === 'function') { const m=v.$mapClone(); if(m)return m; }
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Uint8Array || v.$secret) return v; // bytes are immutable in Ruu; secrets are never duplicated implicitly
  if (Array.isArray(v)) return v.map(clone);
  if (v.$vec) return { $vec: v.$vec.map(clone) };
  if (v.d || '$r' in v || v.$range) return v;
  if (v.$s) { const f = {}; for (const k of Object.keys(v.f)) f[k] = clone(v.f[k]); return { $s: v.$s, f }; }
  if (v.$e) return { $e: v.$e, tag: v.tag, vals: v.vals.map(clone) };
  if (v.$t) return { $t: v.$t.map(clone) };
  return v;
}

// A read that the IR marked `$owned` is the last use of its local: the consumer may take
// the value itself, because nothing can read or write it through the source again
// (compiler/ir/takes.js). Every other read keeps the copy the language promises.
function take(node, v) {
  return node && node.$owned ? v : clone(v);
}

function deepEq(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Uint8Array) return b instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);
  if (a.$secret) return false; // the checker rejects `==` on secrets; never report one equal here
  if (isDec(a) && isDec(b)) { const [x, y] = align(a, b); return x === y; }
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  if (a.$vec) return !!b.$vec && a.$vec.length === b.$vec.length && a.$vec.every((x, i) => deepEq(x, b.$vec[i]));
  if (a.$s) return a.$s === b.$s && Object.keys(a.f).every((k) => deepEq(a.f[k], b.f[k]));
  if (a.$e) return a.$e === b.$e && a.tag === b.tag && a.vals.every((x, i) => deepEq(x, b.vals[i]));
  if (a.$t) return a.$t.every((x, i) => deepEq(x, b.$t[i]));
  return false;
}

function show(v) {
  if (v === null) return 'none';
  if (v === undefined) return '()';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(1) : String(v);
  if (typeof v !== 'object') return String(v);
  if (v instanceof Uint8Array) return Array.from(v, (x) => x.toString(16).padStart(2, '0')).join('');
  if (v.$secret) return '<secret>';
  if (isDec(v)) return fmtDec(v);
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (v.$vec) return `[${v.$vec.map(show).join(', ')}]`;
  if (v.$s) return `${v.$s} { ${Object.entries(v.f).map(([k, x]) => `${k}: ${show(x)}`).join(', ')} }`;
  if (v.$e) return v.vals.length ? `${v.$e}::${v.tag}(${v.vals.map(show).join(', ')})` : `${v.$e}::${v.tag}`;
  if (v.$t) return `(${v.$t.map(show).join(', ')})`;
  return '<value>';
}

function walkOld(n, out) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { n.forEach((x) => walkOld(x, out)); return; }
  if (n.type === 'Old') out.push(n);
  for (const [k, v] of Object.entries(n)) if (k !== 'ty') walkOld(v, out);
}

const bitsOf = (t) => Number(t.name.replace(/\D/g, ''));

// The name a reference records for the type it points at, used by trait objects.
function typeTag(t) {
  if (!t) return null;
  if (t.k === 'named' || t.k === 'prim') return t.name;
  if (t.k === 'ref') return typeTag(t.inner);
  return null;
}
const rangeCache = new Map();
const rangeOf = (t) => {
  if (!rangeCache.has(t.name)) rangeCache.set(t.name, ty.intRange(t));
  return rangeCache.get(t.name);
};

// The expression kinds the interpreter dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const INTERP_EXPR_KINDS = new Set(['ArrayLit', 'Assign', 'AtomicBlock', 'Binary', 'Block', 'BoolLit', 'Borrow', 'Call', 'Cast', 'Closure', 'DecimalLit', 'Field', 'FloatLit', 'If', 'Index', 'IntLit', 'Interp', 'Match', 'NoneLit', 'Old', 'OptRecv', 'OptionalField', 'Paren', 'Path', 'Range', 'StringLit', 'StructLit', 'Try', 'TupleLit', 'Unary', 'UnsafeBlock']);

// The place kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const INTERP_PLACE_KINDS = new Set(['Field', 'Index', 'Paren', 'Path', 'Unary']);

// The statement kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const INTERP_EXEC_KINDS = new Set(['Assert', 'Break', 'Continue', 'ExprStmt', 'For', 'Let', 'Loop', 'Return', 'Verify', 'While']);

export class Interp {
  constructor(program, env, out, opts = {}) {
    this.callDepth = 0;
    this.scalarPlans = new WeakMap();
    this.wiped = opts.trackWipes ? [] : null; // tests inspect this to prove shielded buffers were cleared
    this.env = env;
    // reflect::field_names reads the declared field order from the checked program.
    if (FS_REGISTRY) {
      FS_REGISTRY.structFields = (n) => {
        const info = env && env.structs ? env.structs.get(n) : null;
        return info && info.node && info.node.fields ? info.node.fields.map((f) => f.name) : null;
      };
      // reflect::field_types reads the declared type of each field, in the same order.
      FS_REGISTRY.structFieldTypes = (n) => {
        const info = env && env.structs ? env.structs.get(n) : null;
        return info && info.node && info.node.fields ? info.node.fields.map((f) => ty.syntaxTypeText(f.ty)) : null;
      };
    }
    this.program = program;
    this.out = out;
    this.scopes = [];
    this.olds = null;
    this.journal = null;
    this.constVals = new Map();
    this.globals=opts.globals??new Map();
    this.constNodes = new Map(program.items.filter((i) => i.type === 'Const').map((i) => [i.name, i]));
    this.constBusy = new Set();
    if(!opts.globals){
      for(const it of program.items)if(it.type==='GlobalVar')this.globals.set(it.name,new Binding(undefined,true,false));
      this.initializingGlobals=true;
      for(const it of program.items)if(it.type==='GlobalVar'){const b=this.globals.get(it.name);b.v=clone(this.eval(it.value));b.ready=true;}
      this.initializingGlobals=false;
    }
  }

  // ---- scopes ----
  // An immutable, unshielded local is stored as the bare value: a frame with thousands of
  // locals then costs one map slot each instead of a map slot plus a binding record. find()
  // wraps it on demand. Mutable and shielded locals keep their record, which is the identity
  // that assignment and wiping act on.
  bind(name, v, mut, shield = false) {
    this.scopes[this.scopes.length - 1].set(name, mut || shield ? new Binding(v, mut, shield) : v);
  }

  wipeSecret(s) {
    s.$secret.fill(0);
    if (this.wiped) this.wiped.push(s.$secret);
  }

  // Pops a block scope and clears every shielded secret that is not the value leaving it.
  // Best effort: the JS engine may have copied the buffer, and readers of the wiped
  // buffer see zeros, never the old key.
  leaveScope(keep) {
    const scope = this.scopes.pop();
    for (const b of scope.values()) {
      if (b instanceof Binding && b.shield && b.v && b.v.$secret && b.v !== keep) this.wipeSecret(b.v);
    }
  }
  find(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const sc = this.scopes[i];
      const b = sc.get(name);
      if (b === undefined && !sc.has(name)) continue;
      return b instanceof Binding ? b : new Binding(b, false, false);
    }
    const global=this.globals.get(name);
    if(global&&!global.ready)throw new Trap('init',`module var '${name}' read before initialization`,this.readNode);
    return global??null;
  }
  isolated(fn) {
    const saved = this.scopes;
    this.scopes = [new Map()];
    try { return fn(); } finally { this.scopes = saved; }
  }

  write(place, v) {
    if (this.journal) { const old = place.get(); this.journal.push(() => place.set(old)); }
    place.set(v);
  }

  // ---- calling ----
  callByName(name, args) {
    const sig = this.env.fns.get(name);
    if (!sig) throw new Error(`no function named '${name}'`);
    return this.callFn(sig, args);
  }

  record(undo) { if (this.journal) this.journal.push(undo); }

  items(v) { return v.$vec ?? v; }

  tick(node) {
    if (!this.testBudget) return;
    const budget = this.testBudget;
    budget.steps--;
    if (budget.steps <= 0 || (budget.steps % 1024 === 0 && Date.now() > budget.deadline)) {
      throw new Trap('timeout', 'test execution limit exceeded', node);
    }
  }

  enterCall(node) {
    if (this.callDepth >= 10000) throw new Trap('stack', 'call depth limit exceeded', node);
    this.callDepth++;
  }

  callFn(sig, args) {
    if (sig.native) return VEC_NATIVE[sig.native](this, args);
    const f = sig.node;
    // A method's full name is `Type::method`, the expression the js backend prints and the llvm
    // backend builds its keys from: a bare `bump` prints half the name and cannot say which
    // type's contract failed. A free function's full name is its bare name, which is the
    // fallback here - `kind` is absent on an AST node, so a path that never sees the IR takes
    // the else branch rather than printing `undefined::name`.
    const contractName = f.kind === 'method' ? `${f.owner}::${f.name}` : f.name;
    if(f.isAsync){const child=new Interp(this.program,this.env,this.out,{globals:this.globals});child.callDepth=this.callDepth;return lazyInt64(()=>child.callAsyncFn(sig,args));}
    if (f.extern && f.extern.abi === 'C') throw new Trap('extern', 'extern "C" functions need the native llvm backend; build with --backend=llvm --link=<library>', this.callNode ?? f, this.callNodePrev);
    if (f.extern) throw new Trap('extern', 'extern JS functions require the JS backend; build with --backend=js', this.callNode ?? f, this.callNodePrev);
    // Plans run under a test budget too, so `ruu test` exercises the same path as `ruu run`.
    // A plan is straight-line code (no loops; calls go through callFn and tick there), so one
    // tick per planned call keeps the step budget and deadline binding.
    if (!this.scalarPlans.has(sig)) this.scalarPlans.set(sig, this.scalarPlan(sig));
    const plan = this.scalarPlans.get(sig);
    if (plan) {
      if (this.testBudget) this.tick(f);
      this.enterCall(f);
      try { return plan(args); } finally { this.callDepth--; }
    }
    this.enterCall(f);
    const savedScopes = this.scopes, savedOlds = this.olds, savedJournal = this.journal;
    this.scopes = [new Map()];
    this.journal = null;
    try {
      f.params.forEach((p, i) => this.bind(p.name, args[i], p.mut));
      // A WINDOW OF BYTES OVER A STRING. This interpreter holds a string as a JS string, so a
      // `[uint8]` parameter needs the bytes: without this the callee's len was 0 and s[i] produced
      // characters. The conversion happens ONCE here, at the call, not per index.
      f.params.forEach((p, i) => {
        const t = (sig.params && sig.params[i] && sig.params[i].ty) || p.tyResolved || p.ty;
        if (t && t.k === 'array' && t.len === null && t.elem && t.elem.k === 'prim' && t.elem.name === 'uint8'
          && typeof args[i] === 'string') {
          this.bind(p.name, new TextEncoder().encode(args[i]), p.mut);
        }
      });
      f.requires.forEach((r) => {
        if (this.eval(r) !== true) throw new Trap('contract', `precondition failed in '${contractName}'`, r);
      });
      const olds = [];
      walkOld(f.ensures, olds);
      this.olds = new Map(olds.map((o) => [o, clone(this.eval(o.expr))]));
      let result;
      try { result = this.evalBlock(f.body); } catch (e) { if (e instanceof ReturnSig) result = e.v; else throw e; }
      if (f.ensures.length) {
        this.scopes.push(new Map());
        if (sig.ret.k !== 'unit') this.bind('result', result, false);
        f.ensures.forEach((c) => {
          if (this.eval(c) !== true) throw new Trap('contract', `postcondition failed in '${contractName}'`, c);
        });
        this.scopes.pop();
      }
      return result;
    } finally {
      this.callDepth--;
      this.scopes = savedScopes; this.olds = savedOlds; this.journal = savedJournal;
    }
  }

  callAsyncFn(sig,args){
    const self=this;
    function* body(){
      self.enterCall(sig.node);self.scopes=[new Map()];
      sig.node.params.forEach((p,i)=>self.bind(p.name,args[i],p.mut));
      try{return yield* self.evalSuspend(sig.node.body);}catch(e){if(e instanceof ReturnSig)return e.v;throw e;}finally{self.callDepth--;}
    }
    const gen=body();
    const step=(value,failed=false)=>{let r;try{r=failed?gen.throw(value):gen.next(value);}catch(e){return Promise.reject(e);}return r.done?r.value:Promise.resolve(r.value).then(v=>step(v),e=>step(e,true));};
    return step();
  }
  *evalSuspend(e){
    if(e.type==='Await'){try{return yield awaitInt64(this.eval(e.operand));}catch(error){if(error instanceof Trap)throw error;throw new Trap('concurrency',error.message,e);}}
    if(e.type==='Block'){
      this.scopes.push(new Map());
      try{for(const s of e.stmts)yield* this.execSuspend(s);return e.tail?yield* this.evalSuspend(e.tail):undefined;}finally{this.scopes.pop();}
    }
    if(e.type==='If')return this.eval(e.cond)?yield* this.evalSuspend(e.then):e.otherwise?yield* this.evalSuspend(e.otherwise):undefined;
    return this.eval(e);
  }
  *execSuspend(s){
    if(s.type==='Let'){this.bind(s.name,s.init?take(s.init,yield* this.evalSuspend(s.init)):undefined,s.mutable);return;}
    if(s.type==='Return')throw new ReturnSig(s.value?yield* this.evalSuspend(s.value):undefined);
    if(s.type==='ExprStmt'){yield* this.evalSuspend(s.expr);return;}
    if(s.type==='While'){while(this.eval(s.cond)){try{yield* this.evalSuspend(s.body);}catch(e){if(e instanceof BreakSig)break;if(e instanceof ContinueSig)continue;throw e;}}return;}
    if(s.type==='Loop'){for(;;){try{yield* this.evalSuspend(s.body);}catch(e){if(e instanceof BreakSig)break;if(e instanceof ContinueSig)continue;throw e;}}}
    this.exec(s);
  }

  // Cache an execution plan for the pure scalar subset. This still interprets
  // checked operations and counts every call; it does not memoize function results.
  // Functions with effects, locals, contracts or references use the full evaluator.
  scalarPlan(sig) {
    const f = sig.node;
    const scalar = t => t?.k === 'prim' && (ty.isInt(t) || ['bool','string','unit'].includes(t.name));
    if (!f || f.extern || f.requires.length || f.ensures.length || !scalar(sig.ret) || sig.params.some(p => !scalar(p.ty ?? p))) return null;
    const params = new Map(f.params.map((p,i) => [p.name,i]));
    const missing = Symbol('fallthrough');
    const expr = e => {
      if (!e) throw null;
      if (['IntLit','BoolLit','StringLit'].includes(e.type)) return () => e.value;
      if (e.type === 'Paren') return expr(e.expr);
      if (e.type === 'Path' && e.segments.length === 1 && params.has(e.segments[0])) { const i=params.get(e.segments[0]); return a=>a[i]; }
      if (e.type === 'Binary') {
        const l=expr(e.left), r=expr(e.right), op=e.op;
        if(op==='&&')return a=>l(a)===true&&r(a)===true;
        if(op==='||')return a=>l(a)===true||r(a)===true;
        if(op==='??')return a=>{const v=l(a);return v===null?r(a):v;};
        return a=>this.binop(op,l(a),r(a),e.left.ty,e);
      }
      if (e.type === 'Call' && !e.method && !e.optional && e.callee.type === 'Path') {
        const name=e.callee.segments.join('::');
        if(params.has(name))throw null;
        const target=this.env.fns.get(name);
        // Pure plans may call ordinary functions; those keep their full semantics.
        if(!target || target.native || target.node?.extern)throw null;
        const args=e.args.map(expr);
        return a=>{this.callNode=e;return this.callFn(target,args.map(fn=>fn(a)));};
      }
      throw null;
    };
    const block = (b, functionBody = false) => {
      if (!functionBody && b?.tail) throw null;
      if(b?.type!=='Block')throw null;
      const steps=b.stmts.map(st=>{
        if(st.type==='Return'){const value=st.value?expr(st.value):()=>undefined;return a=>value(a);}
        const e=st.type==='ExprStmt'?st.expr:st;
        if(e.type==='If'){
          const cond=expr(e.cond), yes=block(e.then);
          const no=e.otherwise ? (e.otherwise.type==='If' ? block({type:'Block',stmts:[e.otherwise]}) : block(e.otherwise)) : ()=>missing;
          return a=>cond(a)===true?yes(a):no(a);
        }
        throw null;
      });
      const tail=b.tail?expr(b.tail):()=>missing;
      return a=>{for(const step of steps){const v=step(a);if(v!==missing)return v;}return tail(a);};
    };
    try { const run=block(f.body, true);return a=>{const v=run(a);return v===missing?undefined:v;}; }
    catch(e) { if(e===null)return null;throw e; }
  }

  checkInvariants(sv, node) {
    const info = this.env.structs.get(sv.$s);
    if (!info.node.invariants.length) return;
    this.isolated(() => {
      for (const k of Object.keys(sv.f)) this.bind(k, sv.f[k], false);
      for (const inv of info.node.invariants) {
        if (this.eval(inv) !== true) throw new Trap('contract', `invariant of '${sv.$s}' violated`, node);
      }
    });
  }

  // ---- statements ----
  evalBlock(b) {
    this.scopes.push(new Map());
    let keep;
    try {
      for (const s of b.stmts) this.exec(s);
      keep = b.tail ? this.eval(b.tail) : undefined;
      return keep;
    } catch (e) {
      if (e instanceof ReturnSig) keep = e.v; // returning a shielded secret moves it out
      throw e;
    } finally { this.leaveScope(keep); }
  }

  exec(s) {
    this.tick(s);
    switch (s.type) {
      case 'Let': {
        if (!s.pattern) { this.bind(s.name, s.init ? take(s.init, this.eval(s.init)) : undefined, s.mutable, !!s.shield); return; }
        const v = this.deref(this.eval(s.init));
        const vals = v && v.$t ? v.$t : [];
        for (const [i, pat] of (s.pattern.elems ?? []).entries()) {
          if (pat.type === 'BindingPattern') this.bind(pat.name, take(s.init, vals[i]), s.mutable, !!s.shield);
        }
        return;
      }
      case 'Return': throw new ReturnSig(s.value ? this.eval(s.value) : undefined);
      case 'Break': throw new BreakSig();
      case 'Continue': throw new ContinueSig();
      case 'ExprStmt': this.eval(s.expr); return;
      case 'Assert': case 'Verify': {
        if (this.eval(s.cond) !== true) {
          const msg = s.message ? this.eval(s.message) : 'condition is false';
          throw new Trap('contract', `${s.type.toLowerCase()} failed: ${msg}`, s);
        }
        return;
      }
      case 'While':
        while (this.eval(s.cond) === true) if (this.iteration(() => this.evalBlock(s.body))) break;
        return;
      case 'Loop':
        while (!this.iteration(() => this.evalBlock(s.body)));
        return;
      case 'For': {
        const it = this.deref(this.eval(s.iter));
        const list = it.$vec ?? (Array.isArray(it) ? it : null);
        // A bytes value is a Uint8Array: walking it yields the bytes as numbers, the same
        // numbers binary::get returns. Integers are BigInt in this interpreter.
        const raw = it instanceof Uint8Array ? it : null;
        const body = (v) => this.iteration(() => {
          this.scopes.push(new Map());
          try { this.bind(s.name, clone(v), false); this.evalBlock(s.body); } finally { this.scopes.pop(); }
        });
        if (raw) { for (const v of raw) if (body(BigInt(v))) break; }
        else if (list) { for (const v of list.slice()) if (body(v)) break; }
        else {
          const hi = it.incl ? it.hi : it.hi - 1n;
          for (let i = it.lo; i <= hi; i++) if (body(i)) break;
        }
        return;
      }
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!INTERP_EXEC_KINDS.has(s.type)) {
      const at = s.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the interpreter does not handle a '${s.type}' statement at ${name}:${s.line ?? 0}:${s.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    throw new Error(`cannot execute ${s.type}`);
  }

  // Runs one loop iteration. Returns true when the loop should stop.
  iteration(fn) {
    this.tick(this.callNode);
    try { fn(); } catch (e) {
      if (e instanceof BreakSig) return true;
      if (e instanceof ContinueSig) return false;
      throw e;
    }
    return false;
  }

  // ---- places ----
  place(e) {
    switch (e.type) {
      case 'Paren': return this.place(e.expr);
      case 'Path': {
        const b = this.find(e.segments[0]);
        if (!b) throw new Trap('internal', `'${e.segments[0]}' is not assignable`, e);
        return { get: () => b.v, set: (v) => { b.v = v; } };
      }
      case 'Field': {
        const o = this.deref(this.eval(e.object));
        if (o.$t) { const i = Number(e.name); return { get: () => o.$t[i], set: (v) => { o.$t[i] = v; } }; }
        return { get: () => o.f[e.name], set: (v) => { o.f[e.name] = v; } };
      }
      case 'Index': {
        const a = this.items(this.deref(this.eval(e.object)));
        const i = this.index(a, this.eval(e.index), e);
        return { get: () => a[i], set: (v) => { a[i] = v; } };
      }
      case 'Unary': return this.eval(e.operand).$r;
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!INTERP_PLACE_KINDS.has(e.type)) {
      const at = e.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the interpreter does not handle a '${e.type}' place at ${name}:${e.line ?? 0}:${e.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    throw new Trap('internal', `${e.type} is not a place`, e);
  }

  deref(v) { while (isRef(v)) v = v.$r.get(); return v; }

  index(arr, iv, node) {
    if (iv >= BigInt(arr.length)) throw new Trap('bounds', `index ${iv} out of bounds for length ${arr.length}`, node);
    return Number(iv);
  }

  // ---- expressions ----
  eval(e) {
    this.tick(e);
    switch (e.type) {
      case 'IntLit': return e.value;
      case 'FloatLit': return ty.isPrim(e.ty, 'float32') ? Math.fround(e.value) : e.value;
      case 'DecimalLit': return parseDec(e.value, ty.isPrim(e.ty, 'money'));
      case 'StringLit': return e.value;
      case 'Interp': {
        let out = '';
        for (const part of e.parts) out += part.kind === 'text' ? part.value : show(this.eval(part.expr));
        return out;
      }
      case 'BoolLit': return e.value;
      case 'NoneLit': return null;
      case 'Paren': return this.eval(e.expr);
      case 'Path': return this.path(e);
      case 'StructLit': {
        const f = {};
        for (const fl of e.fields) f[fl.name] = take(fl.value, this.eval(fl.value));
        const sv = { $s: e.resolved ?? e.path[0], f };
        this.checkInvariants(sv, e);
        return sv;
      }
      case 'TupleLit': return e.elems.length ? { $t: e.elems.map((x) => take(x, this.eval(x))) } : undefined;
      case 'ArrayLit': return e.elems.map((x) => take(x, this.eval(x)));
      case 'Block': return this.evalBlock(e);
      case 'UnsafeBlock': return this.evalBlock(e.body);
      case 'AtomicBlock': return this.atomic(e);
      case 'If':
        if (this.eval(e.cond) === true) return this.evalBlock(e.then);
        if (!e.otherwise) return undefined;
        return e.otherwise.type === 'If' ? this.eval(e.otherwise) : this.evalBlock(e.otherwise);
      case 'Match': return this.match(e);
      case 'Unary': return this.unary(e);
      case 'Binary': return this.binary(e);
      case 'Cast': return this.cast(e);
      case 'Assign': return this.assign(e);
      case 'Borrow': return this.lend(e.operand);
      case 'Call': return this.call(e);
      case 'Field': {
        const o = this.deref(this.eval(e.object));
        if (!o || (!o.$t && (!o.f || !Object.hasOwn(o.f, e.name)))) {
          throw new Trap('type', `cannot read field '${e.name}' from this value`, e);
        }
        return o.$t ? o.$t[Number(e.name)] : o.f[e.name];
      }
      case 'Index': {
        const a = this.items(this.deref(this.eval(e.object)));
        return a[this.index(a, this.eval(e.index), e)];
      }
      case 'Range': return { $range: true, lo: this.eval(e.lo), hi: this.eval(e.hi), incl: e.inclusive };
      case 'Old': return clone(this.olds.get(e));
      case 'Closure': return this.makeClosure(e);
      case 'Try': {
        const v = this.eval(e.operand);
        if (v === null && e.trap) throw new Trap('unwrap', 'core::unwrap on none', e);
        if (v === null) throw new ReturnSig(null); // `?` on none leaves the function with none
        if (v && v.$e === 'Result' && v.tag === 'Err') throw new ReturnSig(v); // and an Err leaves with that Err
        if (v && v.$e === 'Result' && v.tag === 'Ok') return v.vals[0];
        return v;
      }
      case 'OptRecv': return e.val;
      case 'OptionalField': {
        const o = this.deref(this.eval(e.object));
        if (o === null) return null;
        if (!o || (!o.$t && (!o.f || !Object.hasOwn(o.f, e.name)))) {
          throw new Trap('type', `cannot read field '${e.name}' from this value`, e);
        }
        return o.$t ? o.$t[Number(e.name)] : o.f[e.name];
      }
    }
    // A kind with no case here is not a no-op: everything inside it goes unchecked, and
    // the next node kind added to the parser would join it in silence. Fail loudly instead.
    if (!INTERP_EXPR_KINDS.has(e.type)) {
      const at = e.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the interpreter does not handle a '${e.type}' expression at ${name}:${e.line ?? 0}:${e.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    throw new Error(`cannot evaluate ${e.type}`);
  }

  path(e) {
    this.readNode=e;
    const segs = e.segments;
    // Any standard library function, whatever namespace depth it is registered under.
    if (segs.length === 1) {
      const local = this.find(segs[0]);
      if (local) return local.v;
    }
    const stdKey = segs.length === 1 ? segs[0] : segs.join('::');
    if (segs.length >= 2 && Object.hasOwn(STD_IMPL, stdKey)) {
      return (args) => {
        try {
          const r = STD_IMPL[stdKey](args.map((a) => this.deref(a)));
          // Declared to return a plain float64 or string, but the std layer reports bad
          // input as an Err Result, which cannot be used as either. Trap at the call site.
          if (VALUE_ONLY.has(stdKey) && r && r.$e === 'Result' && r.tag === 'Err') {
            const f = r.vals[0].f;
            throw new Trap('std', `${stdKey}: ${f.message} (${f.code})`, e);
          }
          return r;
        } catch (err) {
          if (err instanceof CryptoError) throw new Trap('crypto', err.message, e);
          // A Trap raised inside a native carries no node of its own, so the call site is
          // the location worth reporting: testing::require traps on purpose.
          if (err instanceof Trap && !err.line) { err.line = e.line; err.col = e.col; err.file = e.file ?? null; }
          throw err;
        }
      };
    }
    if (segs.length === 2) {
      const [tn, vn] = e.resolvedSegs ?? segs;
      const fields = this.env.enums.get(tn)?.variants.get(vn);
      if (fields) {
        // Result's type argument is static. Std natives construct the same enum
        // with the stable runtime name Result, so source constructors do too.
        const runtimeName = tn.startsWith('Result<') ? 'Result' : tn;
        const mk = (vals) => {
          if (runtimeName === 'Result' && vn === 'Err') {
            const error = vals[0];
            if (!error || error.$s !== 'StdError' || typeof error.f?.code !== 'string' || typeof error.f?.message !== 'string') {
              throw new Trap('type', 'Result::Err payload must be StdError', e);
            }
          }
          return { $e: runtimeName, tag: vn, vals };
        };
        return fields.length ? (args) => mk(args) : mk([]);
      }
      // A NAME THE CHECKER ACCEPTS BUT THIS BACKEND CANNOT RUN. The checker accepts a call when a
      // signature exists, so a declared native with no implementation reaches here - and the read
      // below used to be the whole story: `this.env.methods.get(tn)` is undefined for a namespace
      // that is not a type, so the call threw "Cannot read properties of undefined (reading 'get')",
      // which surfaces as Trap('internal') and tells the user the compiler is broken. It is not
      // broken: this backend has no implementation of that name, and saying which one is the whole
      // fix. The other three backends refuse the same program at build time with a named error;
      // this is the interpreter saying the same thing at the same call site.
      const tnMethods = this.env.methods.get(tn);
      const ms = tnMethods ? tnMethods.get(vn) : null;
      if (!ms) throw new Trap('backend', `the interpreter has no implementation of '${stdKey}'`, e);
      return (args) => this.callFn(ms, args);
    }
    const name = segs[0];
    const b = this.find(name);
    if (b) return b.v;
    if (this.constNodes.has(name)) {
      if (!this.constVals.has(name)) {
        // Consts evaluate lazily and memoize; a cycle (A -> B -> A) would otherwise
        // recurse until the V8 stack overflows. Mark in-flight consts and trap.
        if (this.constBusy.has(name)) throw new Trap('eval', `constant '${name}' depends on itself`, this.constNodes.get(name));
        this.constBusy.add(name);
        try {
          this.constVals.set(name, this.isolated(() => this.eval(this.constNodes.get(name).value)));
        } finally {
          this.constBusy.delete(name);
        }
      }
      return this.constVals.get(name);
    }
    const sig = this.env.fns.get(e.instance ?? name);
    return (args) => this.callFn(sig, args);
  }

  // A closure captures binding objects, not values: a `var` the closure writes is the
  // same binding the enclosing scope reads. `move` closures take a copy at creation.
  makeClosure(e) {
    const caps = [];
    for (const c of e.captures ?? []) {
      const b = this.find(c.name);
      if (!b) continue;
      caps.push([c.name, e.isMove ? new Binding(clone(b.v), b.mut, b.shield) : b]);
    }
    return { $fn: (args) => this.invokeClosure(e, caps, args) };
  }

  invokeClosure(e, caps, args) {
    this.enterCall(e);
    const savedScopes = this.scopes, savedOlds = this.olds, savedJournal = this.journal;
    this.scopes = [new Map(caps)];
    this.journal = null;
    try {
      e.params.forEach((p, i) => this.bind(p.name, args[i], false));
      try { return this.eval(e.body); } catch (err) {
        if (err instanceof ReturnSig) return err.v;
        throw err;
      }
    } finally {
      this.callDepth--;
      this.scopes = savedScopes; this.olds = savedOlds; this.journal = savedJournal;
    }
  }

  atomic(e) {
    const outer = this.journal;
    const mine = [];
    this.journal = mine;
    try {
      const v = this.evalBlock(e.body);
      this.journal = outer;
      if (outer) for (let i = 0; i < mine.length; i++) outer.push(mine[i]);
      return v;
    } catch (err) {
      this.journal = outer;
      if (err instanceof Trap) for (let i = mine.length - 1; i >= 0; i--) mine[i]();
      else if (outer) for (let i = 0; i < mine.length; i++) outer.push(mine[i]);
      throw err;
    }
  }

  match(e) {
    const v = this.eval(e.scrutinee);
    const own = !!e.scrutinee?.$owned;
    for (const arm of e.arms) {
      this.scopes.push(new Map());
      try {
        if (this.matches(arm.pattern, v, own) && (!arm.guard || this.eval(arm.guard) === true)) return this.eval(arm.body);
      } finally { this.scopes.pop(); }
    }
    throw new Trap('internal', 'no match arm matched', e);
  }

  matches(p, v, own = false) {
    switch (p.type) {
      case 'WildcardPattern': return true;
      case 'BindingPattern': this.bind(p.name, own ? v : clone(v), false); return true;
      case 'OrPattern': return p.alts.some((a) => this.matches(a, v, own));
      case 'LiteralPattern': return deepEq(this.eval(p.value), v);
      case 'RangePattern': {
        const lo = p.lo.value, hi = p.hi.value;
        return v >= lo && (p.inclusive ? v <= hi : v < hi);
      }
      case 'TuplePattern': return p.elems.every((sp, i) => this.matches(sp, v.$t[i], own));
      case 'OptionalPattern': return v !== null && this.matches(p.elems[0], v, own);
      case 'VariantPattern':
        return v.tag === p.path[p.path.length - 1] && p.elems.every((sp, i) => this.matches(sp, v.vals[i], own));
      // A pattern kind the interpreter does not know used to answer "does not match", which is an
      // answer about the value when the truth is that nobody asked the pattern. The arm then falls
      // through to another arm, or to the non-exhaustive trap, and the program reports a value the
      // author never wrote. Stop instead: the kinds are closed in the parser.
      default:
        throw new Trap('match', `the interpreter has no case for a '${p?.type}' pattern: add one, because a pattern nobody evaluates answers "does not match" for every value`, p);
    }
  }

  unary(e) {
    if (e.op === '-' && e.operand.type === 'IntLit') {
      // The fast path still has to range-check: `-2147483648` is legal on an int32, but
      // negating that value is not, and the optimizer can put a folded literal here that the
      // source never wrote.
      const v = -e.operand.value;
      return e.operand.ty ? this.fit(v, e.operand.ty, e) : v;
    }
    const v = this.eval(e.operand);
    switch (e.op) {
      case '!': return !v;
      case '*': return v.$r.get();
      case '~': {
        const t = e.operand.ty;
        return ty.isSigned(t) ? ~v : BigInt.asUintN(bitsOf(t), ~v);
      }
      case '-':
        if (typeof v === 'bigint') return this.fit(-v, e.operand.ty, e);
        if (isDec(v)) return mkDec(-v.u, v.s, v.m);
        return -v;
    }
    throw new Error(`bad unary ${e.op}`);
  }

  fit(v, t, node) {
    const [lo, hi] = rangeOf(t);
    if (v < lo || v > hi) throw new Trap('overflow', `integer overflow: ${v} does not fit in ${t.name}`, node);
    return v;
  }

  binary(e) {
    const op = e.op;
    if (op === '&&') return this.eval(e.left) === true && this.eval(e.right) === true;
    if (op === '||') return this.eval(e.left) === true || this.eval(e.right) === true;
    if (op === '??') { const l = this.eval(e.left); return l === null ? this.eval(e.right) : l; }
    return this.binop(op, this.eval(e.left), this.eval(e.right), e.left.ty, e);
  }

  binop(op, l, r, t, n) {
    if (op === '==') return deepEq(l, r);
    if (op === '!=') return !deepEq(l, r);
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      if (isDec(l)) { const [a, b] = align(l, r); l = a; r = b; }
      return op === '<' ? l < r : op === '>' ? l > r : op === '<=' ? l <= r : l >= r;
    }
    if (typeof l === 'bigint') return this.intOp(op, l, r, t, n);
    if (typeof l === 'number') {
      const f = ty.isPrim(t, 'float32') ? Math.fround : (x) => x;
      switch (op) {
        case '+': return f(l + r); case '-': return f(l - r);
        case '*': return f(l * r); case '/': return f(l / r); case '%': return f(l % r);
      }
    }
    if (typeof l === 'string') return l + r;
    if (isDec(l)) {
      const m = l.m || r.m;
      if (op === '*') return mkDec(l.u * r.u, l.s + r.s, m);
      const [a, b, s] = align(l, r);
      return mkDec(op === '+' ? a + b : a - b, s, m);
    }
    throw new Error(`bad operands for ${op}`);
  }

  intOp(op, a, b, t, n) {
    switch (op) {
      case '+': return this.fit(a + b, t, n);
      case '-': return this.fit(a - b, t, n);
      case '*': return this.fit(a * b, t, n);
      case '/': if (b === 0n) throw new Trap('divzero', 'division by zero', n); return this.fit(a / b, t, n);
      case '%': if (b === 0n) throw new Trap('divzero', 'remainder by zero', n); return a % b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': case '>>': {
        const bits = bitsOf(t);
        if (b < 0n || b >= BigInt(bits)) throw new Trap('overflow', `shift by ${b} is out of range for ${t.name}`, n);
        if (op === '>>') return a >> b;
        return ty.isSigned(t) ? BigInt.asIntN(bits, a << b) : BigInt.asUintN(bits, a << b);
      }
    }
    throw new Error(`bad int op ${op}`);
  }

  // Conversions are checked: a value that does not fit traps instead of wrapping.
  cast(e) {
    const v = this.eval(e.expr);
    const from = e.expr.ty, to = e.ty;
    if (ty.isInt(to)) {
      if (typeof v === 'bigint') return this.fit(v, to, e);
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) throw new Trap('cast', `cannot convert ${v} to ${to.name}`, e);
        return this.fit(BigInt(Math.trunc(v)), to, e);
      }
      if (isDec(v)) return this.fit(v.u / pow10(v.s), to, e);
    }
    if (ty.isFloat(to)) {
      const x = typeof v === 'bigint' ? Number(v) : isDec(v) ? Number(v.u) / Number(pow10(v.s)) : v;
      return ty.isPrim(to, 'float32') ? Math.fround(x) : x;
    }
    if (ty.isPrim(to, 'decimal') || ty.isPrim(to, 'money')) {
      const m = ty.isPrim(to, 'money');
      return typeof v === 'bigint' ? mkDec(v, 0, m) : mkDec(v.u, v.s, m);
    }
    return v;
  }

  assign(e) {
    let v = this.eval(e.value);
    if (e.target.type === 'Path' && !this.journal) {
      const b = this.find(e.target.segments[0]);
      if (b && !b.shield) {
        b.v = e.op === '=' ? take(e.value, v) : this.binop(e.op.slice(0, -1), b.v, v, e.target.ty, e);
        return undefined;
      }
    }
    const pl = this.place(e.target);
    if (e.op === '=') v = take(e.value, v);
    else v = this.binop(e.op.slice(0, -1), pl.get(), v, e.target.ty, e);
    if (e.target.type === 'Path') {
      const b = this.find(e.target.segments[0]);
      if (b && b.shield && b.v && b.v.$secret && b.v !== v) this.wipeSecret(b.v); // overwritten shielded secret
    }
    this.write(pl, v);
    if (e.target.type === 'Field') {
      const o = this.deref(this.eval(e.target.object));
      if (o && o.$s) this.checkInvariants(o, e);
    }
    return undefined;
  }

  // A reference to an expression: to the place itself when it is one, otherwise to a
  // temporary holding its value (`&5`, `make().get()`). The reference carries the static
  // type of what it points at, which is what a trait object dispatches on.
  lend(n) {
    const placeable =
      n.type === 'Field' || n.type === 'Index' || n.type === 'Paren' ||
      (n.type === 'Unary' && n.op === '*') || (n.type === 'Path' && n.segments.length === 1 && !!this.find(n.segments[0]));
    if (placeable) return { $r: this.place(n), $t: typeTag(n.ty) };
    let tmp = this.eval(n);
    return { $r: { get: () => tmp, set: (v) => { tmp = v; } }, $t: typeTag(n.ty) };
  }

  // The concrete type behind a reference, however many references deep it sits. Structs
  // and enums carry their own name; primitives only have the static tag on the reference.
  concreteOf(ref) {
    let v = ref, tag = null;
    while (isRef(v)) { if (v.$t) tag = v.$t; v = v.$r.get(); }
    if (v && typeof v === 'object') {
      if (v.$s) return v.$s;
      if (v.$e) return v.$e;
    }
    return tag;
  }

  methodCall(e) {
    const m = e.method;
    const obj = e.callee.object;
    this.callNodePrev = this.callNode;
    this.callNode = e;
    let recv;
    if (m.mode === 'value') recv = take(obj, this.deref(this.eval(obj)));
    else if (m.objIsRef) recv = this.eval(obj);
    else recv = this.lend(obj);
    let sig;
    if (m.dyn) {
      // Dynamic dispatch: the value's own type decides which implementation runs.
      const tag = this.concreteOf(recv);
      sig = tag ? this.env.methods.get(tag)?.get(m.name) : null;
      if (!sig) throw new Trap('internal', `no implementation of '${m.name}' for '${tag ?? 'this value'}'`, e);
    } else {
      sig = this.env.methods.get(m.owner)?.get(m.name);
      if (!sig) throw new Trap('internal', `no method '${m.name}' on '${m.owner}'`, e);
    }
    const args = e.args.map((a) => { const v = this.eval(a); return isRef(v) ? v : take(a, v); });
    return this.callFn(sig, [recv, ...args]);
  }

  call(e) {
    if (e.optional) {
      // `o?.m(args)`: none skips the call and its arguments; otherwise the receiver node
      // hands the value to the ordinary method call, which reads it before anything else.
      const recv = e.callee.object;
      const o = this.eval(recv.origin);
      if (this.deref(o) === null) return null;
      recv.val = o;
    }
    if (e.method) return this.methodCall(e);
    this.callNodePrev = this.callNode;
    this.callNode = e;
    const c = e.callee;
    if(c.type==='Path'&&c.segments[0]==='concurrent'){
      try {
        if(c.segments[1].startsWith('spawn_'))return spawnInt64(new URL('./concurrency-worker.js',import.meta.url).href,e.concurrentWorker??e.args[0].segments[0],this.eval(e.args[1]),{program:this.program,env:this.env,fsRoot:FS_REGISTRY?.fsRoot??null,args:FS_REGISTRY?.args??[],caps:FS_REGISTRY?.caps??[],netAllow:FS_REGISTRY?.netAllow??[]},({spawn_sender_int64:'sender',spawn_receiver_int64:'receiver',spawn_atomic_int64:'atomic',spawn_mutex_int64:'mutex',spawn_atomic_bool:'atomicbool',spawn_string:'string',spawn_bytes:'bytes',spawn_vec_int64:'vec_int64',spawn_sender_string:'sender',spawn_receiver_string:'receiver',spawn_sender_bytes:'sender',spawn_receiver_bytes:'receiver'})[c.segments[1]]??'int64');
        if(c.segments[1]==='join_int64')return joinInt64(this.eval(e.args[0]));
        if(c.segments[1]==='mutex_try_update')return mutexTryUpdate(this.deref(this.eval(e.args[0])),n=>this.callByName(e.concurrentWorker,[n]));
        if(c.segments[1]==='mutex_update')return mutexUpdate(this.deref(this.eval(e.args[0])),n=>this.callByName(e.concurrentWorker,[n]));
        const ops={atomic_bool:atomicBool,clone_atomic_bool:cloneAtomicBool,atomic_load_bool:atomicLoadBool,atomic_store_bool:atomicStoreBool,atomic_swap_bool:atomicSwapBool,atomic_compare_swap_bool:atomicCompareSwapBool,channel_string:channelString,send_string:sendString,recv_string:recvString,try_send_string:trySendString,try_recv_string:tryRecvString,clone_sender_string:cloneSenderString,close_sender_string:closeSenderString,close_receiver_string:closeReceiverString,channel_bytes:channelBytes,send_bytes:sendBytes,recv_bytes:recvBytes,try_send_bytes:trySendBytes,try_recv_bytes:tryRecvBytes,clone_sender_bytes:cloneSenderBytes,close_sender_bytes:closeSenderBytes,close_receiver_bytes:closeReceiverBytes,clone_sender:cloneSender,try_send_int64:trySendInt64,try_recv_int64:tryRecvInt64,start_int64:startInt64,task_result:taskResult,cancel_task:cancelTask,sleep_int64:sleepInt64,atomic_int64:atomicInt64,clone_atomic:cloneAtomic,atomic_load:atomicLoad,atomic_store:atomicStore,atomic_add:atomicAdd,mutex_int64:mutexInt64,clone_mutex:cloneMutex,channel_int64:channelInt64,send_int64:sendInt64,recv_int64:recvInt64,close_sender:closeSender,close_receiver:closeReceiver};
        return ops[c.segments[1]](...e.args.map(a=>this.deref(this.eval(a))));
      }catch(err){throw new Trap('concurrency',err.message,e);}
    }
    if (c.type === 'Path' && c.segments.length === 1 && !this.find(c.segments[0]) && !this.env.fns.has(c.segments[0])) {
      const name = c.segments[0];
      const args = e.args.map((a) => this.eval(a));
      if (name === 'print') { this.out(args[0]); return undefined; }
      if (name === 'to_string') return show(args[0]);
      if (name === 'len') {
        const a = this.deref(args[0]);
        return BigInt(typeof a === 'string' ? [...a].length : a.$vec ? a.$vec.length : a.length);
      }
      if (name === 'div_round') return this.divRound(args, e);
    }
    const f = this.eval(c);
    const args = e.args.map((a) => { const v = this.eval(a); return isRef(v) ? v : take(a, v); });
    if (f && typeof f === 'object' && f.$fn) return f.$fn(args); // a closure value
    return f(args);
  }

  divRound([a, b, scale, mode], node) {
    const s = Number(scale);
    if (s > 38) throw new Trap('arith', `scale ${s} is too large (max 38)`, node);
    if (b.u === 0n) throw new Trap('divzero', 'division by zero', node);
    const u = roundDiv(a.u * pow10(b.s + s), b.u * pow10(a.s), mode, node);
    return mkDec(u, s, a.m && !b.m);
  }
}

// The literal a compile-time value becomes, or null when it cannot become one.
const comptimeLiteral = (v, line, col, file) => {
  const at = { line, col, file };
  if (typeof v === 'bigint') return { type: 'IntLit', value: v, ...at };
  if (typeof v === 'boolean') return { type: 'BoolLit', value: v, ...at };
  if (typeof v === 'string') return { type: 'StringLit', value: v, ...at };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'IntLit', value: BigInt(v), ...at } : { type: 'FloatLit', value: v, ...at };
  if (v === null || v === undefined) return { type: 'NoneLit', ...at };
  return null;
};

const comptimeKind = (v) => (typeof v === 'bigint' || typeof v === 'number' ? 'a number' : typeof v === 'string' ? 'a string' : typeof v === 'boolean' ? 'a bool' : Array.isArray(v) || (v && typeof v === 'object') ? 'a value that is not a literal' : 'nothing');

// `comptime const NAME: T = expr;` - the expression runs while the program is compiled and its
// value replaces the expression as a literal, so every later pass sees an ordinary constant and no
// backend learns that the feature exists.
//
// The order is the interesting part. The expression has to be CHECKED before it can be run, because
// the interpreter walks the annotated tree; but the program as a whole cannot be checked before the
// value exists, because anything that uses the constant as a literal is refused until it is one. So
// the program is checked once for its annotations, the values are computed, and the caller checks
// the substituted program for real. The first verdict is thrown away - it is not a verdict, it is
// the type information the evaluator needs.
//
// A comptime expression that cannot be evaluated is refused by name and position (E0245) and never
// quietly deferred to run time: a table that the author believes is free and is not is worse than
// no comptime at all.
// WHAT A COMPTIME EXPRESSION MAY REACH, and it is a rule about the build rather than about purity
// for its own sake: a build must be a function of its sources. A value that came from a file, the
// clock, the program's arguments, the network, a random source, a process or foreign code makes the
// same sources produce different binaries, and a binary nobody can reproduce is a binary nobody can
// bisect - "it worked yesterday" stops being a statement about the code.
//
// The rule is the CAPABILITY TABLE, not a list of function names: a call is refused when the
// function it names has a capability at all, so a new fs or time entry point is refused the day it
// is added rather than the day someone remembers this check. The walk follows calls into the
// program's own functions, because `comptime const S = helper()` where helper reads a file is the
// same read one frame down, and a check that only looked at the expression would miss it.
function comptimeImpure(expr, program) {
  const fns = new Map();
  for (const it of program.items ?? []) if (it.type === 'Fn' && it.name) fns.set(it.name, it);
  const seen = new Set();
  const hits = [];
  const collect = (n, out) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) collect(x, out); return; }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Path') out.push(n.callee);
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc') continue;
      if (v && typeof v === 'object') collect(v, out);
    }
  };
  const queue = [expr];
  while (queue.length) {
    const calls = [];
    collect(queue.pop(), calls);
    for (const callee of calls) {
      const segments = callee.segments ?? [];
      const name = segments.join('::');
      const cap = CAPABILITY_OF[name] ?? RESERVED_NAMESPACES[segments[0]];
      if (cap) { hits.push({ name, cap, line: callee.line, col: callee.col, file: callee.file }); continue; }
      const fn = fns.get(name);
      if (fn && fn.body && !seen.has(name)) { seen.add(name); queue.push(fn.body); }
    }
  }
  return hits;
}

export function resolveComptime(program) {
  const items = (program.items ?? []).filter((it) => it.type === 'Const' && it.comptime);
  if (!items.length) return [];
  const diags = [];
  // The annotations the evaluator needs land on the tree it is given, and a checked tree cannot be
  // checked again: the checker writes resolved types over the syntax nodes it read (a Cast's `ty`
  // becomes a type, not a type node), so a second pass over the same objects walks the first pass's
  // output. The pre-check therefore runs on a copy, and only the substituted literal goes back into
  // the real program.
  const scratch = structuredClone(program);
  const pre = check(scratch);
  const scratchItems = new Map((scratch.items ?? []).filter((x) => x.type === 'Const').map((x) => [x.name, x]));
  const interp = new Interp(scratch, pre.env, () => {}, {});
  for (const it of items) {
    const at = { line: it.value?.line ?? it.line, col: it.value?.col ?? it.col, file: it.value?.file ?? it.file };
    // The build must be a function of its sources: refuse anything that reaches outside them, at the
    // call, before the evaluator runs - so the message names the function the author wrote rather
    // than whatever the evaluator was doing when it failed.
    const impure = comptimeImpure(scratchItems.get(it.name)?.value ?? it.value, scratch);
    if (impure.length) {
      const h = impure[0];
      diags.push({
        severity: 'error', code: 'E0245',
        message: `the comptime constant '${it.name}' calls '${h.name}', which needs the '${h.cap}' capability: a comptime expression is evaluated while the program is compiled, so it can only compute from values and other constants - a file, the clock, the arguments, the network or a random source would make the build depend on something that is not one of its sources`,
        line: h.line ?? at.line, col: h.col ?? at.col, file: h.file ?? at.file,
      });
      continue;
    }
    let value;
    try {
      value = interp.eval(scratchItems.get(it.name)?.value ?? it.value);
    } catch (e) {
      // When the program does not type-check, the evaluator is walking annotations that were never
      // written, so its own complaint ("cannot read properties of undefined") describes the mess
      // rather than the mistake. The checker's first error is the one to show: it names the thing
      // the author actually wrote, at the position they wrote it.
      const first = (pre.diagnostics ?? []).find((d) => d.severity === 'error');
      const why = first ? `${first.message} (at ${first.line}:${first.col})` : (e?.message ?? e);
      diags.push({ severity: 'error', code: 'E0245', message: `the comptime constant '${it.name}' could not be evaluated while the program was compiled: ${why}`, ...at });
      continue;
    }
    // A table: when the declared type is a fixed-size array, the computed sequence is baked as an
    // array literal, element by element. One rule covers both a Vec the function built with push and
    // an array it built directly - the second is the degenerate case of the first, not a second path.
    const declared = pre.env?.consts?.get(it.name);
    const seq = Array.isArray(value) ? value : (value && typeof value === 'object' && Array.isArray(value.$vec) ? value.$vec : null);
    if (seq && declared && declared.k === 'array') {
      const want = declared.len === null ? null : Number(declared.len);
      if (want !== null && want !== seq.length) {
        diags.push({ severity: 'error', code: 'E0245', message: `the comptime constant '${it.name}' computed ${seq.length} element${seq.length === 1 ? '' : 's'}, but its type says ${want}: a table is baked at the length it declares, never truncated and never padded`, ...at });
        continue;
      }
      const elems = [];
      let bad = -1;
      for (let k = 0; k < seq.length; k++) {
        const one = comptimeLiteral(seq[k], at.line, at.col, at.file);
        if (!one) { bad = k; break; }
        elems.push(one);
      }
      if (bad >= 0) {
        diags.push({ severity: 'error', code: 'E0245', message: `element ${bad} of the comptime constant '${it.name}' is ${comptimeKind(seq[bad])}, and every element of a table has to be a number, a string, a bool or none: the table is baked into the program as literals`, ...at });
        continue;
      }
      it.value = { type: 'ArrayLit', elems, ...at };
      it.comptime = false;
      continue;
    }
    const lit = comptimeLiteral(value, at.line, at.col, at.file);
    if (!lit) {
      diags.push({ severity: 'error', code: 'E0245', message: `the comptime constant '${it.name}' computed ${comptimeKind(value)}, and a comptime constant has to be a number, a string, a bool or none: it is baked into the program as a literal`, ...at });
      continue;
    }
    it.value = lit;
    it.comptime = false;
  }
  return diags;
}

export function load(src) {
  const program = withPrelude(parse(src));
  const comptime = resolveComptime(program);
  const res = check(program);
  const diagnostics = [...comptime, ...res.diagnostics];
  if (!res.ok || comptime.some((d) => d.severity === 'error')) throw new CheckFailed(diagnostics);
  return { program, env: res.env, diagnostics };
}

// Compiles a file and everything it imports into one checked program.
// `roots` carries package roots from the package manager (see compiler/package/).
export function loadFile(path, opts = {}) {
  // A worker's message spells its file the way the trap line above it does: relative to the
  // program's own directory.
  setEntryDir(dirname(resolve(path)));
  const loaded = loadModules(path, opts);
  loaded.program = withPrelude(loaded.program);
  const comptime = resolveComptime(loaded.program);
  const res = check(loaded.program, { file: path, warnings: !!opts.warnings });
  const hidden = loaded.diagnostics.filter(d => d.code === 'E0404');
  const diagnostics = [...loaded.diagnostics, ...comptime, ...res.diagnostics.filter(d =>
    !(d.code === 'E0100' && hidden.some(h => h.file === d.file && h.line === d.line && h.col === d.col)))];
  return {
    program: loaded.program, env: res.env, diagnostics, modules: loaded.modules, cycles: loaded.cycles,
    notes: loaded.notes ?? [],
    ok: !diagnostics.some((d) => d.severity === 'error'),
  };
}

export function runFile(path, { out = (s) => console.log(s), trackWipes = false, ir = false, ...loaderOpts } = {}) {
  const r = loadFile(path, loaderOpts);
  if (!r.ok) throw new CheckFailed(r.diagnostics);
  const interp = new Interp(r.program, r.env, out, { trackWipes, ir });
  if (!r.env.fns.has('main')) throw new MissingMain();
  return { interp, value: r.env.fns.get('main')?.node?.isAsync?awaitInt64(interp.callByName('main',[])):interp.callByName('main', []) };
}

// Runs an already compiled program and env (used for the IR pipeline).
export function runProgram(program, env, { out = (s) => console.log(s), trackWipes = false } = {}) {
  const interp = new Interp(program, env, out, { trackWipes });
  if (!env.fns.has('main')) throw new MissingMain();
  return { interp, value: env.fns.get('main')?.node?.isAsync?awaitInt64(interp.callByName('main',[])):interp.callByName('main', []) };
}

export function runSource(src, { out = (s) => console.log(s), trackWipes = false } = {}) {
  const { program, env } = load(src);
  const interp = new Interp(program, env, out, { trackWipes });
  if (!env.fns.has('main')) throw new MissingMain();
  const value = env.fns.get('main')?.node?.isAsync?awaitInt64(interp.callByName('main',[])):interp.callByName('main', []);
  return { interp, value };
}

// Runs every `fn test_*()` and reports which ones trapped.
export function runTests(src, opts = {}) {
  const { program, env } = load(src);
  return runTestsIn(program, env, opts);
}

// Same-project imports participate; vendored dependency tests are opt-in.
export function runTestsFile(path, opts = {}) {
  const r = loadFile(path, opts);
  if (!r.ok) throw new CheckFailed(r.diagnostics);
  return runTestsIn(r.program, r.env, opts);
}

function runTestsIn(program, env, { out = () => {}, onResult = () => {}, roots = [], includeDependencies = false, testSteps = 1000000, testTimeoutMs = 5000 } = {}) {
  const results = [];
  for (const [name, sig] of env.fns) {
    if (!/(^|::)test_/.test(name) || sig.params.length) continue;
    const file = sig.node?.file ?? '';
    if (!includeDependencies && roots.some(root => file.startsWith(root.dir.replace(/\\/g, '/') + '/'))) continue;
    // Each test owns its interpreter state and budget, including after a failure.
    const interp = new Interp(program, env, out);
    interp.testBudget = { steps: testSteps, deadline: Date.now() + testTimeoutMs };
    let result;
    try { interp.callFn(sig, []); result = { name, ok: true }; }
    catch (e) {
      if (!(e instanceof Trap)) throw e;
      result = { name, ok: false, message: `${e.line}:${e.col}: ${e.message}` };
    }
    results.push(result);
    onResult(result);
  }
  return results;
}

export function makeInterp(src, out = () => {}, opts = {}) {
  const { program, env } = load(src);
  return new Interp(program, env, out, opts);
}
