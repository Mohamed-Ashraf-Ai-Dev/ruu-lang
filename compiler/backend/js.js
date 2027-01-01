// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Ahead-of-time JavaScript backend.
//
// It turns an optimized IR unit into a program that runs on plain `node`, with no Ruu
// toolchain in sight: one module with the translated functions, plus the runtime module
// (compiler/backend/runtime.js, copied as ruu-runtime.mjs) that gives the generated code
// the same value shapes and the same checked arithmetic the interpreter uses.
//
// What it accepts is the subset listed in `coverage` below, and nothing is approximated:
// a construct outside the subset raises UnsupportedByBackend with the node and the
// reason, so `ruu build` fails instead of producing a program that means something else.
//
// Trait objects are in the subset. A call whose static type is a trait goes through the
// vtable this backend emits for each (trait, type) pair; a call whose static type is a
// concrete type is still a direct call to the same function.
//
// Not in the subset yet: the std natives the runtime has no exact implementation of.
// Those are things a later version can add; the seam does not change.

import { htmlPage } from './html.js';
import { readFileSync } from 'node:fs';
import { VALUE_ONLY } from './value_only.js';
import { dirname, resolve, relative } from 'node:path';
import { UnsupportedByBackend } from './errors.js';
import { takesValue, movesValue } from '../ir/takes.js';
import { syntaxTypeText } from '../types/types.js';
import { pipeGone } from './pipe_gone.js';

const CONCURRENCY = readFileSync(new URL('../interpreter/concurrency.js',import.meta.url),'utf8');
const RUNTIME_SRC = readFileSync(new URL('./runtime.js', import.meta.url), 'utf8');
// The runtime is copied verbatim into every build (as ruu-runtime.mjs, and inlined into the one
// page the html target writes), so it cannot import std/signatures.js there. Its plain-returning
// set is derived from that table here, at build time, and injected over the import line: the set
// has one source, and the emitted artifact carries a literal instead of an import. If this ever
// stops matching, the build fails loudly with a missing ./value_only.js rather than running with
// an empty set.
//
// The closed-pipe predicate is injected the same way and for the same reason: a build output has
// no compiler beside it, so the artifact gets the function's own source rather than a second
// spelling of the errno list that decides when a closed reader ends the program at 141.
const RUNTIME = RUNTIME_SRC.replace(
  "import { VALUE_ONLY } from './value_only.js';",
  `const VALUE_ONLY = new Set(${JSON.stringify([...VALUE_ONLY])});`,
).replace(
  "import { pipeGone } from './pipe_gone.js';",
  `const pipeGone = ${pipeGone.toString()};`,
);

// The directory of the file the program came from, for the fs:: sandbox.
// THE WORKER A CONCURRENCY CALL NAMES, resolved or refused. Every concurrent call names one, so a
// miss is not "no worker" - and stringifying the miss into the artifact used to write the literal
// "undefined" into `spawnInt64(import.meta.url,"undefined",...)` and into the module's export list.
// That compiles, runs, and fails three frames away in the user's program with no mention of the
// worker that was never compiled. A miss in emission costs a wrong program and shows up as nothing;
// a miss in a proof costs a leak and shows up as a number. This one is a refusal at the call site,
// and it names the worker.
export function workerFnName(fnNames, callNode, worker) {
  const name = worker == null ? null : fnNames.get(worker);
  if (!name) {
    // `callNode` is null at the module's export list, the other place a worker name is pasted into
    // the artifact and the reason a missed name must never reach workerEntries.
    const op = callNode?.callee?.segments?.[1] ?? null;
    const where = op ? `concurrent::${op}` : 'the worker export list';
    throw new UnsupportedByBackend('js', callNode ?? { type: 'Module' }, `${where} names worker '${worker ?? '(none)'}', which is not a function this program compiles`);
  }
  return name;
}

export function sourceDir(program) {
  if (program.file) return dirname(resolve(program.file));
  const walk = (v) => {
    if (!v || typeof v !== 'object') return null;
    if (Array.isArray(v)) {
      for (const x of v) { const hit = walk(x); if (hit) return hit; }
      return null;
    }
    if (typeof v.file === 'string' && v.file) return v.file;
    for (const k of Object.keys(v)) {
      if (k === 'ty' || k === 'env') continue;
      const hit = walk(v[k]);
      if (hit) return hit;
    }
    return null;
  };
  const file = walk(program);
  return file ? dirname(resolve(file)) : null;
}

const INT_TYPES = new Set(['int8', 'int16', 'int32', 'int64', 'int128', 'uint8', 'uint16', 'uint32', 'uint64', 'uint128']);
const FLOAT_TYPES = new Set(['float32', 'float64']);
const BUILTIN_NAMES = { print: 'print', to_string: 'to_string', len: 'len', div_round: 'div_round' };

// Vec methods the runtime provides, under the same names the checker installs.
const VEC_METHODS = new Set(['vec_new', 'vec_from', 'vec_len', 'vec_is_empty', 'vec_get', 'vec_push', 'vec_pop', 'vec_set', 'vec_insert', 'vec_remove', 'vec_clear']);

// A read out of a place that stays alive after the read: an element, a field, or the referent of a
// reference. `??` passes such a read through, and a Vec `get` is the same read with a bounds check.
// A value taken from one of these is copied at the consumer (see take), because the place keeps it.
function aliasesLivePlace(n) {
  if (!n) return false;
  switch (n.type) {
    case 'Index': case 'Field': return true;
    case 'Unary': return n.op === '*';
    case 'Paren': return aliasesLivePlace(n.expr);
    case 'Binary': return n.op === '??' && aliasesLivePlace(n.left);
    case 'Call': return n.target?.name === 'get' || (n.callee?.type === 'Field' && n.callee.name === 'get');
    default: return false;
  }
}

// Crypto primitives use Node where it matches, and the exact BigInt reference for Argon2id.
const CRYPTO = new Set([
  'crypto::argon2id', 'crypto::utf8', 'crypto::to_hex', 'crypto::from_hex',
  'crypto::sha256', 'crypto::sha512', 'crypto::sha3_256', 'crypto::blake2b',
  'crypto::hmac_sha256', 'crypto::hkdf_sha256',
  'crypto::random_bytes', 'crypto::random_secret', 'crypto::secure_id', 'crypto::secure_id_parse', 'crypto::prove', 'crypto::verify_proof', 'crypto::verified_payload', 'crypto::proof_to_bytes', 'crypto::proof_from_bytes',
  'crypto::secret_from_bytes', 'crypto::secret_copy', 'crypto::secret_eq',
  'crypto::secret_len', 'crypto::reveal',
  'crypto::aead_seal', 'crypto::aead_open', 'crypto::aes_gcm_seal', 'crypto::aes_gcm_open',
  'crypto::ed25519_generate', 'crypto::ed25519_public', 'crypto::ed25519_sign', 'crypto::ed25519_verify',
]);

// The core helpers: Result and optional plumbing, conversions, comparison.
const CORE = new Set([
  'core::type_name', 'core::clone', 'core::equal', 'core::to_int', 'core::to_float',
  'core::to_bool', 'core::ok', 'core::err', 'core::is_ok', 'core::is_err',
  'core::unwrap_or', 'core::error_code', 'core::error_message', 'core::is_none',
  'core::or_else', 'reflect::variant_name', 'reflect::field_names', 'reflect::field_types',
]);

function typeName(t) {
  if (!t) return null;
  if (t.k === 'prim') return t.name;
  if (t.k === 'ref') return typeName(t.inner);
  return null;
}

// The name of a struct type, through a reference if there is one. `typeName` answers for
// primitives only, so the invariant map - keyed by struct name - needs its own answer.
function structName(t) {
  if (!t) return null;
  if (typeof t === 'string') return t;
  if (t.k === 'named') return t.name;
  if (t.type === 'NamedType') return t.name;
  if (t.type === 'RefType') return structName(t.inner);
  if (t.k === 'ref') return structName(t.inner);
  return null;
}

// Whether a pattern binds a name anywhere inside it.
function bindsIn(p) {
  if (!p) return false;
  if (p.type === 'BindingPattern') return true;
  return [...(p.elems ?? []), ...(p.alts ?? [])].some(bindsIn);
}

const isInt = (t) => INT_TYPES.has(typeName(t));
const isFloat = (t) => FLOAT_TYPES.has(typeName(t));
const isDec = (t) => typeName(t) === 'decimal' || typeName(t) === 'money';
const isString = (t) => typeName(t) === 'string';
const isBool = (t) => typeName(t) === 'bool';

// Generated JavaScript identifiers. Ruu names can contain characters JavaScript does not
// allow (`id<int32>`, `a::b`), so every name goes through here once and is remembered.
class Names {
  constructor() {
    this.used = new Set();
    this.map = new Map();
  }

  get(prefix, name) {
    const key = `${prefix}${name}`;
    const hit = this.map.get(key);
    if (hit) return hit;
    let base = `$${prefix}${String(name).replace(/[^A-Za-z0-9_]/g, '_')}`;
    let out = base;
    let n = 2;
    while (this.used.has(out)) out = `${base}_${n++}`;
    this.used.add(out);
    this.map.set(key, out);
    return out;
  }
}

export default {
  id: 'js',
  target: 'a standalone JavaScript program for node',
  status: 'works',
  summary: 'Compiles to JavaScript you can run with node, for a documented subset of the language.',
  coverage: [
    'functions and methods on concrete types, including generic instances (they are monomorphised before this backend sees them)',
    'let/var, assignment, if/else, while, loop, for over a range or a collection, break, continue, return',
    'integers with checked overflow, floats, bool, string, decimals, none',
    'structs, enums with match, arrays, tuples, Vec through the native methods',
    'trait objects by value and by reference (one vtable per trait and implementing type; static calls stay direct)',
    'references: &T and &mut T, including field and index places',
    'closures and function values, ? and ?., unsafe and atomic blocks',
    'requires/ensures contracts and old()',
    'interpolated strings, "total {a + b}"',
    'the print, to_string, len and div_round builtins, the core natives, and the crypto natives',
  ],
  rejects: [
    'std natives outside the ones the runtime provides (see the message ruu build gives)',
  ],
  executable: false,

  available() {
    return { ok: true };
  },

  emit(unit, opts = {}) {
    const gen = new Generator(unit.env);
    // The source program's directory, so the artifact can confine fs:: exactly as
    // `ruu run` does. Imported files may live in different directory trees.
    gen.srcDir = sourceDir(unit.program);
    gen.names.sourceRoot = gen.srcDir;
    // --fs-root=<dir> replaces that directory and --fs-open lifts the confinement, exactly
    // as for `ruu run`; the CLI passes the resolved choice here.
    // --target=html writes one page that runs in a browser. There is no filesystem there,
    // so no directory is baked in (the build machine's path stays out of the page).
    const html = opts.target === 'html';
    gen.names.html = html;
    if (opts.fsOpen || html) gen.fsRoot = null;
    else gen.fsRoot = opts.fsRoot;
    gen.netAllow = html ? [] : (opts.netAllow ?? []);
    // The page's arguments box is the user's own input and its environment is empty, so html grants both.
    gen.caps = html ? ['args', 'env'] : (opts.caps ?? []);
    const body = gen.program(unit.program);
    if (html) {
      return {
        backend: this.id,
        files: [{ path: 'program.html', contents: htmlPage({ title: opts.title ?? 'program', program: body, runtime: RUNTIME }) }],
        entry: 'program.html',
        runHint: false,
        note: 'program.html is one self-contained page: open it in a browser (no server needed)',
      };
    }
    return {
      backend: this.id,
      files: [
        { path: 'program.mjs', contents: body },
        ...(gen.names.hasConcurrency?[{path:'ruu-concurrency.mjs',contents:CONCURRENCY}]:[]),
        { path: 'ruu-runtime.mjs', contents: RUNTIME },
      ],
      entry: 'program.mjs',
      note: 'program.mjs imports ./ruu-runtime.mjs from the same directory',
    };
  },
};

// True when the tree contains an atomic block, which is what fills the write journal.
function hasAtomicBlock(n) {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some(hasAtomicBlock);
  if (n.type === 'AtomicBlock') return true;
  for (const [k, v] of Object.entries(n)) {
    if (k === 'ty' || k === 'target' || k === 'method') continue;
    if (v && typeof v === 'object' && hasAtomicBlock(v)) return true;
  }
  return false;
}

// Collects every old(...) node in an ensure clause, each one snapshotting once.
function collectOld(n, out) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { n.forEach((x) => collectOld(x, out)); return; }
  if (n.type === 'Old') { if (!out.includes(n)) out.push(n); return; }
  for (const [k, v] of Object.entries(n)) if (k !== 'ty') collectOld(v, out);
}

// True when a subtree contains a `?`, skipping closures (they have their own return path).
// Whether a node tree still contains a read of the single-segment name `name`.
function readsName(n, name) {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some((x) => readsName(x, name));
  if (n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name) return true;
  for (const [k, v] of Object.entries(n)) {
    if (k === 'ty' || k === 'captures' || k === 'method' || k === 'target') continue;
    if (v && typeof v === 'object' && readsName(v, name)) return true;
  }
  return false;
}

// ---- small integers kept as Numbers ----
//
// A local of type int8..int32 or uint8..uint32 that is only read and written by plain code
// (arithmetic, comparisons, assignment, calls by value) lives in a JavaScript Number. Every
// read that needs the usual BigInt value converts at that point. Anything that could reach
// the variable another way (a closure, a borrow, a field or method access, an atomic block,
// a tuple or struct built from it) keeps the variable a BigInt.
const SMALL_INT = /^(u?)int(8|16|32)$/;
function smallInt(ty) {
  if (!ty || ty.k !== 'prim') return null;
  const m = SMALL_INT.exec(ty.name);
  if (!m) return null;
  const bits = Number(m[2]);
  const signed = m[1] === '';
  return { name: ty.name, bits, signed, lo: signed ? -(2 ** (bits - 1)) : 0, hi: signed ? 2 ** (bits - 1) - 1 : 2 ** bits - 1 };
}
const NUM_PARENTS = new Set(['Binary', 'Unary', 'Assign', 'Let', 'Return', 'Call', 'ExprStmt', 'If', 'While', 'Index', 'Cast', 'Interp', 'Range']);
const NUM_ARITH = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>']);
const NUM_COMPARE = new Set(['<', '>', '<=', '>=', '==', '!=']);

function patternNames(p, out = []) {
  if (!p || typeof p !== 'object') return out;
  if (Array.isArray(p)) { for (const x of p) patternNames(x, out); return out; }
  if (p.type === 'BindingPattern' && typeof p.name === 'string') out.push(p.name);
  for (const v of Object.values(p)) if (v && typeof v === 'object') patternNames(v, out);
  return out;
}

// Which `let`s (as nodes) and which parameters (as names) of a function may be Numbers.
function analyzeNumLocals(f, paramTypeOf) {
  const binds = new Map();
  const bad = new Set();
  const lets = [];
  const fors = [];
  let hasLoop = false;
  let atomic = false;
  const bind = (n) => binds.set(n, (binds.get(n) ?? 0) + 1);
  for (const p of f.params ?? []) bind(p.name);
  const walk = (n, parent, inClosure) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, parent, inClosure); return; }
    if (n.type === 'AtomicBlock') atomic = true;
    if (n.type === 'While' || n.type === 'Loop' || n.type === 'For') hasLoop = true;
    if (n.type === 'Path' && n.segments && n.segments.length === 1) {
      const okParent = parent && NUM_PARENTS.has(parent.type) && !(parent.type === 'Unary' && !['-', '!', '~'].includes(parent.op));
      if (inClosure || !okParent) bad.add(n.segments[0]);
      return;
    }
    if (n.type === 'Let') {
      if (n.pattern) for (const nm of patternNames(n.pattern)) bind(nm);
      else {
        bind(n.name);
        if (!inClosure && !n.shield && n.init && smallInt(n.init.ty)) lets.push(n);
      }
    } else if (n.type === 'For') {
      bind(n.name);
      const it = n.iter;
      if (!inClosure && n.iterKind === 'range' && it?.type === 'Range' && smallInt(it.lo?.ty) && smallInt(it.hi?.ty) && typeName(it.lo.ty) === typeName(it.hi.ty)) fors.push(n);
    }
    else if (n.type === 'Closure') for (const p of n.params ?? []) bind(p.name);
    else if (n.type === 'Arm') for (const nm of patternNames(n.pattern)) bind(nm);
    const nextParent = n.type ? n : parent;
    const nextClosure = inClosure || n.type === 'Closure';
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'captures') continue;
      if (v && typeof v === 'object') walk(v, nextParent, nextClosure);
    }
  };
  walk(f.body, null, false);
  if (atomic) return { lets: new Set(), params: new Set(), fors: new Set() };
  const okName = (nm) => binds.get(nm) === 1 && !bad.has(nm);
  const eligible = new Set(lets.filter((n) => okName(n.name)));
  const forSet = new Set(fors.filter((n) => okName(n.name)));
  const params = new Set();
  const contracts = (f.requires ?? []).length || (f.ensures ?? []).length;
  if (hasLoop && !contracts) {
    for (const p of f.params ?? []) {
      if (p.name !== 'self' && !p.ref && !p.refMut && smallInt({ k: 'prim', name: paramTypeOf(p) }) && okName(p.name)) params.add(p.name);
    }
  }
  return { lets: eligible, params, fors: forSet };
}

class Generator {
  constructor(env) {
    this.env = env ?? null;
    this.names = new Names();
    this.fnNames = new Map(); // IR function key (`f` or `Owner::method`) -> JavaScript name
    this.invariants = new Map(); // struct name -> JavaScript name of its invariant check
    this.indent = 0;
    this.consts = new Map();
    this.scope = new Map(); // Ruu name -> JavaScript identifier, for the function being emitted
    this.owner = null; // the impl's type, so a `Self` literal names the real type
    this.tmpCount = 0;
    // Expression-position if/match/block/unsafe/atomic are emitted inside an IIFE. A `return`
    // there must leave the language function, not the IIFE, so it throws RuuReturn, which the
    // function wrapper (functionText) already catches.
    this.iife = 0;
  }

  // ---- program ----

  // One row per (trait, type) pair that has an impl: the vtable. It is built here, from the
  // checked program, so a missing implementation is a compile error in the checker and not
  // a surprise at run time. Rows are keyed `Trait|Type` and hold the same functions the
  // static calls use.
  vtables() {
    const env = this.env ?? {};
    const rows = [];
    for (const [typeName, traits] of env.implsOf ?? []) {
      for (const trait of traits) {
        const tdef = env.traits?.get(trait);
        if (!tdef) continue;
        const entries = [];
        for (const tm of tdef.methods) {
          const jsName = this.fnNames.get(`${typeName}::${tm.name}`);
          if (jsName) entries.push(`${JSON.stringify(tm.name)}: ${jsName}`);
        }
        if (entries.length) rows.push(`  ${JSON.stringify(`${trait}|${typeName}`)}: { ${entries.join(', ')} }`);
      }
    }
    return `const $vt = {\n${rows.join(',\n')}\n};`;
  }

  program(program) {
    const lines = ['// Compiled from Ruu by the ruu js backend.', "import * as R from './ruu-runtime.mjs';", ''];
    // net:: reaches only the hosts --net-allow named at build time; none by default.
    {
      const table = {};
      const typeTable = {};
      for (const [n, info] of (this.env?.structs ?? new Map())) {
        if (info && info.node && info.node.fields && !info.node.builtin) {
          table[n] = info.node.fields.map((f) => f.name);
          typeTable[n] = info.node.fields.map((f) => syntaxTypeText(f.ty));
        }
      }
      lines.push(`R.setStructFields(${JSON.stringify(table)});`);
      lines.push(`R.setStructFieldTypes(${JSON.stringify(typeTable)});`);
    }
    lines.push(`R.setCaps(${JSON.stringify(this.caps ?? [])});`);
    lines.push(`R.setNetAllow(${JSON.stringify(this.netAllow ?? [])});`, '');
    if (this.fsRoot === null) {
      // --fs-open: no confinement; relative paths resolve against the working directory.
      lines.push('R.setFsRoot(null);', '');
    } else if (this.fsRoot) {
      // fs:: is confined to one directory, as `ruu run` confines it: the source program's
      // own directory unless --fs-root named another.
      lines.push(`R.setFsRoot(${JSON.stringify(this.fsRoot)});`, '');
    }
    if (this.fsRoot === undefined) lines.push('R.setFsRoot(undefined);', '');
    this.names.globals=new Map();this.names.globalReady=new Map();
    for(const it of program.items)if(it.type==='GlobalVar'){
      const id=this.names.get('g_',it.name);this.names.globals.set(it.name,id);this.names.globalReady.set(it.name,id+'_ready');lines.push(`let ${id},${id}_ready=false;`);
    }
    const headerEnd = lines.length;
    const fns = [];
    for (const it of program.items) {
      if (it.type === 'Fn') fns.push(it);
      else if (it.type === 'Struct' && (it.invariants ?? []).length) {
        const check = this.names.get('inv_', it.name);
        this.invariants.set(it.name, check);
        lines.push(this.invariantFn(it, check));
      } else if (it.type === 'Const') {
        // Resolved ONCE and used from the local: the table was written on the line above and then
        // read back inside the emitted text, which is two chances for the two to disagree and a
        // lookup whose miss would have become `const undefined = ...` in the artifact.
        const constName = this.names.get('c_', it.name);
        this.consts.set(it.name, constName);
        lines.push(`const ${constName} = ${this.expr(it.value)};`);
      }
    }
    for (const it of fns) {
      const key = it.kind === 'method' ? `${it.owner}::${it.name}` : it.name;
      this.fnNames.set(key, it.kind === 'method' ? this.names.get('m_', `${it.owner}_${it.name}`) : this.names.get('f_', it.name));
    }
    this.hasAtomic = program.items.some((it) => it.type === 'Fn' && hasAtomicBlock(it.body));
    for (const f of fns) lines.push(this.fn(f));
    const globalInits=program.items.filter(it=>it.type==='GlobalVar');
    if(globalInits.length){lines.push('function $initGlobals(){');for(const it of globalInits){
      // A global reaches the artifact only if BOTH emitted names resolved. They are set together in
      // the header loop, so a miss in one is a miss in the other - but that is a fact about the
      // header loop, not about this line, and a miss here emits `undefined=R.clone(...)`.
      const gid=this.names.globals.get(it.name),grid=this.names.globalReady.get(it.name);
      if(!gid||!grid)throw new UnsupportedByBackend('js',it,`global '${it.name}' has no emitted name or ready flag`);
      lines.push(`${gid}=R.clone(${this.expr(it.value)});${grid}=true;`);
    }lines.push('}');}
    if(this.names.hasConcurrency){
      lines.unshift("import {spawnInt64,atomicBool,cloneAtomicBool,atomicLoadBool,atomicStoreBool,atomicSwapBool,atomicCompareSwapBool,mutexTryUpdate,channelString,sendString,recvString,trySendString,tryRecvString,cloneSenderString,closeSenderString,closeReceiverString,channelBytes,sendBytes,recvBytes,trySendBytes,tryRecvBytes,cloneSenderBytes,closeSenderBytes,closeReceiverBytes,joinInt64,channelInt64,sendInt64,recvInt64,closeSender,closeReceiver,atomicInt64,cloneAtomic,atomicLoad,atomicStore,atomicAdd,mutexInt64,cloneMutex,mutexUpdate,lazyInt64,awaitInt64,sleepInt64,startInt64,taskResult,cancelTask,cloneSender,trySendInt64,tryRecvInt64} from './ruu-concurrency.mjs';", "import {workerData} from 'node:worker_threads';");
      // A WORKER NAME REACHES THE EXPORT LIST ONLY IF IT RESOLVES. This line pasted whatever the
      // lookup returned, so a name that missed anywhere upstream became `export {undefined as
      // undefined}` in the artifact - a module exporting nothing under a name nothing can refer to.
      for(const name of this.names.workerEntries??[]){const workerName=workerFnName(this.fnNames,null,name);lines.push(`export {${workerName} as ${workerName}};`);}
    }
    lines.push(this.vtables());
    const main = this.names.get('f_', 'main');
    const init=globalInits.length?'$initGlobals':'null',asyncMain=!!fns.find(f=>f.name==='main')?.isAsync;
    lines.push(this.names.hasConcurrency?`if(workerData?.ruuConcurrent){if(${init})${init}();}else await R.runEntry(${main},import.meta.url,${asyncMain},${init});`:`await R.runEntry(${main},import.meta.url,false,${init});`);

    const hoisted = [...(this.names.wheres ?? new Map())].map(([text, id]) => `const ${id} = ${text};`);
    if (hoisted.length) lines.splice(headerEnd, 0, ...hoisted, '');
    return lines.join('\n') + '\n';
  }

  // `invariant w >= 0.0` reads the fields by name, so the check runs with each field
  // bound to the value inside the struct.
  invariantFn(struct, name) {
    const inner = new Generator(this.env);
    inner.names = this.names;
    inner.fnNames = this.fnNames;
    inner.consts = this.consts;
    inner.invariants = this.invariants;
    inner.indent = 1;
    inner.scope = new Map();
    for (const f of struct.fields ?? []) {
      const field = f.name ?? f;
      inner.scope.set(field, { id: `$self.f.${field}`, ref: false });
    }
    const checks = struct.invariants.map((inv) => `  if (!(${inner.expr(inv)})) return false;`);
    return `function ${name}($self) {\n${checks.join('\n')}\n  return true;\n}`;
  }

  fn(f) {
    const name = this.fnNames.get(f.kind === 'method' ? `${f.owner}::${f.name}` : f.name);
    const params = f.params.map((p) => this.names.get('v_', `${name}_${p.name}`));
    if (f.export) throw new UnsupportedByBackend('js', f, `export fn '${f.name}' is for the wasm backend (--backend=wasm, with --target=html for a page); the js backend would build it as an ordinary function that nothing calls`);
    if (f.extern && f.extern.abi === 'C') throw new UnsupportedByBackend('js', f, `extern "C" function '${f.name}' needs the native llvm backend (--backend=llvm --link=<library>); JavaScript cannot call C libraries`);
    if (f.extern) return `function ${name}(${params.join(', ')}${params.length ? ', ' : ''}$hostWhere) { return R.hostCall(${JSON.stringify(f.extern.name)}, [${params.join(', ')}], ${JSON.stringify(f.extern.params)}, ${JSON.stringify(f.extern.ret)}, ${"$hostWhere ?? " + this.where(f)}); }`;
    const inner = this.generatorFor(f, params);
    if(f.isAsync){if(this.names.html)throw new UnsupportedByBackend('js',f,'async browser execution is not implemented');this.names.hasConcurrency=true;}
    const num = f.body && !f.isAsync ? analyzeNumLocals(f, (p) => this.typeOfParam(p)) : { lets: new Set(), params: new Set(), fors: new Set() };
    this.names.numLets = num.lets;
    this.names.numFors = num.fors;
    const prologue = [];
    f.params.forEach((p, i) => {
      if (!num.params.has(p.name)) return;
      const id = this.names.get('v_', `${name}_${p.name}_n`);
      prologue.push(`${inner.pad()}let ${id} = Number(${params[i]});`);
      inner.scope.set(p.name, { id, ref: false, type: this.typeOfParam(p), num: true });
    });
    const body = f.body ? [...prologue, ...inner.bodyLines(f.body)] : [];
    const requires = f.requires ?? [];
    const ensures = f.ensures ?? [];
    if (!requires.length && !ensures.length) {
      if(f.isAsync)return `function ${name}(${params.join(',')}) { return lazyInt64(async()=>{ R.enterCall(${this.where(f)});try{\n${body.join('\n')}\n}finally{R.leaveCall();}}); }`;
      return this.functionText(name, params, body, this.where(f), { journal: this.hasAtomic });
    }
    // The body moves into its own function so a contract can look at the value that
    // came out of it, whichever `return` produced it.
    const label = f.kind === 'method' ? `${f.owner}::${f.name}` : f.name;
    const entry = inner.where(f);
    const lines = [`function ${name}(${params.join(', ')}) {`];
    // old(...) is read before the body runs, so each one is snapshotted here.
    const olds = [];
    for (const c of ensures) collectOld(c, olds);
    olds.forEach((o, i) => { lines.push(`  const ${inner.oldName(o)} = R.clone(${inner.expr(o.expr)});`); });
    for (const r of requires) {
      // The position is the clause's own, which is what the interpreter reports.
      lines.push(`  if (${inner.expr(r)} !== true) R.trap('contract', ${JSON.stringify(`precondition failed in '${label}'`)}, ${inner.where(r)});`);
    }
    lines.push(`  const $ret = ${name}$body(${params.join(', ')});`);
    if (ensures.length) {
      const tail = this.generatorFor(f, params);
      tail.indent = 1;
      tail.olds = inner.olds;
      tail.scope.set('result', { id: '$ret' });
      const checks = ensures.map((c) => `  if (${tail.expr(c)} !== true) R.trap('contract', ${JSON.stringify(`postcondition failed in '${label}'`)}, ${tail.where(c)});`);
      lines.push('  {', ...checks, '  }');
    }
    lines.push('  return $ret;', '}');
    lines.push(this.functionText(`${name}$body`, params, body, this.where(f), { journal: this.hasAtomic }));
    return lines.join('\n');
  }

  // A function body runs with the journal cleared, so a write inside a called function is
  // never undone by an atomic block in its caller. That is what the interpreter does.
  functionText(name, params, body, where, opts = {}) {
    // The depth counter is touched in place rather than through a call on every frame: the
    // same 10000 limit, the same trap and the same counter the closure wrapper uses, with
    // two fewer calls per entry and exit. The try/finally stays, because it is what unwinds
    // the counter on every exit path, including a return out of an expression-position block.
    const head = [
      `  if (++R.calls.depth > 10000) R.stackTrap(${where});`,
      `  R.calls.last = ${where};`,
    ];
    const tail = ['    R.calls.depth--;'];
    // An atomic block is the only thing that fills the journal, so a program with none pays
    // nothing for the per-call journal save and restore.
    const saved = opts.journal ? this.tmp('j') : null;
    if (saved) { head.push(`  const ${saved} = R.jenter();`); tail.unshift(`    R.jexit(${saved});`); }
    return [
      `function ${name}(${params.join(', ')}) {`,
      ...head,
      '  try {',
      ...body.map((l) => `  ${l}`),
      '  } catch ($return) {',
      '    if ($return instanceof R.RuuReturn) return $return.value;',
      '    throw $return;',
      '  } finally {',
      ...tail,
      '  }',
      '}',
    ].join('\n');
  }

  generatorFor(f, params) {
    const g = new Generator(this.env);
    g.names = this.names;
    g.fnNames = this.fnNames;
    g.consts = this.consts;
    g.invariants = this.invariants;
    g.indent = 1;
    g.owner = f.owner ?? null;
    f.params.forEach((p, i) => g.scope.set(p.name, { id: params[i], ref: !!(p.ref || p.refMut), type: this.typeOfParam(p) }));
    return g;
  }

  // ---- statements ----

  bodyLines(block, asTail = true) {
    const outer = this.scope;
    this.scope = new Map(outer);
    try {
      const lines = [];
      if (block.type !== 'Block') {
        lines.push(`${this.pad()}return ${this.expr(block)};`);
        return lines;
      }
      for (const s of block.stmts) lines.push(...this.stmt(s));
      if (block.tail) lines.push(...this.stmt({ type: 'ExprStmt', expr: block.tail }, asTail));
      return lines;
    } finally {
      this.scope = outer;
    }
  }

  // `asTail` marks a statement that is the last thing a block does, so an if/match in
  // that position returns from the function instead of producing a value nobody reads.
  // `x?` returns from the enclosing function when the value is none or Err. JavaScript has
  // no such operator, so a private return signal carries it to the function boundary.
  stmt(s, asTail = false) {
    return this.stmtLines(s, asTail);
  }

  // Propagation stays in the expression so short-circuiting, branches and loop
  // conditions keep their original evaluation order. Function boundaries catch it.
  stmtLines(s, asTail = false) {
    const pad = this.pad();
    switch (s.type) {
      case 'Let': {
        if (s.pattern) {
          const tmp = this.tmp('destr');
          const lines = [`${pad}const ${tmp} = ${this.expr(s.init)};`];
          for (const [i, pat] of (s.pattern.elems ?? []).entries()) {
            if (pat.type !== 'BindingPattern') continue;
            const et = s.init?.ty && s.init.ty.k === 'tuple' ? typeName(s.init.ty.elems[i]) : null;
            lines.push(`${pad}${s.mutable ? 'let' : 'const'} ${this.local(pat.name, et)} = ${tmp}.$t[${i}];`);
          }
          return lines;
        }
        const ty = typeName(s.init?.ty) ?? null;
        if (!s.init) return [`${pad}let ${this.local(s.name, ty)};`];
        this.refuseDynFromValue(s.init, s.ty);
        // Binding copies, the way the interpreter copies: `let q = p;` leaves q its own value.
        // The initializer is translated before the new name exists, so `let x = x * 10;` in an inner
        // scope reads the outer x.
        if (this.names.numLets?.has(s)) {
          const numInit = this.numExpr(s.init);
          return [`${pad}let ${this.local(s.name, ty, true)} = ${numInit};`];
        }
        const init = this.expr(s.init);
        return [`${pad}let ${this.local(s.name, ty)} = ${this.take(s.init, init)};`];
      }
      case 'Assign': return [`${pad}${this.assign(s)};`];
      case 'ExprStmt': {
        const e = s.expr;
        if (e.type === 'Assign') return [`${pad}${this.assign(e)};`];
        // In statement position an if or a match is control flow, not a value: emitting it
        // as an expression would turn its `return` into a return from a wrapper.
        if (e.type === 'If') return this.ifLines(e, asTail);
        if (e.type === 'Match') return this.matchLines(e, asTail);
        if (e.type === 'AtomicBlock') return this.atomicLines(e);
        if (e.type === 'UnsafeBlock' || e.type === 'Block') return this.unsafeLines(e, asTail);
        if (asTail) return [`${pad}return ${this.expr(e)};`];
        return [`${pad}${this.expr(e)};`];
      }
      case 'Return': {
        if (this.iife > 0) return [`${pad}throw new R.RuuReturn(${s.value ? this.expr(s.value) : 'undefined'});`];
        return [`${pad}return${s.value ? ` ${this.expr(s.value)}` : ''};`];
      }
      case 'Break': return [`${pad}break;`];
      case 'Continue': return [`${pad}continue;`];
      case 'Assert': case 'Verify': {
        const word = s.type === 'Assert' ? 'assert' : 'verify';
        const msg = s.message ? this.expr(s.message) : "'condition is false'";
        return [`${pad}if (${this.expr(s.cond)} !== true) R.trap('contract', ${JSON.stringify(`${word} failed: `)} + ${msg}, ${this.where(s)});`];
      }
      case 'AtomicBlock': return this.atomicLines(s);
      case 'While': return [`${pad}while (${this.expr(s.cond)}) {`, ...this.bodyLines(s.body, false).map((l) => `  ${l}`), `${pad}}`];
      case 'Loop': return [`${pad}while (true) {`, ...this.bodyLines(s.body, false).map((l) => `  ${l}`), `${pad}}`];
      case 'For': return this.forLines(s);
      default: throw new UnsupportedByBackend('js', s, 'statement not handled by this backend');
    }
  }

  // `atomic { .. }` is a transaction: every write in the block is journalled, and a trap
  // inside it undoes them. Leaving the block any other way, a `return` included, keeps them.
  atomicLines(e) {
    const pad = this.pad();
    const j = this.tmp('j'), err = this.tmp('e'), done = this.tmp('done');
    this.atomic = (this.atomic ?? 0) + 1;
    let body;
    try {
      body = this.bodyLines(e.body ?? e);
    } finally {
      this.atomic -= 1;
    }
    return [
      `${pad}{`,
      `${pad}  const ${j} = R.beginAtomic();`,
      `${pad}  let ${done} = false;`,
      `${pad}  try {`,
      ...body.map((l) => `  ${l}`),
      `${pad}  } catch (${err}) {`,
      `${pad}    if (${err} instanceof R.RuuTrap) { R.abortAtomic(${j}); ${done} = true; }`,
      `${pad}    throw ${err};`,
      `${pad}  } finally {`,
      `${pad}    if (!${done}) R.commitAtomic(${j});`,
      `${pad}  }`,
      `${pad}}`,
    ];
  }

  // `unsafe { .. }` is a block the checker leaves alone. In statement position it is emitted
  // inline, so a `return` inside it leaves the function rather than a wrapper.
  unsafeLines(e, asTail) {
    const pad = this.pad();
    const body = e.body ?? e;
    const lines = [`${pad}{`];
    if (body.type !== 'Block') {
      lines.push(`${pad}  ${asTail ? 'return ' : ''}${this.expr(body)};`);
      lines.push(`${pad}}`);
      return lines;
    }
    const outer = new Map(this.scope);
    for (const s of body.stmts) lines.push(...this.stmt(s));
    if (body.tail) lines.push(...this.stmt({ type: 'ExprStmt', expr: body.tail }, asTail));
    this.scope = outer;
    lines.push(`${pad}}`);
    return lines;
  }

  forLines(s) {
    if (s.iterKind === 'vec' || s.iterKind === 'array' || s.iterKind === 'bytes') return this.forOverCollection(s);
    if (s.iterKind !== 'range') throw new UnsupportedByBackend('js', s, 'only `for x in a..b` and `for x in <collection>` are in this backend yet');
    const it = s.iter;
    if (it.type !== 'Range') throw new UnsupportedByBackend('js', it, 'the loop iterates something that is not a range');
    const isNum = !!this.names.numFors?.has(s);
    const loExpr = isNum ? this.numExpr(it.lo) : this.expr(it.lo), hiExpr = isNum ? this.numExpr(it.hi) : this.expr(it.hi);
    const outer = this.scope;
    this.scope = new Map(outer);
    const v = isNum ? this.local(s.name, typeName(it.lo.ty), true) : this.local(s.name);
    const pad = this.pad();
    const cmp = it.inclusive ? '<=' : '<';
    const lo = this.tmp('lo'), hi = this.tmp('hi');
    const lines = [`${pad}{`];
    lines.push(`${pad}  const ${lo} = ${loExpr};`);
    lines.push(`${pad}  const ${hi} = ${hiExpr};`);
    lines.push(`${pad}  for (let ${v} = ${lo}; ${v} ${cmp} ${hi}; ${v} = ${v} + ${isNum ? '1' : '1n'}) {`);
    lines.push(...this.bodyLines(s.body, false).map((l) => `  ${l}`));
    lines.push(`${pad}  }`);
    lines.push(`${pad}}`);
    this.scope = outer;
    return lines;
  }

  // `for x in vec` walks a copy, so pushing inside the body does not change what
  // the loop still visits, and each element is cloned the way the interpreter clones it.
  forOverCollection(s) {
    const pad = this.pad();
    const it = this.tmp('it'), el = this.tmp('el');
    // A bytes value is a Uint8Array in this runtime, and its elements are numbers, so the loop
    // variable is built with BigInt: every integer in this backend is a BigInt.
    const isBytes = s.iterKind === 'bytes';
    const src = isBytes
      ? `R.deref(${this.expr(s.iter)})`
      : s.iterKind === 'array'
      ? `[...R.deref(${this.expr(s.iter)})]`
      : `R.deref(${this.expr(s.iter)}).$vec.slice()`;
    const outer = this.scope;
    this.scope = new Map(outer);
    const v = this.local(s.name);
    const lines = [`${pad}{`];
    lines.push(`${pad}  const ${it} = ${src};`);
    lines.push(`${pad}  for (const ${el} of ${it}) {`);
    lines.push(`${pad}    const ${v} = ${isBytes ? `BigInt(${el})` : `R.clone(${el})`};`);
    lines.push(...this.bodyLines(s.body, false).map((l) => `  ${l}`));
    lines.push(`${pad}  }`);
    lines.push(`${pad}}`);
    this.scope = outer;
    return lines;
  }

  assign(s) {
    const t = s.target;
    if (t.type === 'Path' && t.segments.length === 1 && this.scope.get(t.segments[0])?.num) {
      const l = this.scope.get(t.segments[0]);
      const rhs = s.op === '=' ? s.value : { type: 'Binary', op: s.op.slice(0, -1), left: t, right: s.value, ty: t.ty, line: s.line, col: s.col, file: s.file };
      return `${l.id} = ${this.numExpr(rhs)}`;
    }
    // `a += b` is `a = a + b` with the place read before it is written.
    const value = s.op === '='
      ? this.take(s.value, this.expr(s.value))
      : this.expr({ type: 'Binary', op: s.op.slice(0, -1), left: t, right: s.value, ty: t.ty, line: s.line, col: s.col, file: s.file });
    const set = this.write(t, value);
    // A field write on a struct with invariants re-checks them, as the interpreter does.
    const guard = t.type === 'Field' ? this.invariants.get(this.structOf(t.object) ?? '') : null;
    // The position of the whole statement, which is the position the interpreter reports.
    return guard ? `${set}, R.checkInvariants(${this.base(t.object)}, ${guard}, ${this.where(s)})` : set;
  }

  // A closure becomes a JavaScript arrow function. A plain closure reads the enclosing
  // variables themselves, which is what capture means in Ruu: a write inside it is a write
  // outside. A `move` closure copies what it captures first, so it keeps the value it saw.
  closure(e) {
    const caps = e.captures ?? [];
    const inner = new Generator(this.env);
    inner.names = this.names;
    inner.fnNames = this.fnNames;
    inner.consts = this.consts;
    inner.invariants = this.invariants;
    inner.owner = this.owner;
    inner.indent = this.indent + (e.isMove && caps.length ? 2 : 1);
    const setup = [];
    for (const c of caps) {
      const hit = this.scope.get(c.name);
      // Constant propagation replaces reads of a literal-bound `let` and drops the binding,
      // but the closure's capture list still names it. If the body no longer reads the name
      // there is nothing to capture; only a name the body still reads is a real failure.
      if (!hit && !readsName(e.body, c.name)) continue;
      if (!hit) throw new UnsupportedByBackend('js', e, `the closure captures '${c.name}', which this backend cannot reach here`);
      if (e.isMove) {
        const id = inner.names.get('v_', `cap_${c.name}_${inner.scope.size}`);
        setup.push(`const ${id} = R.clone(${hit.id});`);
        inner.scope.set(c.name, { id, ref: false, type: hit.type ?? null });
      } else {
        inner.scope.set(c.name, { id: hit.id, ref: false, type: hit.type ?? null });
      }
    }
    const params = e.params.map((p) => inner.local(p.name, this.typeOfParam(p)));
    const body = inner.bodyLines(e.body);
    const jsaved = inner.tmp('j');
    const fn = `(${params.join(', ')}) => {\n  R.enterCall(${this.where(e)});\n  const ${jsaved} = R.jenter();\n  try {\n${body.map((l) => `  ${l}`).join('\n')}\n  } catch ($return) { if ($return instanceof R.RuuReturn) return $return.value; throw $return; } finally { R.jexit(${jsaved}); R.leaveCall(); }\n${inner.pad()}}`;
    if (!setup.length) return fn;
    const pad = this.pad();
    return `(() => {\n${setup.map((l) => `  ${l}`).join('\n')}\n  return ${fn};\n${pad}})()`;
  }

  // Writes `value` into a place. A write through a reference goes through the reference's
  // setter, which is what makes the caller's own variable change.
  write(t, value) {
    // An index write goes through the bounds-checked setter (the interpreter traps on a
    // bad index; a raw JS store would silently grow the vector or array instead).
    const indexSet = (v) => this.hasNum(t.index) && smallInt(t.index.ty) ? `R.indexSetN(${this.base(t.object)}, ${this.numExpr(t.index)}, ${v}, ${this.where(t)})` : `R.indexSet(${this.base(t.object)}, ${this.expr(t.index)}, ${v}, ${this.where(t)})`;
    const plain = () => {
      if (t.type === 'Unary' && t.op === '*') return `${this.expr(t.operand)}.$r.set(${value})`;
      if (t.type === 'Index') return indexSet(value);
      return `${this.place(t)} = ${value}`;
    };
    // Inside an atomic block every write goes through the journal, so a trap can undo it.
    if (!this.atomic) return plain();
    const tmp = this.tmp('w');
    const derefTarget = t.type === 'Unary' && t.op === '*';
    const get = derefTarget ? `${this.expr(t.operand)}.$r.get()`
      : t.type === 'Index' ? (this.hasNum(t.index) && smallInt(t.index.ty) ? `R.indexGetN(${this.base(t.object)}, ${this.numExpr(t.index)}, ${this.where(t)})` : `R.indexGet(${this.base(t.object)}, ${this.expr(t.index)}, ${this.where(t)})`)
      : this.place(t);
    const set = derefTarget ? `${this.expr(t.operand)}.$r.set(${tmp})`
      : t.type === 'Index' ? indexSet(tmp)
      : `${this.place(t)} = ${tmp}`;
    return `R.jset({ get: () => ${get}, set: (${tmp}) => { ${set}; } }, ${value})`;
  }

  // How a field place is addressed: a struct keeps fields in `.f`, a tuple keeps its elements
  // in `.$t` (so `t.0` is `.$t[0]`, the same slot a read of `t.0` uses).
  fieldKey(n) {
    let t = n.object.ty;
    while (t && t.k === 'ref') t = t.inner;
    return t && t.k === 'tuple' ? `.$t[${Number(n.name)}]` : `.f.${n.name}`;
  }

  // The left side of an assignment: a local, a field, an index, or a place behind a
  // reference (`*self = v`).
  place(t) {
    if (t.type === 'Path'){const name=t.segments[0];return !this.scope.has(name)&&this.names.globals?.has(name)?this.names.globals.get(name):this.path(t);}
    if (t.type === 'Field') return `${this.base(t.object)}${this.fieldKey(t)}`;
    if (t.type === 'Index') {
      const obj = this.base(t.object);
      const idx = `Number(${this.expr(t.index)})`;
      return t.object.ty && t.object.ty.k === 'array' ? `${obj}[${idx}]` : `${obj}.$vec[${idx}]`;
    }
    throw new UnsupportedByBackend('js', t, 'cannot assign to this kind of place');
  }

  ifLines(e, asTail) {
    const pad = this.pad();
    const lines = [`${pad}if (${this.expr(e.cond)}) {`];
    lines.push(...this.branchBody(e.then, asTail));
    if (e.otherwise) {
      lines.push(`${pad}} else {`);
      lines.push(...this.branchBody(e.otherwise, asTail));
    }
    lines.push(`${pad}}`);
    return lines;
  }

  branchBody(b, asTail) {
    if (!b) return [];
    if (b.type === 'If') return this.ifLines(b, asTail).map((l) => `  ${l}`);
    const inner = new Generator(this.env);
    inner.names = this.names;
    inner.fnNames = this.fnNames;
    inner.consts = this.consts;
    inner.invariants = this.invariants;
    inner.scope = new Map(this.scope);
    inner.atomic = this.atomic;
    inner.iife = this.iife;
    inner.indent = this.indent + 1;
    if (!asTail && b.type !== 'Block') return inner.stmt({ type: 'ExprStmt', expr: b }).map((l) => `  ${l}`);
    if (!asTail) return inner.bodyLines(b, false).map((l) => `  ${l}`);
    // A branch in tail position returns its value; a block that ends in if/match does
    // the same thing one level down.
    const lines = [];
    const block = b.type === 'Block' ? b : { type: 'Block', stmts: [], tail: b };
    for (const s of block.stmts) lines.push(...inner.stmt(s).map((l) => `  ${l}`));
    if (block.tail) lines.push(...inner.stmt({ type: 'ExprStmt', expr: block.tail }, true).map((l) => `  ${l}`));
    return lines;
  }

  matchLines(m, asTail) {
    const pad = this.pad();
    const subject = this.tmp('match');
    // A scrutinee that is the last use of its local hands its payloads to the arm instead
    // of copying them out of it.
    const own = !!m.scrutinee?.$owned;
    const lines = [`${pad}{`, `${pad}  const ${subject} = R.deref(${this.expr(m.scrutinee)});`];
    // A guard that reads the arm's own bindings has to run after they exist, which an
    // `if (test) {...} else if` chain cannot do: the bindings are declared inside the branch.
    // Such a match is emitted in order as a labelled block instead: each arm tests its pattern,
    // binds, runs its guard, and on success runs its body and leaves the block.
    if (m.arms.some((arm) => arm.guard && bindsIn(arm.pattern))) return this.guardedMatchLines(m, asTail, subject, lines, own);
    let first = true;
    let rest = null;
    for (const arm of m.arms) {
      const p = arm.pattern;
      // A bare binding or a wildcard, with no guard to run, is the arm that takes the rest.
      if (!arm.guard && (p.type === 'WildcardPattern' || p.type === 'BindingPattern')) {
        rest = arm;
        continue;
      }
      const binds = [];
      const test = this.patternTest(p, subject, binds, own);
      lines.push(`${pad}  ${first ? 'if' : 'else if'} (${test}${arm.guard ? ` && ${this.expr(arm.guard)}` : ''}) {`);
      for (const b of binds) lines.push(`${pad}    ${b}`);
      lines.push(...this.branchBody(arm.body, asTail).map((l) => `  ${l}`));
      lines.push(`${pad}  }`);
      first = false;
    }
    if (rest) {
      // With no earlier arm there is no `if` to hang an `else` on: a lone catch-all is a block.
      lines.push(first ? `${pad}  {` : `${pad}  else {`);
      if (rest.pattern.type === 'BindingPattern') {
        const name = this.local(rest.pattern.name, typeName(rest.pattern.ty));
        lines.push(`${pad}    const ${name} = ${own ? subject : `R.clone(${subject})`};`);
      }
      lines.push(...this.branchBody(rest.body, asTail).map((l) => `  ${l}`));
      lines.push(`${pad}  }`);
    } else if (asTail && !first) {
      lines.push(`${pad}  else { R.trap('internal', 'match fell through', ${this.where(m)}); }`);
    }
    lines.push(`${pad}}`);
    return lines;
  }

  guardedMatchLines(m, asTail, subject, lines, own = false) {
    const pad = this.pad();
    // A label cannot be shadowed by a nested label of the same name (a block can), and the
    // generators of nested bodies each count their own temporaries, so the counter lives on the
    // shared name table.
    this.names.labels = (this.names.labels ?? 0) + 1;
    const label = `$arms${this.names.labels}`;
    lines.push(`${pad}  ${label}: {`);
    for (const arm of m.arms) {
      const binds = [];
      const test = this.patternTest(arm.pattern, subject, binds, own);
      lines.push(`${pad}    if (${test}) {`);
      for (const b of binds) lines.push(`${pad}      ${b}`);
      const body = this.branchBody(arm.body, asTail).map((l) => `    ${l}`);
      if (arm.guard) {
        lines.push(`${pad}      if (${this.expr(arm.guard)}) {`);
        lines.push(...body.map((l) => `  ${l}`));
        lines.push(`${pad}        break ${label};`);
        lines.push(`${pad}      }`);
      } else {
        lines.push(...body);
        lines.push(`${pad}      break ${label};`);
      }
      lines.push(`${pad}    }`);
    }
    lines.push(`${pad}    R.trap('internal', 'match fell through', ${this.where(m)});`);
    lines.push(`${pad}  }`);
    lines.push(`${pad}}`);
    return lines;
  }

  // A pattern becomes a test over `subject` plus the bindings its arm needs. `subject` is a
  // plain JS expression naming the value, so a test may read it as often as it likes.
  patternTest(p, subject, binds, own = false) {
    switch (p.type) {
      case 'WildcardPattern': return 'true';
      case 'BindingPattern': {
        const name = this.local(p.name, typeName(p.ty));
        binds.push(`const ${name} = ${own ? subject : `R.clone(${subject})`};`);
        return 'true';
      }
      case 'LiteralPattern': return `R.deepEq(${this.expr(p.value)}, ${subject})`;
      case 'RangePattern': {
        const lo = this.expr(p.lo), hi = this.expr(p.hi);
        return `(${subject} >= ${lo} && ${subject} ${p.inclusive ? '<=' : '<'} ${hi})`;
      }
      case 'TuplePattern': {
        const tests = p.elems.map((el, i) => this.patternTest(el, `${subject}.$t[${i}]`, binds, own));
        return `(${tests.join(' && ')})`;
      }
      case 'OptionalPattern': return `(${subject} !== null && ${this.patternTest(p.elems[0], subject, binds, own)})`;
      case 'VariantPattern': {
        const tag = JSON.stringify(p.path[p.path.length - 1]);
        const inner = p.elems.map((el, i) => this.patternTest(el, `${subject}.vals[${i}]`, binds, own));
        return `(${subject}.tag === ${tag}${inner.length ? ` && ${inner.join(' && ')}` : ''})`;
      }
      case 'OrPattern': {
        // Every alternative binds the same names to the same value, so one set of bindings
        // serves them all; a pattern that binds differently would be a checker error.
        if (p.alts.some((a) => bindsIn(a))) {
          // Each alternative reaches the same names through a different path, so every name is
          // bound once to the path of whichever alternative matched. The checker guarantees all
          // alternatives bind the same names at the same types.
          const names = (q) => (!q ? [] : q.type === 'BindingPattern' ? [q.name] : [...(q.elems ?? []), ...(q.alts ?? [])].flatMap(names));
          const perAlt = p.alts.map((a) => {
            const own = [];
            const test = this.patternTest(a, subject, own);
            const ids = new Map(names(a).map((n) => [n, this.scope.get(n).id]));
            const rhs = new Map(own.map((b) => { const m = /^const (\S+) = ([\s\S]*);$/.exec(b); return [m[1], m[2]]; }));
            // Checked HERE, where the map is built, rather than where it is pasted into the match
            // chain: a binding whose alternative produced no right-hand side would have reached the
            // emitted text as the string "undefined", which is a program that compiles.
            const byName = new Map();
            for (const [n, id] of ids) {
              const rhsText = rhs.get(id);
              if (rhsText === undefined) throw new UnsupportedByBackend('js', a, `alternative '${n}' binds a name with no emitted value`);
              byName.set(n, rhsText);
            }
            return { test, byName };
          });
          const last = perAlt[perAlt.length - 1];
          for (const [n] of last.byName) {
            const id = this.scope.get(n).id;
            let chain = 'undefined';
            for (let i = perAlt.length - 1; i >= 0; i--) {
              // Bound before it is used, so the value in the chain is one this loop read and checked
              // rather than a second lookup whose miss would paste "undefined" into the artifact.
              const altRhs = perAlt[i].byName.get(n);
              if (altRhs === undefined) throw new UnsupportedByBackend('js', m, `alternative binds '${n}' with no emitted value`);
              chain = i === perAlt.length - 1 ? altRhs : `(${perAlt[i].test}) ? ${altRhs} : ${chain}`;
            }
            binds.push(`const ${id} = ${chain};`);
          }
          return `(${perAlt.map((a) => a.test).join(' || ')})`;
        }
        return `(${p.alts.map((a) => this.patternTest(a, subject, binds)).join(' || ')})`;
      }
      default: throw new UnsupportedByBackend('js', p, 'this pattern is not in the backend yet');
    }
  }

  // ---- expressions ----

  // One snapshot per old(...) node, taken at function entry.
  oldName(node) {
    if (!this.olds) this.olds = new Map();
    if (!this.olds.has(node)) this.olds.set(node, this.tmp('old'));
    return this.olds.get(node);
  }

  expr(e) {
    switch (e.type) {
      case 'IntLit': return `${BigInt(e.value)}n`;
      // A float32 literal is rounded to single precision where it is written, as the
      // interpreter does; arithmetic only rounds results, so an unrounded literal leaks.
      case 'FloatLit': { const txt = Object.is(e.value, -0) ? '(-0)' : String(e.value); return e.ty && typeName(e.ty) === 'float32' ? `Math.fround(${txt})` : txt; }
      case 'DecimalLit': return `R.parseDec(${JSON.stringify(String(e.value))}, ${isDec(e.ty) && typeName(e.ty) === 'money'})`;
      case 'StringLit': return JSON.stringify(e.value);
      case 'Interp': {
        const pieces = e.parts.map((p) => (p.kind === 'text' ? JSON.stringify(p.value) : `R.to_string(${this.expr(p.expr)})`));
        return `(${pieces.join(' + ')})`;
      }
      case 'BoolLit': return String(!!e.value);
      case 'NoneLit': return 'null';
      case 'Old': return this.oldName(e);
      case 'Path': return this.path(e);
      case 'Field': {
        const obj = this.base(e.object);
        if (this.fieldKey(e).startsWith('.$t')) return `${obj}${this.fieldKey(e)}`; // tuple, possibly behind a reference
        return `R.readField(${obj}, ${JSON.stringify(e.name)}, ${this.where(e)})`;
      }
      case 'Index': return this.hasNum(e.index) && smallInt(e.index.ty) ? `R.indexGetN(${this.base(e.object)}, ${this.numExpr(e.index)}, ${this.where(e)})` : `R.indexGet(${this.base(e.object)}, ${this.expr(e.index)}, ${this.where(e)})`;
      case 'Binary': return this.binary(e);
      case 'Unary': return this.unary(e);
      case 'Cast': return this.cast(e);
      case 'Call': return this.call(e);
      case 'StructLit': {
        let name = e.resolved ?? e.path[e.path.length - 1];
        if (name === 'Self' && this.owner) name = this.owner;
        // A field declared `&dyn` goes through the same refusal as a `let` and a call argument.
        const decl = this.env?.structs?.get(name)?.node;
        if (decl && Array.isArray(decl.fields)) {
          const byName = new Map(decl.fields.map((f) => [f.name, f]));
          for (const f of e.fields) { const fd = byName.get(f.name); if (fd) this.refuseDynFromValue(f.value, fd.ty); }
        }
        const built = `R.struct(${JSON.stringify(name)}, { ${e.fields.map((f) => `${f.name}: ${this.expr(f.value)}`).join(', ')} })`;
        const check = this.invariants.get(name);
        return check ? `R.checkInvariants(${built}, ${check}, ${this.where(e)})` : built;
      }
      case 'ArrayLit': return `[${e.elems.map((x) => this.expr(x)).join(', ')}]`;
      case 'Await': return `(await (async()=>{try{return await awaitInt64(${this.expr(e.operand)});}catch(error){if(error instanceof R.RuuTrap)throw error;R.trap('concurrency',error.message,${this.where(e)});}})())`;
      case 'TupleLit': return `R.tuple([${e.elems.map((x) => this.expr(x)).join(', ')}])`;
      case 'If': return `(() => { ${this.inIife(() => this.ifExpr(e))} })()`;
      case 'Match': return `(() => { ${this.inIife(() => this.matchExpr(e))} })()`;
      case 'Block': return `(() => { ${this.inIife(() => this.bodyLines(e).join(' '))} })()`;
      case 'Borrow': return this.borrow(e);
      case 'Try': return e.trap ? `R.unwrapOpt(${this.expr(e.operand)}, ${this.where(e)})` : `R.propagate(${this.expr(e.operand)})`;
      case 'Closure': return this.closure(e);
      case 'Raw': return e.code;
      case 'OptionalField': {
        const tmp = this.tmp('opt');
        const objectTy = e.object.ty?.k === 'opt' ? e.object.ty.inner : e.object.ty;
        const field = objectTy?.k === 'tuple' ? `${tmp}.$t[${e.name}]` : `R.readField(${tmp}, ${JSON.stringify(e.name)}, ${this.where(e)})`;
        return `(() => { const ${tmp} = R.deref(${this.expr(e.object)}); return ${tmp} === null ? null : ${field}; })()`;
      }
      case 'Range': throw new UnsupportedByBackend('js', e, 'a range is only supported directly in a for loop');
      case 'UnsafeBlock': return `(() => { ${this.inIife(() => this.bodyLines(e.body).join(' '))} })()`;
      // As a value the block is wrapped in a function so its tail can return the value;
      // as a statement it is emitted inline, so a `return` inside it leaves the function.
      case 'AtomicBlock': return `(() => { ${this.inIife(() => this.atomicLines(e).join(' '))} })()`;
      default: throw new UnsupportedByBackend('js', e, 'expression not handled by this backend');
    }
  }

  // Runs fn with the IIFE depth one deeper, so a `return` emitted inside becomes a thrown
  // RuuReturn (see the constructor note) instead of a return from the wrapper function.
  inIife(fn) {
    this.iife++;
    try { return fn(); } finally { this.iife--; }
  }

  ifExpr(e) {
    const lines = this.ifLines(e, true);
    // ifLines emits `return x;` inside each branch, which is what an IIFE wants.
    return lines.join('\n');
  }

  matchExpr(m) {
    return this.matchLines(m, true).join('\n');
  }

  path(e) {
    const segs = e.resolvedSegs ?? e.segments;
    if (e.kind === 'variant' && segs.length === 2) return `R.variant(${JSON.stringify(segs[0])}, ${JSON.stringify(segs[1])}, [])`;
    if (e.segments.length === 1) {
      const name = e.segments[0];
      const local = this.scope.get(name);
      if (local) return local.num ? `BigInt(${local.id})` : local.id;
      if(this.names.globals?.has(name)){
        // THE NEAR-GUARD: `globals.has(name)` is not `globalReady.has(name)`. The two names are set
        // together, so a miss in one is a miss in the other - but that is a fact about the header
        // loop, not about this line, and the second lookup reached the artifact unguarded.
        const gid=this.names.globals.get(name),grid=this.names.globalReady.get(name);
        if(!grid)throw new UnsupportedByBackend('js',e,`global '${name}' has a value name but no ready flag`);
        return `R.globalRead(${gid},${JSON.stringify(name)},${this.where(e)},${grid})`;
      }
      if (this.consts.has(name)) return this.consts.get(name);
      // A named function used as a value: `apply(double, 21)`.
      const fn = this.fnNames.get(e.instance ?? name);
      if (fn) return fn;
      throw new UnsupportedByBackend('js', e, `'${name}' is not a local, a const or a function here`);
    }
    throw new UnsupportedByBackend('js', e, 'path expressions with more than one segment are not in this backend yet');
  }

  // A fresh JavaScript name for a Ruu binding, remembered for the rest of the function.
  // Shadowing a name gets its own variable, which is what the source means.
  local(name, type = null, num = false) {
    this.names.locals = (this.names.locals ?? 0) + 1;
    const n = this.names.get('v_', `${this.indent}_${name}_${this.names.locals}`);
    this.scope.set(name, { id: n, ref: false, type, num });
    return n;
  }

  // The name of the type a parameter holds, looking through a reference. The IR keeps a
  // parameter's type either resolved ({k: 'named'}) or in syntax form ({type: 'RefType'}).
  typeOfParam(p) {
    const t = p.ty;
    if (!t) return null;
    if (t.k) return typeName(t);
    if (t.type === 'RefType') return this.typeOfParam({ ty: t.inner });
    if (t.type === 'NamedType') return t.name;
    return null;
  }

  // The struct type behind an expression, for the invariant check after a field write.
  structOf(e) {
    if (!e) return null;
    if (e.type === 'Path' && e.segments.length === 1) {
      if (e.segments[0] === 'self' && this.owner) return this.owner;
      const hit = this.scope.get(e.segments[0]);
      if (hit?.type) return structName(hit.type);
    }
    return structName(e.ty);
  }

  // ---- Number arithmetic for small-integer locals ----

  hasNum(e) {
    if (!e) return false;
    if (e.type === 'Path') return e.segments.length === 1 && !!this.scope.get(e.segments[0])?.num;
    if (e.type === 'Binary' && this.numOk(e)) return this.hasNum(e.left) || this.hasNum(e.right);
    if (e.type === 'Unary' && e.op === '-' && smallInt(e.ty)) return this.hasNum(e.operand);
    return false;
  }

  // An arithmetic Binary whose operands and result are all the same small integer type.
  numOk(e) {
    if (e.type !== 'Binary' || !NUM_ARITH.has(e.op)) return false;
    const st = smallInt(e.ty);
    if (!st || !smallInt(e.left.ty) || !smallInt(e.right.ty)) return false;
    if (typeName(e.left.ty) !== st.name || typeName(e.right.ty) !== st.name) return false;
    return (e.op !== '<<' && e.op !== '>>') || st.bits === 32;
  }

  // The value of a small-integer expression as a JavaScript Number.
  numExpr(e) {
    if (e.type === 'IntLit') { const v = Number(BigInt(e.value)); return v < 0 ? `(${v})` : String(v); }
    if (e.type === 'Path' && e.segments.length === 1) {
      const l = this.scope.get(e.segments[0]);
      if (l?.num) return l.id;
    }
    if (e.type === 'Binary' && this.numOk(e)) return this.numBinary(e);
    if (e.type === 'Unary' && e.op === '-' && smallInt(e.ty) && this.hasNum(e.operand)) {
      const st = smallInt(e.ty);
      return `R.negN(${this.numExpr(e.operand)}, ${st.lo}, ${st.hi}, ${JSON.stringify(st.name)}, ${this.where(e)})`;
    }
    return `Number(${this.expr(e)})`;
  }

  numBinary(e) {
    const st = smallInt(e.ty);
    const a = this.numExpr(e.left), b = this.numExpr(e.right);
    const ty = JSON.stringify(st.name), w = this.where(e);
    const u32 = st.bits === 32 && !st.signed;
    switch (e.op) {
      case '+': return `R.ckN(${a} + ${b}, ${st.lo}, ${st.hi}, ${ty}, ${w})`;
      case '-': return `R.ckN(${a} - ${b}, ${st.lo}, ${st.hi}, ${ty}, ${w})`;
      case '*': return `R.mulN(${a}, ${b}, ${st.lo}, ${st.hi}, ${ty}, ${w})`;
      case '/': return `R.divN(${a}, ${b}, ${st.lo}, ${st.hi}, ${ty}, ${w})`;
      case '%': return `R.remN(${a}, ${b}, ${w})`;
      case '&': return u32 ? `((${a} & ${b}) >>> 0)` : `(${a} & ${b})`;
      case '|': return u32 ? `((${a} | ${b}) >>> 0)` : `(${a} | ${b})`;
      case '^': return u32 ? `((${a} ^ ${b}) >>> 0)` : `(${a} ^ ${b})`;
      case '<<': return st.signed ? `(${a} << R.shiftCheckN(${b}, 32, ${ty}, ${w}))` : `((${a} << R.shiftCheckN(${b}, 32, ${ty}, ${w})) >>> 0)`;
      case '>>': return st.signed ? `(${a} >> R.shiftCheckN(${b}, 32, ${ty}, ${w}))` : `(${a} >>> R.shiftCheckN(${b}, 32, ${ty}, ${w}))`;
    }
    throw new UnsupportedByBackend('js', e, `operator ${e.op} is not in the Number path`);
  }

  binary(e) {
    const op = e.op;
    const lt = e.left.ty;
    if (this.numOk(e) && this.hasNum(e)) return `BigInt(${this.numBinary(e)})`;
    if (NUM_COMPARE.has(op) && smallInt(lt) && smallInt(e.right.ty) && typeName(lt) === typeName(e.right.ty) && (this.hasNum(e.left) || this.hasNum(e.right))) {
      return `(${this.numExpr(e.left)} ${op === '==' ? '===' : op === '!=' ? '!==' : op} ${this.numExpr(e.right)})`;
    }
    if (op === '==') return `R.deepEq(${this.expr(e.left)}, ${this.expr(e.right)})`;
    if (op === '!=') return `!R.deepEq(${this.expr(e.left)}, ${this.expr(e.right)})`;
    if (op === '&&') return `(${this.expr(e.left)} && ${this.expr(e.right)})`;
    if (op === '||') return `(${this.expr(e.left)} || ${this.expr(e.right)})`;
    if (op === '??') {
      const tmp = this.tmp('coal');
      return `(() => { const ${tmp} = ${this.expr(e.left)}; return ${tmp} !== null ? ${tmp} : ${this.expr(e.right)}; })()`;
    }
    if (['<', '>', '<=', '>='].includes(op)) {
      if (isDec(lt)) {
        const [a, b] = [`$d${this.indent}a`, `$d${this.indent}b`];
        return `(() => { const ${a} = ${this.expr(e.left)}; const ${b} = ${this.expr(e.right)}; const [$x, $y] = R.alignDec(${a}, ${b}); return $x ${op} $y; })()`;
      }
      return `(${this.expr(e.left)} ${op} ${this.expr(e.right)})`;
    }
    if (isInt(lt) && ['+', '-', '*', '/', '%'].includes(op) && /^u?int\d+$/.test(typeName(lt))) {
      const tn = typeName(lt), bits = BigInt(tn.replace(/\D/g, '')), uns = tn.startsWith('u');
      const lo = uns ? 0n : -(1n << (bits - 1n)), hi = uns ? (1n << bits) - 1n : (1n << (bits - 1n)) - 1n;
      const l = this.expr(e.left), r = this.expr(e.right);
      if (op === '%') return `R.remB(${l}, ${r}, ${this.where(e)})`;
      const fn = { '+': 'addB', '-': 'subB', '*': 'mulB', '/': 'divB' }[op];
      return `R.${fn}(${l}, ${r}, ${lo}n, ${hi}n, ${JSON.stringify(tn)}, ${this.where(e)})`;
    }
    if (isInt(lt)) return `R.intOp(${JSON.stringify(op)}, ${this.expr(e.left)}, ${this.expr(e.right)}, ${JSON.stringify(typeName(lt))}, ${this.where(e)})`;
    if (isDec(lt)) return `R.decOp(${JSON.stringify(op)}, ${this.expr(e.left)}, ${this.expr(e.right)}, ${this.where(e)})`;
    if (isFloat(lt)) {
      const jsop = op;
      const f = typeName(lt) === 'float32' ? 'Math.fround' : null;
      const raw = `(${this.expr(e.left)} ${jsop} ${this.expr(e.right)})`;
      return f ? `${f}${raw}` : raw;
    }
    if (isString(lt)) return `(${this.expr(e.left)} + ${this.expr(e.right)})`;
    throw new UnsupportedByBackend('js', e, `operator ${op} on this type is not in the backend yet`);
  }

  unary(e) {
    if (e.op === '*') return `R.deref(${this.expr(e.operand)})`;
    if (e.op === '!') return `!(${this.expr(e.operand)})`;
    if (e.op === '-') {
      if (isInt(e.ty)) return `R.fit(-(${this.expr(e.operand)}), ${JSON.stringify(typeName(e.ty))}, ${this.where(e)})`;
      if (isDec(e.ty)) {
        const tmp = this.tmp('neg');
        return `(() => { const ${tmp} = ${this.expr(e.operand)}; return R.mkDec(-${tmp}.u, ${tmp}.s, ${tmp}.m); })()`;
      }
      return `(-(${this.expr(e.operand)}))`;
    }
    throw new UnsupportedByBackend('js', e, `unary ${e.op} is not in this backend yet`);
  }

  cast(e) {
    const from = e.expr.ty;
    const to = e.ty;
    const v = this.expr(e.expr);
    const isTs = (t) => !!t && t.k === 'prim' && t.name === 'timestamp'; // UTC milliseconds, held as the same BigInt
    if (isTs(to) && isInt(from)) return v;
    if (isInt(to)) {
      if (isInt(from) || isTs(from)) return `R.fit(${v}, ${JSON.stringify(typeName(to))}, ${this.where(e)})`;
      if (isFloat(from)) return `R.castFloatToInt(${v}, ${JSON.stringify(typeName(to))}, ${this.where(e)})`;
      if (isDec(from)) return `R.castDecToInt(${v}, ${JSON.stringify(typeName(to))}, ${this.where(e)})`;
    }
    if (isFloat(to)) return `R.castToFloat(${v}, ${JSON.stringify(typeName(to))})`;
    if (isDec(to)) return `R.castToDec(${v}, ${typeName(to) === 'money'})`;
    if (isString(to)) return `R.to_string(${v})`;
    throw new UnsupportedByBackend('js', e, 'this cast is not in the backend yet');
  }

  // A read that the IR marked `$owned` is the last use of its local, so the consumer may
  // take the value instead of copying it (compiler/ir/takes.js). Everything else keeps the
  // copy the language promises: an aggregate copy type is copied where the interpreter
  // copies it, including a by-value argument. A move type is copied there too when the read is
  // out of a place that stays alive - `let w = v[0]`, `let w = v.get(0) ?? d`, `let w = s.field`
  // - because the place keeps the value: without the copy the binding and the container name one
  // object, and a write through the binding reached the container (js printed 99 where the
  // interpreter and llvm printed 1). The clone belongs here and not at the index emission, where
  // `&v[0]` reads through the same expression and a copy would swallow every write through the
  // reference.
  take(node, text) {
    if (!node || !node.ty) return text;
    const copy = takesValue(node.ty, this.env) || (movesValue(node.ty, this.env) && aliasesLivePlace(node));
    if (!copy) return text;
    return node.$owned ? text : `R.clone(${text})`;
  }

  call(e) {
    if(e.callee?.type==='Path'&&e.callee.segments[0]==='concurrent'){
      if(this.names.html)throw new UnsupportedByBackend('js',e,'concurrent workers require Node worker_threads; browser workers are not implemented');
      this.names.hasConcurrency=true;
      if(e.callee.segments[1].startsWith('spawn_')){
        const worker=e.concurrentWorker??e.args[0]?.segments?.[0];
        const workerName=workerFnName(this.fnNames,e,worker);
        (this.names.workerEntries??=new Set()).add(worker);
        return `spawnInt64(import.meta.url,${JSON.stringify(workerName)},${this.expr(e.args[1])},null,${JSON.stringify(({spawn_sender_int64:'sender',spawn_receiver_int64:'receiver',spawn_atomic_int64:'atomic',spawn_mutex_int64:'mutex',spawn_atomic_bool:'atomicbool',spawn_string:'string',spawn_bytes:'bytes',spawn_vec_int64:'vec_int64',spawn_sender_string:'sender',spawn_receiver_string:'receiver',spawn_sender_bytes:'sender',spawn_receiver_bytes:'receiver'})[e.callee.segments[1]]??'int64')})`;
      }
      const op={atomic_bool:'atomicBool',clone_atomic_bool:'cloneAtomicBool',atomic_load_bool:'atomicLoadBool',atomic_store_bool:'atomicStoreBool',atomic_swap_bool:'atomicSwapBool',atomic_compare_swap_bool:'atomicCompareSwapBool',mutex_try_update:'mutexTryUpdate',channel_string:'channelString',send_string:'sendString',recv_string:'recvString',try_send_string:'trySendString',try_recv_string:'tryRecvString',clone_sender_string:'cloneSenderString',close_sender_string:'closeSenderString',close_receiver_string:'closeReceiverString',channel_bytes:'channelBytes',send_bytes:'sendBytes',recv_bytes:'recvBytes',try_send_bytes:'trySendBytes',try_recv_bytes:'tryRecvBytes',clone_sender_bytes:'cloneSenderBytes',close_sender_bytes:'closeSenderBytes',close_receiver_bytes:'closeReceiverBytes',clone_sender:'cloneSender',try_send_int64:'trySendInt64',try_recv_int64:'tryRecvInt64',start_int64:'startInt64',task_result:'taskResult',cancel_task:'cancelTask',sleep_int64:'sleepInt64',atomic_int64:'atomicInt64',clone_atomic:'cloneAtomic',atomic_load:'atomicLoad',atomic_store:'atomicStore',atomic_add:'atomicAdd',mutex_int64:'mutexInt64',clone_mutex:'cloneMutex',mutex_update:'mutexUpdate',join_int64:'joinInt64',channel_int64:'channelInt64',send_int64:'sendInt64',recv_int64:'recvInt64',close_sender:'closeSender',close_receiver:'closeReceiver'}[e.callee.segments[1]];
      const args=(e.callee.segments[1]==='mutex_update'||e.callee.segments[1]==='mutex_try_update')?`R.deref(${this.expr(e.args[0])}),${workerFnName(this.fnNames,e,e.concurrentWorker)}`:e.args.map(a=>`R.deref(${this.expr(a)})`).join(',');
      return `(() => {try{return ${op}(${args});}catch(error){R.trap('concurrency',error.message,${this.where(e)});}})()`;
    }
    if (e.optional) {
      // `o?.m(args)`: the receiver is evaluated once; none skips the call and its arguments.
      const tmp = this.tmp('oc');
      const recv = e.callee.object;
      const inner = { ...e, optional: false, callee: { ...e.callee, object: { type: 'Raw', code: tmp, ty: recv.ty ?? recv.inner } } };
      return `(() => { const ${tmp} = ${this.expr(recv.origin)}; return R.deref(${tmp}) === null ? null : ${this.call(inner)}; })()`;
    }
    const t = e.target;
    // An argument bound to a `&dyn` parameter goes through the same refusal as a `let`, at the
    // argument's own position, which is the position llvm and wasm report for the same program.
    const callee = t && typeof t.fn === 'string' ? this.env?.fns?.get(t.fn)?.node : null;
    if (callee && Array.isArray(callee.params) && callee.params.length === e.args.length) {
      e.args.forEach((a, i) => this.refuseDynFromValue(a, callee.params[i] && callee.params[i].ty));
    }
    // A call through a value: a parameter, a field, an index, a closure.
    if (!t) {
      if (e.callKind === 'value' || !e.callKind) {
        return `(${this.expr(e.callee)})(${e.args.map((a) => this.take(a, this.expr(a))).join(', ')})`;
      }
      throw new UnsupportedByBackend('js', e, 'a call with no resolved target');
    }
    if (t.builtin) {
      const name = BUILTIN_NAMES[t.builtin];
      if (!name) throw new UnsupportedByBackend('js', e, `builtin ${t.builtin} is not in this backend yet`);
      const args = e.args.map((a) => this.expr(a));
      if (t.builtin === 'div_round') args.push(this.where(e));
      return `R.${name}(${args.join(', ')})`;
    }
    if (t.native) {
      if (VEC_METHODS.has(t.native)) return `R.${t.native}(${e.args.map((a) => this.expr(a)).join(', ')})`;
      if (t.native.startsWith('string::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.strCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('collections::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.collCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('math::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.mathCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('float::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.floatCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('path::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.pathCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('rand::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.randCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('binary::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.binCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('json::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.jsonCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('io::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.ioCall(${JSON.stringify(t.native)}, ${args})`;
      }
      if (t.native.startsWith('os::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.osCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('fs::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.fsCall(${JSON.stringify(t.native)}, ${args})`;
      }
      if (t.native.startsWith('process::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.processCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('net::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.netCall(${JSON.stringify(t.native)}, ${args})`;
      }
      if (t.native.startsWith('time::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.timeCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('mz::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.zipCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (t.native.startsWith('testing::')) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.testingCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      if (CORE.has(t.native)) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.coreCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e)})`;
      }
      if (CRYPTO.has(t.native)) {
        const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
        return `R.cryptoCall(${JSON.stringify(t.native)}, ${args}, ${this.where(e.callee)})`;
      }
      throw new UnsupportedByBackend('js', e, `native '${t.native}' is not in this backend yet`);
    }
    if (t.owner) {
      if (t.dyn) {
        // The static type is the trait, so this is the one place that pays for a vtable
        // lookup: the receiver's own type picks the row, and the row names the same
        // monomorphised function a static call would have named.
        const m = e.method ?? {};
        const recv = m.objIsRef ? this.expr(e.callee.object) : this.lend(e.callee.object);
        const args = [recv, ...e.args.map((a) => this.take(a, this.expr(a)))];
        return `R.dynCall($vt, ${JSON.stringify(t.owner)}, ${JSON.stringify(t.name)}, [${args.join(', ')}], ${this.where(e)})`;
      }
      if (String(t.owner).startsWith('Vec<')) {
        // A program may compile its own method on the built-in `Vec<T>` (GRAMMAR.md allows `impl`
        // on user structs, enums and `Vec<T>`), and the checker rejects a user method that reuses a
        // native name, so a compiled method of that owner is never one of the natives below.
        const own = this.fnNames.get(`${t.owner}::${t.name}`);
        if (own) {
          const m = e.method ?? {};
          let recv;
          if (m.mode === 'value') recv = this.take(e.callee.object, this.expr(e.callee.object));
          else if (m.objIsRef) recv = this.expr(e.callee.object);
          else recv = this.lend(e.callee.object);
          const ownArgs = [recv, ...e.args.map((a) => this.take(a, this.expr(a)))];
          return `${own}(${ownArgs.join(', ')})`;
        }
        const native = `vec_${t.name}`;
        if (!VEC_METHODS.has(native)) throw new UnsupportedByBackend('js', e, `Vec method '${t.name}' is not in this backend yet`);
        const recv = this.lend(e.callee.object);
        const args = [recv, ...e.args.map((a) => this.expr(a))];
        if (native === 'vec_set' || native === 'vec_insert' || native === 'vec_remove') args.push(this.where(e));
        return `R.${native}(${args.join(', ')})`;
      }
      const callee = this.fnNames.get(`${t.owner}::${t.name}`);
      if (!callee) throw new UnsupportedByBackend('js', e, `no method is compiled for '${t.owner}::${t.name}'`);
      const m = e.method ?? {};
      let recv;
      if (m.mode === 'value') recv = this.take(e.callee.object, this.expr(e.callee.object));
      else if (m.objIsRef) recv = this.expr(e.callee.object);
      else recv = this.lend(e.callee.object);
      const args = [recv, ...e.args.map((a) => this.take(a, this.expr(a)))];
      return `${callee}(${args.join(', ')})`;
    }
    if (t.fn) {
      const calleeParams = this.env?.fns?.get(t.fn)?.params;
      const args = e.args.map((a, i) => {
        const pt = calleeParams?.[i]?.ty;
        // A `[uint8]` window takes a string's BYTES, converted once here.
        if (pt && pt.k === 'array' && pt.len === null && pt.elem && pt.elem.k === 'prim' && pt.elem.name === 'uint8'
          && a.ty && a.ty.k === 'prim' && a.ty.name === 'string') return `R.toBytes(${this.expr(a)})`;
        return this.take(a, this.expr(a));
      }).join(', ');
      // Split at the last '::' outside any <...>, so 'Result<lib::Db>::Ok' is ('Result<lib::Db>', 'Ok') and 'mod::Shape::Circle' is ('mod::Shape', 'Circle').
      const fnText = String(t.fn);
      let depth = 0, cut = -1;
      for (let i = 0; i < fnText.length; i++) { const ch = fnText[i]; if (ch === '<') depth++; else if (ch === '>') depth--; else if (depth === 0 && ch === ':' && fnText[i + 1] === ':') { cut = i; i++; } }
      const [head, tail] = cut < 0 ? [fnText, undefined] : [fnText.slice(0, cut), fnText.slice(cut + 2)];
      // `Shape::Circle(2.0)` builds a variant; the checker gives it a function target too.
      // An associated function on an enum is a call whose head is the enum name too, so the test has
      // to be the variant list, not the enum: `Color::of(2)` is a call, `Color::R` a construction.
      const enumInfo = tail ? this.env?.enums?.get(head) : null;
      if (enumInfo && enumInfo.variants && enumInfo.variants.has(tail)) return `R.variant(${JSON.stringify(head)}, ${JSON.stringify(tail)}, [${args}], ${this.where(e.callee)})`;
      // `Vec<T>::new()` and `Vec<T>::from(a)` are natives, not IR functions.
      if (String(t.fn).startsWith('Vec<')) {
        const native = `vec_${String(t.fn).split('::').pop()}`;
        if (!VEC_METHODS.has(native)) throw new UnsupportedByBackend('js', e, `Vec constructor '${t.fn}' is not in this backend yet`);
        return `R.${native}(${args})`;
      }
      // `core::ok`, `core::err` and friends are std natives the checker resolves as plain
      // function targets, so they are routed here rather than through the native path.
      // Linked user functions win over namespace-prefix native routing.
      const name = this.fnNames.get(t.fn);
      if (name) {
        const ext=this.env?.fns?.get(t.fn)?.node?.extern;
        return `${name}(${args}${ext ? (args ? ', ' : '') + this.where(e.callee) : ''})`;
      }
      if (CORE.has(t.fn)) return `R.coreCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e)})`;
      if (CRYPTO.has(t.fn)) return `R.cryptoCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('math::')) return `R.mathCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('binary::')) return `R.binCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('json::')) return `R.jsonCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('io::')) return `R.ioCall(${JSON.stringify(t.fn)}, [${args}])`;
      if (String(t.fn).startsWith('os::')) return `R.osCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('fs::')) return `R.fsCall(${JSON.stringify(t.fn)}, [${args}])`;
      if (String(t.fn).startsWith('process::')) return `R.processCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('net::')) return `R.netCall(${JSON.stringify(t.fn)}, [${args}])`;
      if (String(t.fn).startsWith('time::')) return `R.timeCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      // zip:: has a real implementation here (node's zlib for the streams, a stable Err for the
      // archive calls), so it routes to zipCall and not to the native-only list.
      if (String(t.fn).startsWith('mz::')) return `R.zipCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      // sdl3:: is the vendored SDL3 engine: host-only, so the js backend has no implementation of it
      // and the registry native behind it (std/sdl.js) answers Err(sdl::unsupported_backend) on both
      // this backend and the interpreter. Routing it here instead of letting it fall through to the
      // refusal below is what makes the two sides answer the same thing at the same place; the
      // differential in tests/std_differential.test.js compares them character for character.
      if (String(t.fn).startsWith('img::') || String(t.fn).startsWith('text::') || String(t.fn).startsWith('sql::') || String(t.fn).startsWith('ffi::') || String(t.fn).startsWith('rx::') || String(t.fn).startsWith('sdl3::')) return `R.nativeCall(${JSON.stringify(t.fn)}, ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('testing::')) return `R.testingCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('string::')) return `R.strCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('float::')) return `R.floatCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('path::')) return `R.pathCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('rand::')) return `R.randCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      if (String(t.fn).startsWith('collections::')) return `R.collCall(${JSON.stringify(t.fn)}, [${args}], ${this.where(e.callee)})`;
      // Not a compiled function, so the callee is a value: a parameter, a local, a field.
      const c = e.callee;
      const isValue = (c.type === 'Path' && (this.scope.has(c.segments[0]) || this.consts.has(c.segments[0]))) ||
        c.type === 'Field' || c.type === 'Index' || c.type === 'Closure';
      if (isValue) return `(${this.expr(c)})(${args})`;
      throw new UnsupportedByBackend('js', e, `no function is compiled for '${t.fn}'`);
    }
    // An enum variant used as a value: `Shape::Dot`.
    if (e.callee && e.callee.type === 'Path' && e.callee.kind === 'variant') {
      const segs = e.callee.resolvedSegs ?? e.callee.segments;
      return `R.variant(${JSON.stringify(segs[0])}, ${JSON.stringify(segs[1])}, [])`;
    }
    throw new UnsupportedByBackend('js', e, 'this call target is not in the backend yet');
  }

  // The value behind an expression that may be a reference: a `&self` parameter or a
  // `&T`-typed local is dereferenced before its fields or elements are touched.
  base(e) {
    if (e.type === 'Path') {
      const hit = this.scope.get(e.segments[0]);
      if (hit && hit.ref) return `R.deref(${hit.id})`;
    }
    if (e.ty && e.ty.k === 'ref') return `R.deref(${this.expr(e)})`;
    return this.expr(e);
  }

  // A reference to a place, as the runtime models it.
  lend(n) {
    // A reference to a PRIMITIVE carries its own type name as the tag, for the same reason borrow()
    // does: tagOf can read a struct's name off the value but a primitive is a bare number, so `&n`
    // handed on as a trait object dispatched with a null tag and trapped. R.ref already takes the tag
    // as its third argument.
    const ptag = n.ty && n.ty.k === 'prim' ? String(typeName(n.ty) ?? '') : '';
    const ptagArg = ptag ? `, ${JSON.stringify(ptag)}` : '';
    if (n.type === 'Path') {
      const hit = this.scope.get(n.segments[0]);
      if (hit && hit.ref) return hit.id;
      const v = this.place(n);
      return `R.ref(() => ${v}, ($x) => { ${v} = $x; }${ptagArg})`;
    }
    if (n.type === 'Field') {
      const obj = n.object.ty && n.object.ty.k === 'ref' ? `R.deref(${this.expr(n.object)})` : this.expr(n.object);
      const get = `${obj}${this.fieldKey(n)}`;
      return `R.ref(() => ${get}, ($x) => { ${get} = $x; })`;
    }
    if (n.type === 'Index') {
      const get = this.expr(n);
      return `R.ref(() => ${get}, ($x) => { ${this.write(n, '$x')}; })`;
    }
    if (n.type === 'Unary' && n.op === '*') return this.expr(n.operand);
    // `&5` or `&make()`: a reference to a temporary, which lives as long as the reference.
    const tmp = this.tmp('tmp');
    return `(() => { let ${tmp} = ${this.expr(n)}; return R.ref(() => ${tmp}, ($x) => { ${tmp} = $x; }${ptagArg}); })()`;
  }

  // A `&dyn Trait` built from a value that carries no run-time type tag cannot be dispatched here:
  // this backend finds the vtable row by the receiver's own type, and a primitive or a string has
  // none, so the program built and then died at the call with a runtime [internal] error. llvm and
  // wasm refuse the same shape at build with E-BACKEND, and the checker's E0602 for the by-value
  // form tells the user to take a reference instead - so the reference form is legal Ruu and this
  // backend is the one that is not there yet. Refuse at build, at the borrow, with its position.
  refuseDynFromValue(node, declared) {
    if (!node || !declared) return;
    const target = declared.type === 'RefType' ? declared.inner : declared;
    if (!target || target.type !== 'DynType') return;
    const src = node.ty;
    const base = src && src.k === 'ref' ? src.inner : src;
    if (!base) return;
    // A named struct or enum carries its tag; a fat value is already a trait object.
    if (base.k === 'named' || base.k === 'dyn') return;
    throw new UnsupportedByBackend('js', node, 'a trait object from this value is not in the js backend yet');
  }

  borrow(e) {
    // A reference to a PRIMITIVE carries its own type name as the tag. tagOf reads a struct's or an
    // enum's name off the value itself, so a struct reference needs none; a primitive is a bare number
    // and carries nothing, which is why `&n as &Show` dispatched with a null tag and trapped with
    // "no implementation of 'show' for 'this value'" - the one form the checker's E0602 recommends.
    // R.ref already takes the tag as its third argument; this is passing what was always available.
    const otag = e.operand.ty && e.operand.ty.k === 'prim' ? String(typeName(e.operand.ty) ?? '') : '';
    const tagArg = otag ? `, ${JSON.stringify(otag)}` : '';
    if (e.operand.type === 'Path') {
      const v = this.place(e.operand);
      return `R.ref(() => ${v}, ($x) => { ${v} = $x; }${tagArg})`;
    }
    return this.lend(e.operand);
  }

  where(n) {
    const file = n && n.file ? JSON.stringify(relative(this.names.sourceRoot ?? process.cwd(), resolve(n.file)).replace(/\\/g, '/')) : 'null';
    const text = `{ line: ${(n && n.line) ?? 0}, col: ${(n && n.col) ?? 0}, file: ${file} }`;
    // One object per distinct position, made once at module load, so an operation does not
    // allocate a location on every execution.
    const table = (this.names.wheres ??= new Map());
    let id = table.get(text);
    if (!id) { id = `$w${table.size + 1}`; table.set(text, id); }
    return id;
  }

  tmp(prefix) {
    return `$${prefix}${++this.tmpCount}`;
  }

  pad() {
    return '  '.repeat(this.indent);
  }
}
