// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Ahead-of-time native backend through LLVM.
//
// It turns an optimized IR unit into LLVM IR text (program.ll), then assembles and links
// it with the clang inside the zig distribution (`zig cc`) into a native executable for
// this machine. The checked-arithmetic, aggregate and decimal semantics live in a C
// runtime (RUU_RT_C below) that mirrors compiler/backend/runtime.js operator for
// operator: a result that does not fit its type is a trap, never a wrap, and every trap
// carries the source file and the position of the failing statement, exactly as the
// interpreter reports it.
//
// What it accepts is the subset listed in `coverage` below. Anything outside it raises
// UnsupportedByBackend with the node and the reason; nothing is approximated.
//
// Value representation: integers, bools and strings are single words (i64, i1, ptr to
// immutable NUL-terminated UTF-8). Aggregates (structs, enums, tuples, arrays) and
// decimals are pointers to heap blocks of 8-byte slots; a decimal block is { i128
// unscaled, i64 scale, i64 money }. Functions take and return aggregates as pointers,
// cloning at by-value call boundaries because the interpreter copies by-value arguments.
//
// Shapes outside the subset (a Vec or array of int128, trait objects by value, Result of
// a user enum and the rest of the list in docs/BACKENDS.md) are refused with a located error.

import { profile, ModeError } from './modes.js';
import { writeFileSync, readFileSync, mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, renameSync, unlinkSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir, homedir } from 'node:os';
import { join, resolve as resolvePath, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UnsupportedByBackend } from './errors.js';
import { UNICODE_CASE_C } from './unicode_case.js';
import { sourceDir as sourceDirOf } from './js.js';
import { show as showType } from '../types/types.js';

// The direct JNI bridge (compiler/backend/android_bridge.c), compiled into every Android program
// .so right after the runtime. It stays a C file instead of a template string because a table of
// JNI function pointers is exactly the kind of thing that has to be generated from a real jni.h
// and run against a real JVM (tests/bridge_host.test.js) rather than retyped by hand.
const ANDROID_BRIDGE_C = readFileSync(new URL('./android_bridge.c', import.meta.url), 'utf8');

// Integers the backend represents in one 64-bit word. Wider types need a multi-word
// representation this version does not have, so they are refused instead of truncated.
const INT_TYPES = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64']);
const WIDE_INTS = new Set(['int128', 'uint128']);
const BUILTINS = new Set(['print', 'to_string', 'len', 'div_round']);
const DEC_TYPES = new Set(['decimal', 'money']);
const FLOAT_TYPES = new Set(['float32', 'float64']);

// Where `zig cc` can come from, in order: an explicit override, the PATH, then the
// location docs/BACKENDS.md tells the reader to unpack it.
// The version string of a zig binary, or null when it does not run.
function zigVersionOf(path) {
  try {
    return String(execFileSync(path, ['version'], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })).trim().split('\n')[0].trim();
  } catch { return null; }
}
// The "major.minor" of a zig version, which is the part the C flags and the wasm/llvm targets follow.
function zigMajorMinor(v) {
  const m = /^(\d+)\.(\d+)/.exec(v ?? '');
  return m ? `${m[1]}.${m[2]}` : null;
}
const ZIG_REQUIRED = '0.17';

function findZig() {
  const candidates = [];
  if (process.env.RUU_ZIG) candidates.push(process.env.RUU_ZIG);
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir) candidates.push(join(dir, 'zig'));
  }
  // A standalone install (docs/DISTRIBUTION.md) finds a zig distribution unpacked next to
  // the package's lib/ directory without any environment setup.
  try {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    // In a checkout that is <repo>/zig/; in a standalone install lib/ sits next to the
    // install root, so that is <install>/zig/.
    candidates.push(join(root, 'zig', 'zig'), join(root, 'zig', 'zig.exe'), join(root, '..', 'zig', 'zig'), join(root, '..', 'zig', 'zig.exe'));
  } catch { /* import.meta.url is not a file URL here */ }
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: ['ignore', 'pipe', 'ignore'] });
      return c;
    } catch { /* not this one */ }
  }
  return null;
}

function typeName(t) {
  if (!t) return null;
  if (t.k === 'prim') return t.name;
  return null;
}

// A parameter or annotation can still carry a type in syntax form.
function syntaxTypeName(t) {
  if (!t) return null;
  if (t.k) return typeName(t) ?? (t.k === 'named' ? t.name : null);
  if (t.type === 'NamedType') return t.name;
  return null;
}

function describeType(t) {
  const n = syntaxTypeName(t);
  if (n) return n;
  if (t && (t.k === 'dyn' || t.type === 'DynType')) return `dyn ${t.name}`;
  if (t && t.k) return t.k;
  if (t && t.type === 'RefType') return 'a reference';
  if (t && t.type === 'OptionalType') return 'an optional';
  if (t && t.type === 'FnType') return `fn(${t.params.map(describeType).join(', ')}) -> ${t.ret ? describeType(t.ret) : '()'}`;
  return 'unknown';
}

const isDecType = (t) => DEC_TYPES.has(typeName(t) ?? (t && t.type === 'NamedType' ? t.name : null));
// The std Map and StrSet are checker structs but immutable blocks here, handled like a string:
// no field layout, and a clone is the same pointer.
const isStdBlockTy = (t) => !!t && t.k === 'named' && (t.name === 'Map' || t.name === 'StrSet' || t.name === 'StrMap');
// A 128-bit integer does not fit an 8-byte aggregate slot. Its slot holds a pointer to a
// 16-byte cell the aggregate owns; slotAddr returns the cell's address, so every load and
// store of the value works as it does for a 64-bit slot. A clone allocates a fresh cell.
const isWideTy = (t) => !!t && t.k === 'prim' && WIDE_INTS.has(t.name);
function slotAddr(f, base, idx, ty) {
  const a = f.reg();
  f.ins(`  ${a} = getelementptr i8, ptr ${base}, i64 ${idx * 8}`);
  if (!isWideTy(ty)) return a;
  const c = f.reg();
  f.ins(`  ${c} = load ptr, ptr ${a}`);
  return c;
}
const blkKind = (t) => (t.name === 'Map' ? 0 : t.name === 'StrSet' ? 1 : 2);
// JoinInt64, SenderInt64, ReceiverInt64, AtomicInt64 and MutexInt64 (concurrency handles) are opaque runtime pointer: copying the value copies the pointer, never a field block.
const CONC_HANDLES = new Set(['JoinInt64', 'SenderInt64', 'ReceiverInt64', 'AtomicInt64', 'MutexInt64', 'SenderString', 'ReceiverString', 'SenderBytes', 'ReceiverBytes', 'AtomicBool', 'FutureInt64', 'TaskInt64']);
const isJoinHandleTy = (t) => !!t && t.k === 'named' && t.kind === 'struct' && CONC_HANDLES.has(t.name);
const isAggType = (t) => !!t && !isStdBlockTy(t) && !isJoinHandleTy(t) && ((t.k === 'named' && (t.kind === 'struct' || t.kind === 'enum')) || t.k === 'tuple' || t.k === 'array');

// The LLVM type for a Ruu type in the subset, resolved or in syntax form.
// proof and verified are held as byte blocks and print and compare as bytes do.
const BYTES_LIKE = new Set(['bytes', 'proof', 'verified']);
function llvmType(t) {
  const name = syntaxTypeName(t);
  if (name) {
    if (INT_TYPES.has(name) || name === 'timestamp') return 'i64'; // a timestamp is UTC milliseconds in an int64
    if (WIDE_INTS.has(name)) return 'i128';
    if (FLOAT_TYPES.has(name)) return 'double';
    if (name === 'bool') return 'i1';
    if (name === 'string' || name === 'secure_id' || name === 'proof' || name === 'verified' || name === 'bytes' || name === 'secret' || DEC_TYPES.has(name)) return 'ptr';
    if (t.k === 'named' && (name === 'Map' || name === 'StrSet' || name === 'StrMap')) return 'ptr'; // the std Map, StrMap and StrSet blocks
    if (t.k === 'named' && (t.kind === 'struct' || t.kind === 'enum')) return 'ptr';
    if (t.type === 'NamedType') return 'ptr'; // a named aggregate; validated against the env later
    return null;
  }
  if (t && (t.type === 'TupleType' || t.type === 'ArrayType' || t.type === 'RefType' || t.type === 'OptionalType')) return 'ptr';
  if (!t || t.k === 'unit') return 'void';
  if (t.k === 'tuple' || t.k === 'array') return 'ptr';
  if (t.k === 'ref' || t.k === 'opt' || t.k === 'dyn') return 'ptr';
  if (t.k === 'fn' || t.type === 'FnType') return 'ptr'; // closure value: [fnptr, captured cells...]
  return null;
}

// Names every closure literal inside this body captures, without descending into the
// closures' own bodies (a nested closure re-binds its captures from its own env).
// Those locals are heap-promoted so a closure that outlives the frame still works.
function collectCaptured(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => collectCaptured(n, out)); return; }
  if (node.type === 'Closure') {
    (node.captures ?? []).forEach((c) => out.add(c.name));
    return;
  }
  for (const v of Object.values(node)) collectCaptured(v, out);
  return;
}

// Scope-end free of a `let s = <fresh string>` (see FnGen.markFreeLets). The analysis is a
// whitelist: s may only be read by print(s), len(s), a comparison, a concat (+) or an
// interpolation with at least two parts, and the rest of the block must have no return,
// break, continue, ?, closure or other construct that could leave early or keep s. Anything
// else, and any other mention of the name (shadowing, assignment, borrow, call argument,
// struct or Vec store), leaves the string to leak as before.
const FREE_DENY = new Set(['Return', 'Break', 'Continue', 'Try', 'Closure', 'AtomicBlock', 'UnsafeBlock', 'Old', 'Pre']);
const VEC_DENY = new Set(['Try', 'Closure', 'AtomicBlock', 'UnsafeBlock', 'Old', 'Pre']); // Return, Break and Continue are fine: each frees the drop stack on its way out
const CMP_OPS = new Set(['==', '!=', '<', '>', '<=', '>=']);

// Scope-end free of a `let v: Vec<scalar> = Vec::new()` (see FnGen.markFreeLets). Same idea as
// the string whitelist above and even more suspicious: a Vec is a 24-byte block holding a
// pointer to its element buffer, so freeing it means freeing both, and a block that escaped
// would be freed while someone else still points at it. The whitelist therefore allows only
// the Vec's own methods on it (push, len, is_empty, get, pop, contains_int, index_of_int), a
// prelude len(v), and reading or writing v[i]. Every other mention - a call argument, a return,
// a store into another aggregate, a closure capture, an assignment to the name, a shadowing
// declaration, a for loop over it - leaves the Vec to leak as before.
const VEC_METHODS = new Set(['push', 'len', 'is_empty', 'get', 'pop', 'contains_int', 'index_of_int']);
const VEC_ELEM_SCALARS = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'bool']);
// A Vec whose block can be freed at scope end. Scalar elements live inside the element buffer, and
// string elements are borrowed pointers (push stores the pointer it was given), so freeing the
// buffer and the block never touches an element: the rule is sound for both, and a string the
// program pushed fresh still leaks as the string leak it already was. Nested Vecs stay out for
// now: their inner blocks are heap values, so freeing only the outer block would leak the rest.
function vecOfScalar(ty) {
  if (!ty || ty.type !== 'NamedType' || ty.name !== 'Vec' || !Array.isArray(ty.args) || ty.args.length !== 1) return false;
  const e = ty.args[0];
  return !!e && e.type === 'NamedType' && e.name !== 'Vec' && (!e.args || e.args.length === 0) &&
    (VEC_ELEM_SCALARS.has(e.name) || e.name === 'string');
}
// A Vec<Vec<scalar>>: the outer block holds 8-byte element pointers (vecSlotAddr strides by 8),
// each of which points at an inner Vec block with a buffer of its own, so freeing the outer
// means freeing every inner block and its buffer first.
function vecOfVecScalar(ty) {
  if (!ty || ty.type !== 'NamedType' || ty.name !== 'Vec' || !Array.isArray(ty.args) || ty.args.length !== 1) return false;
  return vecOfScalar(ty.args[0]);
}
// A fresh empty Vec::new() and nothing else: Vec::from([...]) would put the literal's elements
// into the outer Vec, and those it does not own.
function isFreshVecNewInit(init) {
  if (!init || init.type !== 'Call' || !init.callee || init.callee.type !== 'Path') return false;
  const seg = init.callee.segments ?? [];
  return seg.length === 2 && seg[0] === 'Vec' && seg[1] === 'new' && (init.args ?? []).length === 0;
}
// The whitelist for a Vec<Vec<scalar>> local that owns its elements: only push, len and
// is_empty may mention it, and every push argument must be a Vec this block owns outright - a
// fresh Vec::new() expression, or a local declared in the same block with a fresh Vec init that
// nothing else moves. An index read or get() would hand out an inner block the program could
// keep, and a for loop would walk it, so both stay out, as does anything that could leave the block.
function onlyVecDeepSafe(name, nodes) {
  let mentions = 0, allowed = 0, ok = true;
  const pushed = [];
  const seen = new Set();
  const isV = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Closure') { ok = false; return; }
    if (VEC_DENY.has(n.type)) { ok = false; return; }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && isV(n.callee.object) &&
        (n.callee.name === 'push' || n.callee.name === 'len' || n.callee.name === 'is_empty')) {
      mentions++; allowed++;
      if (n.callee.name === 'push') {
        const a = (n.args ?? [])[0];
        if (a && a.type === 'Call' && isFreshVecNewInit(a)) return;
        if (a && a.type === 'Path' && a.segments && a.segments.length === 1) { pushed.push(a.segments[0]); return; }
        ok = false; return;
      }
      for (const x of n.args ?? []) walk(x);
      return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && (n.callee.segments ?? []).length === 1 &&
        n.callee.segments[0] === 'len' && (n.args ?? []).length === 1 && isV(n.args[0])) { mentions++; allowed++; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return { ok: ok && mentions === allowed, pushed };
}
// True when this statement is `outer.push(inner)`: the one mention of an inner Vec that the deep
// free of `outer` is allowed to take over.
function isPushOfOuter(st, inner, outer) {
  const e = st && st.type === 'ExprStmt' ? st.expr : null;
  if (!e || e.type !== 'Call' || !e.callee || e.callee.type !== 'Field' || e.callee.name !== 'push') return false;
  const o = e.callee.object;
  const a = (e.args ?? [])[0];
  return !!o && o.type === 'Path' && o.segments && o.segments.length === 1 && o.segments[0] === outer &&
    !!a && a.type === 'Path' && a.segments && a.segments.length === 1 && a.segments[0] === inner;
}
function isFreshVecInit(init) {
  if (!init || init.type !== 'Call' || !init.callee || init.callee.type !== 'Path') return false;
  const seg = init.callee.segments ?? [];
  if (seg.length !== 2 || seg[0] !== 'Vec') return false;
  if (seg[1] === 'new') return (init.args ?? []).length === 0;
  if (seg[1] === 'from') return (init.args ?? []).length === 1;
  return false;
}
function onlyVecSafe(name, nodes, allowReturn = false, g = null) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isV = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Closure') {
      // A closure that does not capture this name cannot reach it, so it does not block the free;
      // one that does capture it could outlive the block, and does.
      if ((n.captures ?? []).some((c) => c.name === name)) ok = false;
      return;
    }
    if (VEC_DENY.has(n.type)) { ok = false; return; }
    if (n.type === 'For') {
      // `for x in v` reads v's scalars; the only other mentions allowed are the whitelisted uses in the body.
      // The loop variable may not shadow v (that counts as a mention below), and any other iterable is a
      // different expression that the generic walk handles.
      if (isV(n.iter) && n.iterKind !== 'range') {
        mentions++; allowed++;
        for (const [k, v] of Object.entries(n)) {
          if (k === 'iter' || k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
          if (typeof v === 'string') { if (v === name) mentions++; }
          else walk(v);
        }
        return;
      }
      ok = false; return;
    }
    // clear() empties the Vec and keeps the block, so it cannot hand anything out: allowed here (a
    // local that owns its block), and not in the field whitelists that share VEC_METHODS.
    if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && isV(n.callee.object) && (VEC_METHODS.has(n.callee.name) || (n.callee.name === 'clear' && (n.args ?? []).length === 0))) {
      mentions++; allowed++;
      for (const x of n.args ?? []) walk(x);
      return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && (n.callee.segments ?? []).length === 1 &&
        n.callee.segments[0] === 'len' && (n.args ?? []).length === 1 && isV(n.args[0])) {
      mentions++; allowed++;
      return;
    }
    if (n.type === 'Index' && isV(n.object)) { mentions++; allowed++; walk(n.index); return; }
    // `f(&mut v)` where f provably keeps nothing at that parameter: the borrow cannot outlive the
    // call, so the local still owns its buffer and can be freed at the block's end. A borrow the
    // callee could keep vetoes, exactly as any other escape does.
    if (g && n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.callee.segments)) {
      let borrowsName = false, retaining = false;
      (n.args ?? []).forEach((a, i) => {
        if (a && a.type === 'Borrow' && isV(a.operand)) {
          borrowsName = true;
          if (!borrowClearedAt(g, n, i)) retaining = true;
        }
      });
      if (borrowsName) {
        if (retaining) { ok = false; return; }
        mentions++; allowed++;
        for (const a of n.args ?? []) if (!(a && a.type === 'Borrow' && isV(a.operand))) walk(a);
        return;
      }
    }
    // A field NAME is not a mention of a local that happens to share it. `p.xs` reads p; it does not
    // touch a local called xs. Counting the name here refused every local whose name matched a field
    // of any struct the function touched - paths::fill_rule's crossing buffer `xs` sat unfreed for
    // that reason alone, while its twin `ds` (no such field) was freed.
    // `return v` hands the buffer out of the function; the return proof checks that separately, so
    // here it is a use of the local rather than an escape a caller could keep.
    if (allowReturn && n.type === 'Return' && isV(n.value)) { mentions++; allowed++; return; }
    if (n.type === 'Field') { walk(n.object); if (n.computed) walk(n.index); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentions === allowed;
}
// True when `name` appears anywhere under node as an identifier string (a path segment, a field
// name, a closure parameter). Used by the for-over-Vec lowering: a body that never names the
// Vec it iterates cannot change it, so that loop can read the live Vec; any other loop walks a
// private copy, which is what the interpreter and the js backend do.
function mentionsName(name, node) {
  const seen = new Set();
  const walk = (n) => {
    if (n === null || n === undefined) return false;
    if (typeof n === 'string') return n === name;
    if (typeof n !== 'object' || seen.has(n)) return false;
    seen.add(n);
    if (Array.isArray(n)) return n.some(walk);
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc') continue;
      if (walk(v)) return true;
    }
    return false;
  };
  return walk(node);
}
// True when the name is the target of an assignment (plain or compound) anywhere in the nodes.
function assignsName(name, nodes) {
  const seen = new Set();
  let hit = false;
  const walk = (n) => {
    if (hit || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Assign') {
      let t = n.target;
      while (t && ['Index', 'Field', 'Paren'].includes(t.type)) t = t.object ?? t.expr;
      if (t && t.type === 'Path' && t.segments && t.segments.length === 1 && t.segments[0] === name) { hit = true; return; }
    }
    for (const [k, v] of Object.entries(n)) { if (k !== 'ty' && k !== 'resolved' && v && typeof v === 'object') walk(v); }
  };
  walk(nodes);
  return hit;
}
// True when every mention of `name` in these nodes is a call through it (`cb(...)`). A closure
// value that is only ever called cannot outlive the block: it is not returned, stored, passed,
// captured by another closure or iterated. That is what makes its environment block - and the
// captured cells it points at - private to the block, and so freeable at its end.
function onlyCalled(name, nodes) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Call' && isP(n.callee)) {
      mentions++; allowed++;
      for (const x of n.args ?? []) walk(x);
      return;
    }
    if (n.type === 'Closure') { ok = false; return; } // another closure capturing it could escape
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentions === allowed;
}

// True when the callee at this call takes the argument at index `i` as a by-value struct
// parameter it owns and frees (see markDropParams). The caller's copy is then a private copy the
// callee releases, so passing the local by value does not hand the caller's block to anyone.
function droppedStructArg(g, callNode, i) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = qkey(g, cp.segments);
  if (!g.fnByName?.get(key)) return false;
  const sig = g.fnTypes?.get(key);
  return !!(sig && sig.dropStructParams && sig.dropStructParams.has(i));
}


// The local a Borrow roots at, through parentheses, fields and indices (`&p`, `&p.xs[0]` both
// root at `p`). Null when the borrow does not root at a single-segment path.
function borrowRootName(n) {
  let x = n && n.type === 'Borrow' ? n.operand : n;
  while (x && ['Paren', 'Field', 'Index'].includes(x.type)) x = x.object ?? x.expr;
  return x && x.type === 'Path' && x.segments && x.segments.length === 1 ? x.segments[0] : null;
}

// True when parameter paramIdx of fnName is a struct borrow the callee never keeps. The body may
// read through it (field and index reads, whitelisted Vec methods on its Vec fields), write
// through it in place when it is &mut (index writes, scalar field writes), and hand the same
// borrow on to a callee this same proof clears. Anything that can carry the pointer out vetoes:
// a binding of the pointer, a return that mentions it, an aggregate field write (which replaces
// the field), a borrow of one of its fields, a closure capture, or the bare pointer anywhere
// else. Depth-capped; a cycle cannot be proven, so it vetoes - the leak is kept, never the crash.
// A call inside a module names a sibling by its bare name; the function table keys it with the module.
// The context stack holds the function whose body is being read, so a bare name resolves against it.
function qkey(g, segs) {
  const key = segs.join('::');
  if (segs.length !== 1 || g.fnByName?.has(key)) return key;
  const ctx = g._ctx?.[g._ctx.length - 1];
  const at = ctx ? ctx.lastIndexOf('::') : -1;
  if (at > 0) { const q = ctx.slice(0, at) + '::' + key; if (g.fnByName?.has(q)) return q; }
  return key;
}
function withCtx(g, name, f) {
  (g._ctx ??= []).push(name);
  try { return f(); } finally { g._ctx.pop(); }
}
function nonRetainingBorrowParam(g, fnName, paramIdx, depth, seen, onlyField = null) {
  return withCtx(g, fnName, () => nonRetainingBorrowParam0(g, fnName, paramIdx, depth, seen, onlyField));
}
function nonRetainingBorrowParam0(g, fnName, paramIdx, depth, seen, onlyField = null) {
  if (depth > 10) return false;
  const fnDecl = g.fnByName?.get(fnName);
  if (!fnDecl || fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method' || !fnDecl.body) return false;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return false;
  const sig = g.fnTypes?.get(fnName);
  const pty = sig?.params?.[paramIdx]?.ty;
  if (!pty || pty.k !== 'ref' || !pty.inner || pty.inner.k !== 'named') return false;
  // A struct parameter or a Vec parameter. The rest of this walk is type-agnostic: it asks whether
  // the parameter is stored, returned or handed to something that could keep it.
  const innerOk = pty.inner.kind === 'struct' || pty.inner.name === 'Vec';
  if (!innerOk) return false;
  const pm = fnDecl.params[paramIdx];
  if (!pm || !pm.name) return false;
  const key = fnName + ':' + paramIdx;
  // Field mode (onlyField set) asks a narrower question, so a call cycle can assume itself: a
  // recursion adds no new write to the field beyond what this same walk already checks.
  // A call cycle assumes itself: the walk below checks every store, return and hand-off in the
  // body, so a recursion adds nothing the same walk does not already see. The result is never
  // cached from inside a cycle (only the outermost call caches), so an assumed `true` cannot
  // outlive a failed outer proof.
  if (seen.has(key)) return true;
  seen.add(key);
  const isMut = !!pty.mut;
  const name = pm.name;
  let ok = true;
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const rootsAtP = (t) => {
    let x = t;
    while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
    return isP(x);
  };
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Assign' && rootsAtP(n.target)) {
      if (!isMut) { ok = false; return; }
      let x = n.target;
      while (x && x.type === 'Paren') x = x.expr;
      if (x && x.type === 'Index') { walk(n.value); return; }
      if (x && x.type === 'Field' && isP(x.object)) {
        let info = null;
        try { info = g.structInfo(pty.inner.name); } catch { info = null; }
        const fty = info?.fields?.find((f) => f.name === x.name)?.ty;
        const rendered = String(typeName(fty) ?? fty?.name ?? '');
        const scalar = !!fty && ((fty.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || fty.k === 'enum');
        if (!scalar && (onlyField === null || x.name === onlyField)) { ok = false; return; }
        walk(n.value); return;
      }
      ok = false; return;
    }
    if ((n.type === 'MethodCall' || n.type === 'Call') && n.object && rootsAtP(n.object) && VEC_METHODS.has(n.name)) {
      for (const a of n.args ?? []) walk(a);
      return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && rootsAtP(n.callee.object) && VEC_METHODS.has(n.callee.name)) {
      for (const a of n.args ?? []) walk(a);
      return;
    }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const cp = n.callee;
      const cn = cp && cp.type === 'Path' && Array.isArray(cp.segments) ? qkey(g, cp.segments) : null;
      for (let i = 0; i < n.args.length; i++) {
        if (!ok) return;
        const a = n.args[i];
        const bare = a && a.type === 'Borrow' ? a.operand : a;
        if (isP(bare)) {
          // The whole borrow handed onward: only to a parameter this proof clears, recursively.
          if (!cn || !nonRetainingBorrowParam(g, cn, i, depth + 1, seen, onlyField)) { ok = false; return; }
        } else if (onlyField !== null && a && a.type === 'Borrow' && a.operand && a.operand.type === 'Field' && isP(a.operand.object) && a.operand.name !== onlyField) {
          // a borrow of another field cannot touch the proven one
        } else if (onlyField !== null && a && a.type === 'Borrow' && a.operand && a.operand.type === 'Field' && isP(a.operand.object)) {
          if (!cn || !nonRetainingFieldBorrow(g, cn, i)) { ok = false; return; }
        } else if (a && a.type === 'Borrow' && mentionsName(name, a)) { ok = false; return; }
        else walk(a);
      }
      return;
    }
    if ((n.type === 'Field' || n.type === 'Index') && rootsAtP(n)) return;
    if ((n.type === 'Borrow' || n.type === 'Closure') && mentionsName(name, n)) { ok = false; return; }
    if (isP(n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  seen.delete(key);
  return ok;
}

// The memo for nonRetainingBorrowParam: whether (callee, param index) keeps nothing is a property
// of the callee, not of the call site, so it is computed once per function and param.
// A borrow of the proven field itself, handed to a callee: the callee's own parameter has to keep
// nothing and replace no aggregate field, which is the plain (whole-struct) proof on that parameter.
function nonRetainingFieldBorrow(g, fnName, i) {
  g._nonRetainCache ??= new Map();
  const ck = fnName + ':' + i;
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, fnName, i, 0, new Set()));
  return g._nonRetainCache.get(ck);
}

// Whole-struct borrow of a local whose ONE field is being returned: other fields may be replaced.
function borrowClearedForField(g, callNode, i, field) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = qkey(g, cp.segments);
  if (!g.fnByName?.get(key)) return false;
  g._nonRetainCache ??= new Map();
  const ck = key + ':' + i + ':f:' + field;
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, key, i, 0, new Set(), field));
  return g._nonRetainCache.get(ck);
}

function borrowClearedAt(g, callNode, i) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = qkey(g, cp.segments);
  if (!g.fnByName?.get(key)) return false;
  g._nonRetainCache ??= new Map();
  const ck = key + ':' + i;
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, key, i, 0, new Set()));
  return g._nonRetainCache.get(ck);
}

// onlyFieldReads, plus one more use that cannot carry the block out: the value passed by value to
// a callee that owns and frees that parameter. Everything else vetoes exactly as before.
function onlyFieldReadsOrDroppedArg(g, name, nodes, borrowCleared) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const rootsAtName = (t) => {
    let x = t;
    while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
    return isP(x);
  };
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Field' && isP(n.object)) { mentions++; allowed++; return; }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      let took = false;
      const consumed = [];
      for (let i = 0; i < n.args.length; i++) {
        // A dropped-arg read that carries $owned MOVES the block into the callee, which frees
        // it; the scope-end free must not fire on that block too. This is the exact place where
        // two rules about the same block disagree, and the veto keeps the leak over the crash.
        if (isP(n.args[i]) && !n.args[i].$owned && droppedStructArg(g, n, i)) { mentions++; allowed++; took = true; continue; }
        const a = n.args[i];
        // A borrow of the local as an argument hands the pointer to the callee for the call's
        // duration only when the callee provably keeps nothing; then the scope-end free is safe.
        if (a && a.type === 'Borrow' && borrowRootName(a) === name && borrowCleared && borrowCleared(n, i)) {
          mentions++; allowed++; took = true; consumed.push(a);
        }
      }
      if (took) { for (const a of n.args) if (!isP(a) && !consumed.includes(a)) walk(a); return; }
    }
    if (n.type === 'Assign' && rootsAtName(n.target)) { ok = false; return; }
    // A return hands the block out only when the returned value IS the struct. Returning a field
    // read copies the field out, which is what any other field read does - a parameter whose body
    // ends in `return s.a` owns nothing on the way out.
    if (n.type === 'Return') {
      const rv = n.value;
      if (!rv) return; // a bare `return;` carries nothing out
      if (isP(rv) || rv.type === 'Borrow') { ok = false; return; }
      if (rv.type === 'Index' && mentionsName(name, rv)) { ok = false; return; }
      walk(rv);
      return;
    }
    if ((n.type === 'Borrow' || n.type === 'Closure') && mentionsName(name, n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentions === allowed && mentions > 0;
}

// True when every mention of `name` is a field read on it (`p.x`). A struct value is a heap block
// built fresh by its literal, so when nothing keeps it - it is not returned, stored, passed,
// borrowed, captured or reassigned - the block can be freed at the end of the block. Field reads
// copy the value out; a string field hands back the string, never a pointer into the block.
function onlyFieldReads(name, nodes) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  // The variable an assignment target roots at: `s`, `s.x`, `s.v[i]` all root at `s`.
  const rootsAtName = (t) => {
    let x = t;
    while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
    return isP(x);
  };
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Field' && isP(n.object)) { mentions++; allowed++; return; }
    // Only what can carry the value out vetoes: an assignment whose target is the struct or a
    // field of it, a return, a borrow or a closure that mentions it. An assignment to some other
    // variable (`i += 1` in the loop around it) says nothing about this value, and treating it as
    // a reason to keep the block is what kept every struct local in every loop alive forever.
    if (n.type === 'Assign' && rootsAtName(n.target)) { ok = false; return; }
    // A return hands the block out only when the returned value IS the struct. Returning a field
    // read copies the field out, which is what any other field read does - a parameter whose body
    // ends in `return s.a` owns nothing on the way out.
    if (n.type === 'Return') {
      const rv = n.value;
      if (!rv) return; // a bare `return;` carries nothing out
      if (isP(rv) || rv.type === 'Borrow') { ok = false; return; }
      if (rv.type === 'Index' && mentionsName(name, rv)) { ok = false; return; }
      walk(rv);
      return;
    }
    if ((n.type === 'Borrow' || n.type === 'Closure') && mentionsName(name, n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentions === allowed && mentions > 0;
}

// True when every mention of `s.<field>` is a read that cannot hand the field's block to anyone
// else: indexing it (`s.f[i]`), asking its length (`s.f.len()`, `s.f.is_empty()`), or a read inside
// such an expression. Anything else - a copy into another local, a call argument, a store into
// another aggregate, a push, a return, a borrow, a capture - vetoes, and the field is left unfreed.
// A leak wastes memory; a double free corrupts it, so every uncertain case keeps the leak.
function onlyFieldInnerReads(name, field, nodes, methods = VEC_METHODS, borrowCleared) {
  let ok = true, mentions = 0, allowed = 0;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const isF = (n) => n && n.type === 'Field' && isP(n.object) && n.name === field;
  const walk = (n, parent) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x, parent); return; }
    if (isF(n)) {
      mentions++;
      const p = parent;
      const pIsIndex = p && p.type === 'Index' && p.object === n;
      // The Vec's own methods on the field, and a write through an index (`s.v[i] = x`), keep the
      // buffer with the field: they never hand the block itself to anyone. `VEC_METHODS` is the
      // same set the local-Vec whitelist allows.
      // `s.v.push(x)` parses as a call whose callee is the field `push` on `s.v`, so the field's
      // parent is a Field naming a Vec method; `s.v.len()` arrives the same way.
      const pIsMethod = (p && (p.type === 'MethodCall' || p.type === 'Call') && p.object === n && methods.has(p.name))
        || (p && p.type === 'Field' && methods.has(p.name));
      // `T { f: s.v }`: a Vec field read placed straight into a struct literal is deep-cloned by the
      // lowering (see freshFieldValue), so the new struct holds a copy and s.v is not shared.
      const pIsLitValue = !!p && !p.type && p.value === n && typeof p.name === 'string';
      if (pIsIndex || pIsMethod || pIsLitValue) allowed++; else ok = false;
      return;
    }
    if (n.type === 'Closure') { ok = false; return; }
    if (n.type === 'Borrow') {
      // A borrow of some other variable says nothing about this field. A borrow of the struct
      // itself exposes every field through the callee, so it vetoes unless the callee provably
      // keeps nothing - and a borrow of a field itself always vetoes, cleared or not.
      if (borrowRootName(n) !== name) return;
      const op = n.operand;
      const whole = op && op.type === 'Path' && op.segments?.length === 1;
      const pi = parent && parent.type === 'Call' && Array.isArray(parent.args) ? parent.args.indexOf(n) : -1;
      if (whole && pi >= 0 && borrowCleared && borrowCleared(parent, pi)) return;
      ok = false; return;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v, n);
    }
  };
  walk(nodes, undefined);
  // Zero mentions is the best case: the field is never read, so nothing can hold it.
  return ok && mentions === allowed;
}

// The fields of a struct literal this block owns outright, in slot order: a `Vec<scalar>` field
// built by `Vec::new()` in the literal (kind 'vec'), a `Vec<Vec<scalar>>` likewise (kind 'deep'),
// and a nested struct literal (kind 'struct', recursed). A field whose value is a parameter, a
// global, a read out of another struct or any other call is not owned and is left alone, and so
// is a field mentioned anywhere the whitelist above does not allow.
function ownedStructFieldFrees(g, tyName, litFields, name, nodes, borrowCleared) {
  let info;
  try { info = g.structInfo(tyName); } catch { return []; }
  const byName = new Map((litFields ?? []).map((f) => [f.name, f.value]));
  const out = [];
  info.fields.forEach((field, index) => {
    const src = byName.get(field.name);
    if (!src) return;
    // the literal's own value type is resolved here; the struct definition's field type can be
    // left unresolved in this pass
    const t = src.ty ?? field.ty;
    const rendered = String(typeName(t) ?? t?.name ?? '');
    // A Vec field first: the checker renders the element type into the name ('Vec<int32>').
    //
    // If you are writing a pass that matches type syntax here, read this first. A named generic
    // type arrives with the whole rendered type in `name` and nothing in `args`: a `Vec<int32>`
    // field has `t.name === 'Vec<int32>'` and `t.args === undefined`. A matcher written against
    // `t.args[0]` therefore matches nothing, and the pass reports no matches rather than an error,
    // so it looks exactly like "this pattern does not occur in the program". It cost an hour here:
    // every struct-literal-with-a-Vec-field case was silently skipped, the pass looked correct, and
    // the only symptom was a leak that would not go away. Match on the rendered name (`typeName(t)`,
    // then a /^Vec<(.+)>$/ split) and keep a temporary env-gated print of the field list while you
    // are writing the pass, so a silent no-match shows up as an empty list instead of a puzzle.
    const vm = /^Vec<(.+)>$/.exec(rendered);
    if (vm) {
      const inner = vm[1].trim();
      const innerIsVec = /^Vec</.test(inner);
      if (!isFreshVecNewInit(src)) return;
      // Only the two shapes the runtime knows how to free: a Vec of scalars (block and buffer) and
      // a Vec of Vecs of scalars (deep, every inner block first). A Vec of structs, of closures or
      // of strings keeps the leak it has today.
      if (innerIsVec ? !/^Vec<[^<>]+>$/.test(inner) : !VEC_ELEM_SCALARS.has(inner)) return;
      // A `Vec<Vec<...>>` field is freed deeply, which frees every inner block, so a push() into it
      // after the literal could have put a block there this block does not own: only index and
      // length reads are allowed for it. A `Vec<scalar>` field keeps the ordinary Vec methods.
      const methods = innerIsVec ? new Set(['len', 'is_empty']) : VEC_METHODS;
      if (!onlyFieldInnerReads(name, field.name, nodes, methods, borrowCleared)) return;
      out.push({ index, kind: innerIsVec ? 'deep' : 'vec' });
      return;
    }
    // A nested struct literal the block also owns, recursed.
    if (t && t.k === 'named' && t.kind === 'struct') {
      if (!onlyFieldInnerReads(name, field.name, nodes, VEC_METHODS, borrowCleared)) return;
      if (src.type !== 'StructLit' || !src.ty || src.ty.k !== 'named') return;
      out.push({ index, kind: 'struct', sub: ownedStructFieldFrees(g, src.ty.name, src.fields, name, nodes, borrowCleared) });
    }
  });
  return out;
}

// Site 2: a struct value that arrives as a call result, freed at the end of the block that binds
// it. The callee has to prove the value it hands back is wholly fresh: every return is a struct
// literal, and every field of that literal is itself fresh. A field that copied a parameter's
// reference would make the free pull the caller's argument out from under it, so a path (parameter,
// global, local), a field read, an index, a borrow or a method result vetoes the whole function.
// Depth-limited, because a chain of calls that returns fresh literals has to bottom out somewhere.

// The same field frees when there is no literal to read them from: the freshness proof has
// already shown every aggregate field is owned (fresh at construction, never replaced), so the
// fields come from the struct definition itself.
function ownedStructFieldFreesFromType(g, tyName, name, nodes, borrowCleared) {
  let info;
  try { info = g.structInfo(tyName); } catch { return []; }
  const out = [];
  info.fields.forEach((field, index) => {
    const t = field.ty;
    const rendered = String(typeName(t) ?? t?.name ?? '');
    const vm = /^Vec<(.+)>$/.exec(rendered);
    if (vm) {
      const inner = vm[1].trim();
      const innerIsVec = /^Vec</.test(inner);
      if (innerIsVec ? !/^Vec<[^<>]+>$/.test(inner) : !VEC_ELEM_SCALARS.has(inner)) return;
      const methods = innerIsVec ? new Set(['len', 'is_empty']) : VEC_METHODS;
      if (!onlyFieldInnerReads(name, field.name, nodes, methods, borrowCleared)) return;
      out.push({ index, kind: innerIsVec ? 'deep' : 'vec' });
      return;
    }
    if (t && t.k === 'named' && t.kind === 'struct') {
      if (!onlyFieldInnerReads(name, field.name, nodes, VEC_METHODS, borrowCleared)) return;
      out.push({ index, kind: 'struct', sub: ownedStructFieldFreesFromType(g, t.name, name, nodes, borrowCleared) });
    }
  });
  return out;
}

// `return out` hands the caller the block the body built. It is fresh when the body binds `out`
// exactly once, the binding's init is proven fresh, the local is never reassigned, no aggregate
// field is ever replaced (scalar field writes and in-place index writes keep block and buffers),
// no closure captures it, and every borrow of it goes to a callee that provably keeps nothing.
// Returns { tyName } or null. A by-value pass of the local needs no check: arguments are copies,
// and a read the IR marked $owned is dead afterwards, so no returning path can observe it.
function proveReturnedLocal(g, fnDecl, name, depth) {
  return withCtx(g, fnDecl.name, () => proveReturnedLocal0(g, fnDecl, name, depth));
}
function proveReturnedLocal0(g, fnDecl, name, depth) {
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  let init = null, binds = 0;
  let ok = true;
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const rootsAtP = (t) => {
    let x = t;
    while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
    return isP(x);
  };
  const scan = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) scan(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Let' && n.name === name) { binds++; init = n.init; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') scan(v);
    }
  };
  scan(fnDecl.body);
  if (binds !== 1 || !init) return null;
  let tyName = null;
  if (init.type === 'StructLit' && init.ty && init.ty.k === 'named') {
    tyName = init.ty.name;
    for (const f of init.fields ?? []) {
      let info = null;
      try { info = g.structInfo(tyName); } catch { info = null; }
      const ft = info?.fields?.find((x) => x.name === f.name)?.ty ?? f.value?.ty;
      const rendered = String(typeName(ft) ?? ft?.name ?? '');
      const scalar = !!ft && ((ft.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || ft.k === 'enum');
      if (scalar) continue;
      if (!freshFieldValue(g, f.value, depth)) return null;
    }
  } else if (init.type === 'Call' && init.callee?.type === 'Path' && Array.isArray(init.callee.segments)) {
    const sub = freshStructReturn(g, g.fnByName?.get(qkey(g, init.callee.segments)), depth + 1);
    if (!sub) return null;
    tyName = sub.tyName;
  } else return null;
  let info = null;
  try { info = g.structInfo(tyName); } catch { info = null; }
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') { if (mentionsName(name, n)) ok = false; return; }
    if (n.type === 'Assign' && rootsAtP(n.target)) {
      let x = n.target;
      while (x && x.type === 'Paren') x = x.expr;
      if (x && x.type === 'Index') { walk(n.value); return; }
      if (x && x.type === 'Field' && isP(x.object)) {
        const fty = info?.fields?.find((f) => f.name === x.name)?.ty;
        const rendered = String(typeName(fty) ?? fty?.name ?? '');
        const scalar = !!fty && ((fty.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || fty.k === 'enum');
        if (!scalar) { ok = false; return; }
        walk(n.value); return;
      }
      ok = false; return;
    }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const consumed = [];
      for (let i = 0; i < n.args.length; i++) {
        const a = n.args[i];
        if (a && a.type === 'Borrow' && borrowRootName(a) === name) {
          const whole = a.operand && a.operand.type === 'Path' && a.operand.segments?.length === 1;
          if (!whole || !borrowClearedAt(g, n, i)) { ok = false; return; }
          consumed.push(a);
        }
      }
      for (const a of n.args) if (!consumed.includes(a)) walk(a);
      if (n.callee && typeof n.callee === 'object') walk(n.callee);
      return;
    }
    if (n.type === 'Borrow' && mentionsName(name, n)) { ok = false; return; }
    if (n.type === 'Return') {
      const rv = n.value;
      if (rv && !isP(rv) && mentionsName(name, rv)) { ok = false; return; }
      return;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  return ok ? { tyName } : null;
}

// `return s.f` where `s` is a local this body built fresh and `f` is an aggregate field. Field-
// granular: the field is fresh when s is bound once to a proven-fresh struct, the field is never
// assigned in this body, no closure captures s, s never travels by value, and every borrow of s (or
// of s.f) goes to a callee that provably replaces and keeps nothing of f. Other fields of s may
// be replaced freely, because only f's block leaves. Returns { tyName: type of f } or null.
function proveReturnedField(g, fnDecl, sname, fname, depth) {
  return withCtx(g, fnDecl.name, () => proveReturnedField0(g, fnDecl, sname, fname, depth));
}
function proveReturnedField0(g, fnDecl, sname, fname, depth) {
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  let init = null, binds = 0, ok = true;
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === sname;
  const scan = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) scan(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Let' && n.name === sname) { binds++; init = n.init; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') scan(v);
    }
  };
  scan(fnDecl.body);
  if (binds !== 1 || !init) return null;
  let sty = null;
  if (init.type === 'StructLit' && init.ty && init.ty.k === 'named') {
    const sub = freshStructReturn(g, { ...fnDecl, body: { type: 'Block', stmts: [{ type: 'Return', value: init }] } }, depth + 1);
    if (!sub) return null;
    sty = sub.tyName;
  } else if (init.type === 'Call' && init.callee?.type === 'Path' && Array.isArray(init.callee.segments)) {
    const sub = freshStructReturn(g, g.fnByName?.get(qkey(g, init.callee.segments)), depth + 1);
    if (!sub) return null;
    sty = sub.tyName;
  } else return null;
  let info = null;
  try { info = g.structInfo(sty); } catch { return null; }
  const fld = info?.fields?.find((f) => f.name === fname);
  const fty = fld?.ty;
  if (!fty || fty.k !== 'named' || fty.kind !== 'struct') return null;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') { if (mentionsName(sname, n)) ok = false; return; }
    if (n.type === 'Assign') {
      let x = n.target;
      while (x && x.type === 'Paren') x = x.expr;
      let r = x;
      while (r && ['Index', 'Field', 'Paren'].includes(r.type)) r = r.object ?? r.expr;
      if (isP(r)) {
        // any write to s.f or into it (s.f.x = ...) breaks the field's freshness
        let t = x, hitsF = false;
        while (t && ['Index', 'Field', 'Paren'].includes(t.type)) {
          if (t.type === 'Field' && isP(t.object) && t.name === fname) hitsF = true;
          t = t.object ?? t.expr;
        }
        if (hitsF && x.type === 'Field') {
          if (isP(x.object) && x.name === fname) { ok = false; return; }
          const vt = n.value?.ty;
          const vr = String(typeName(vt) ?? vt?.name ?? '');
          const sc = !!vt && ((vt.k === 'prim' && !/^(string|bytes)$/.test(vr)) || vt.k === 'enum');
          if (!sc) { ok = false; return; }
        }
        walk(n.value); return;
      }
    }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const consumed = [];
      for (let i = 0; i < n.args.length; i++) {
        const a = n.args[i];
        if (!a || a.type !== 'Borrow') continue;
        const op = a.operand;
        if (isP(op)) {
          if (!borrowClearedForField(g, n, i, fname)) { ok = false; return; }
          consumed.push(a);
        } else if (op && op.type === 'Field' && isP(op.object) && op.name === fname) {
          if (!n.callee || n.callee.type !== 'Path' || !Array.isArray(n.callee.segments) || !nonRetainingFieldBorrow(g, qkey(g, n.callee.segments), i)) { ok = false; return; }
          consumed.push(a);
        } else if (op && op.type === 'Field' && isP(op.object)) {
          // a borrow of another field: only scalars and Vec methods can come back out; refuse a callee we cannot see
          if (!n.callee || n.callee.type !== 'Path' || !nonRetainingFieldBorrow(g, qkey(g, n.callee.segments), i)) { ok = false; return; }
          consumed.push(a);
        }
      }
      for (const a of n.args) if (!consumed.includes(a)) walk(a);
      if (n.callee && typeof n.callee === 'object') walk(n.callee);
      return;
    }
    if (n.type === 'Borrow' && mentionsName(sname, n)) { ok = false; return; }
    if (n.type === 'Return') {
      const rv = n.value;
      if (rv && rv.type === 'Field' && isP(rv.object) && rv.name === fname) return;
      if (rv && !isP(rv) && mentionsName(sname, rv)) { ok = false; return; }
      if (rv && isP(rv)) { ok = false; return; }
      return;
    }
    if (n.type === 'Field' && isP(n.object)) return; // a read of a field
    if (isP(n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  return ok ? { tyName: fty.name } : null;
}

// Memoised proveReturnedField for one (function, local, field), used where the return is
// compiled (the field block moves out instead of being copied) and where the local's own scope
// free is decided (a local whose field has left must not free it a second time).
function movedFieldProof(g, fnDecl, sname, fname) {
  g._mfCache ??= new Map();
  let per = g._mfCache.get(fnDecl);
  if (!per) { per = new Map(); g._mfCache.set(fnDecl, per); }
  const k = sname + '.' + fname;
  if (!per.has(k)) per.set(k, !!proveReturnedField(g, fnDecl, sname, fname, 0));
  return per.get(k);
}
function movedFieldLocal(g, fnDecl, sname) {
  if (!fnDecl || !fnDecl.body) return false;
  let hit = false;
  const walk = (n) => {
    if (hit || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Return' && n.value && n.value.type === 'Field' && n.value.object?.type === 'Path'
      && n.value.object.segments?.length === 1 && n.value.object.segments[0] === sname
      && movedFieldProof(g, fnDecl, sname, n.value.name)) { hit = true; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  return hit;
}

function freshStructReturn(g, fnDecl, depth = 0) {
  if (!fnDecl) return null;
  const r = withCtx(g, fnDecl.name, () => freshStructReturn0(g, fnDecl, depth));
  return r;
}
function freshStructReturn0(g, fnDecl, depth = 0) {
  if (!fnDecl || depth > 6) return null;
  if (fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method') return null;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return null;
  const rets = [];
  const seen = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return; // a nested body's returns are its own
    if (n.type === 'Return') { rets.push(n.value ?? null); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  if (!rets.length) return null;
  let ty = null, litFields = null, names = null, sawNonLiteral = false;
  for (const r of rets) {
    // Three fresh shapes: a literal (the block is built here), a local this body built fresh and
    // never handed out (proveReturnedLocal), and a call to a callee this same proof clears.
    if (r && r.type === 'Path' && r.segments?.length === 1) {
      const pr = proveReturnedLocal(g, fnDecl, r.segments[0], depth);
      if (!pr) return null;
      if (ty === null) ty = pr.tyName;
      else if (ty !== pr.tyName) return null;
      litFields = null; names = null; sawNonLiteral = true;
      continue;
    }
    if (r && r.type === 'Field' && r.object?.type === 'Path' && r.object.segments?.length === 1) {
      const pr = proveReturnedField(g, fnDecl, r.object.segments[0], r.name, depth);
      if (!pr) return null;
      if (ty === null) ty = pr.tyName;
      else if (ty !== pr.tyName) return null;
      litFields = null; names = null; sawNonLiteral = true;
      continue;
    }
    if (r && r.type === 'Call' && r.callee?.type === 'Path' && Array.isArray(r.callee.segments)) {
      const sub = freshStructReturn(g, g.fnByName?.get(qkey(g, r.callee.segments)), depth + 1);
      if (!sub) return null;
      if (ty === null) ty = sub.tyName;
      else if (ty !== sub.tyName) return null;
      litFields = null; names = null; sawNonLiteral = true;
      continue;
    }
    if (!r || r.type !== 'StructLit' || !r.ty || r.ty.k !== 'named') return null;
    if (ty === null) ty = r.ty.name;
    else if (ty !== r.ty.name) return null;
    const fs = r.fields ?? [];
    const ns = fs.map((f) => f.name).sort().join(',');
    // A non-literal return has no fields to read, so a literal after one contributes none either:
    // the caller then frees fields from the struct definition, which covers every return path.
    if (sawNonLiteral) { litFields = null; continue; }
    if (names === null) { names = ns; litFields = fs; } else if (names !== ns) return null;
    // Only an aggregate field can carry a block out of the callee. A scalar field is a copy of a
    // number, so it needs no freshness proof - requiring one rejected every literal whose fields
    // were computed values, which is most of them.
    let info = null;
    try { info = g.structInfo(r.ty.name); } catch { info = null; }
    // Two fields bound from the same local would be freed twice by the caller.
    {
      const used = new Set();
      for (const f of fs) {
        if (f.value?.type !== 'Path' || f.value.segments?.length !== 1) continue;
        const ft0 = f.value.ty;
        const r0 = String(typeName(ft0) ?? ft0?.name ?? '');
        if (!/^Vec</.test(r0)) continue; // a scalar read twice is a copy; only an aggregate can be freed twice
        const nm = f.value.segments[0];
        if (used.has(nm)) return null;
        used.add(nm);
      }
    }
    for (const f of fs) {
      // The struct definition's field type can be unresolved in this pass, so fall back to the
      // literal value's own resolved type: a field with no type at all then stays non-scalar.
      const ft = info?.fields?.find((x) => x.name === f.name)?.ty ?? f.value?.ty;
      const rendered = String(typeName(ft) ?? ft?.name ?? '');
      const scalar = !!ft && ((ft.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || ft.k === 'enum');
      if (scalar) continue;
      if (!freshFieldValue(g, f.value, depth)) return null;
    }
  }
  return { tyName: ty, litFields };
}

// A call that hands back a Vec the caller owns. Every return is either a local this body built
// with Vec::new() and never let out, or a call this same proof clears. Returns the rendered Vec
// type, or null when it cannot be proven - and null means the caller keeps its leak.
function freshVecReturn(g, fnDecl, depth = 0) {
  if (!fnDecl || depth > 6) return null;
  if (fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method') return null;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return null;
  const rets = [];
  const seen = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Return') { rets.push(n.value ?? null); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  if (!rets.length) return null;
  let ty = null;
  for (const r of rets) {
    let t = null;
    if (r && r.type === 'Path' && r.segments?.length === 1) {
      t = freshVecLocal(g, fnDecl, r.segments[0]) ?? freshStructVecLocal(g, fnDecl, r.segments[0]);
    } else if (r && r.type === 'Call' && r.callee?.type === 'Path' && Array.isArray(r.callee.segments)) {
      t = freshVecReturn(g, g.fnByName?.get(r.callee.segments.join('::')), depth + 1);
    }
    if (!t) return null;
    if (ty === null) ty = t;
    else if (ty !== t) return null;
  }
  return ty;
}

// ---- bytes ----------------------------------------------------------------------------------
// A bytes value is one heap block: an 8-byte length, then the data. The runtime builds one with a
// single alloc, so a bytes value that came out of one of the calls below is a block this frame
// owns. Nothing in the language frees a bytes value, so without this rule every
// `let b = binary::from_utf8(s)` leaks that block on every pass.
const FRESH_BYTES_CALLS = new Set([
  'binary::from_utf8', 'binary::to_utf8', 'binary::slice', 'binary::concat', 'binary::zero',
  'binary::copy', 'binary::repeat', 'binary::u8', 'binary::u32_be', 'binary::u64_be',
  'binary::u32_from_be', 'binary::u64_from_be', 'binary::hex_encode', 'binary::hex_decode',
  'binary::base64_encode', 'binary::base64_decode', 'binary::xor',
]);
// The builtins that take a bytes value and only read it: the block they are handed stays the
// caller's. A user function joins this set through bytesArgReadOnly below.
const BYTES_READERS = new Set(['len', 'binary::len', 'binary::get', 'binary::compare', 'binary::equal_ct', 'print']);

// Every occurrence of `name` anywhere under `nodes`, including a bare Path's segment list. The bytes
// proofs below require that every one of them was recognised as an allowed read, so a shape they do
// not name (a copy into another local, a field called the same, anything new) keeps the leak instead
// of freeing a block somebody else may still hold.
function mentionsTotal(name, nodes) {
  let c = 0;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) c++; } else walk(x); } return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) c++; } else walk(v);
    }
  };
  walk(nodes);
  return c;
}
// The callee hands back a bytes block it built: one of the runtime calls above, or a body whose
// every return is such a call or a local bound once to one. Returns 'bytes' or null.
function freshBytesReturn(g, fnDecl, depth = 0, segs = null) {
  if (segs) {
    const k = segs.join('::');
    if (FRESH_BYTES_CALLS.has(k)) return 'bytes';
  }
  if (!fnDecl || depth > 6) return null;
  if (fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method') return null;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return null;
  const rets = [];
  const seen = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Return') { rets.push(n.value ?? null); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  if (!rets.length) return null;
  for (const r of rets) {
    if (r && r.type === 'Call' && r.callee?.type === 'Path' && Array.isArray(r.callee.segments)) {
      if (!freshBytesReturn(g, g.fnByName?.get(qkey(g, r.callee.segments)), depth + 1, r.callee.segments)) return null;
      continue;
    }
    if (r && r.type === 'Path' && r.segments?.length === 1) {
      // A local bound once to a fresh bytes call, never assigned, never let out of this body.
      let binds = 0, init = null;
      const scan = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { for (const x of n) scan(x); return; }
        if (n.type === 'Let' && n.name === r.segments[0]) { binds++; init = n.init; }
        for (const [k, v] of Object.entries(n)) {
          if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
          if (v && typeof v === 'object') scan(v);
        }
      };
      scan(fnDecl.body);
      if (binds !== 1 || !init || init.type !== 'Call' || init.callee?.type !== 'Path') return null;
      if (assignsName(r.segments[0], [fnDecl.body])) return null;
      if (!freshBytesReturn(g, g.fnByName?.get(qkey(g, init.callee.segments)), depth + 1, init.callee.segments)) return null;
      continue;
    }
    return null;
  }
  return 'bytes';
}
// A parameter of `fnDecl` at `idx` holds a bytes block the callee only reads: never stored into a
// field or a Vec, never returned, never assigned, never captured, and passed on only to a builtin
// reader or to another parameter of the same kind.
function bytesArgReadOnly(g, fnDecl, idx, depth = 0) {
  if (!fnDecl || depth > 3) return false;
  if (fnDecl.extern || fnDecl.isAsync) return false;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return false;
  const prm = (fnDecl.params ?? [])[idx];
  if (!prm || typeof prm.name !== 'string') return false;
  const nm = prm.name;
  let ok = true, allowed = 0;
  const isP = (n) => n && n.type === 'Path' && n.segments?.length === 1 && n.segments[0] === nm;
  const argIsP = (a) => isP(a) || (a && a.type === 'Borrow' && isP(a.operand));
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') { if (mentionsName(nm, n)) ok = false; return; }
    if (n.type === 'Let' && n.name === nm) { ok = false; return; }
    if (n.type === 'Assign' && (isP(n.target) || n.value && mentionsName(nm, n.value))) { ok = false; return; }
    if (n.type === 'Return' && mentionsName(nm, n)) { ok = false; return; }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const key = n.callee?.type === 'Path' && Array.isArray(n.callee.segments) ? n.callee.segments.join('::') : null;
      for (let i = 0; i < n.args.length; i++) {
        const a = n.args[i];
        if (!argIsP(a)) continue;
        allowed++;
        if (key && BYTES_READERS.has(key)) continue;
        const sub = key ? g.fnByName?.get(qkey(g, n.callee.segments)) : null;
        if (sub && bytesArgReadOnly(g, sub, i, depth + 1)) continue;
        ok = false; return;
      }
      for (const a of n.args) if (!argIsP(a)) walk(a);
      return;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === nm) { ok = false; return; } }
      else walk(v);
    }
  };
  walk(fnDecl.body);
  return ok && mentionsTotal(nm, fnDecl.body) === allowed;
}
// The binding never lets the block out: every use is a read (len, a compare, a builtin that only
// reads, or an argument to a callee that only reads), and it is never assigned or returned.
function onlyBytesReads(g, name, nodes) {
  let ok = true, allowed = 0;
  const isB = (n) => n && n.type === 'Path' && n.segments?.length === 1 && n.segments[0] === name;
  const argIsB = (a) => isB(a) || (a && a.type === 'Borrow' && !a.mut && isB(a.operand));
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') { if (mentionsName(name, n)) ok = false; return; }
    if (n.type === 'Return') { if (isB(n.value)) { ok = false; return; } walk(n.value); return; }
    if (n.type === 'Assign' && (isB(n.target) || mentionsName(name, n.target))) { ok = false; return; }
    if (n.type === 'Let' && n.name === name) { ok = false; return; }
    if (n.type === 'StructLit') { if (mentionsName(name, n)) ok = false; return; }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const key = n.callee?.type === 'Path' && Array.isArray(n.callee.segments) ? n.callee.segments.join('::') : null;
      for (let i = 0; i < n.args.length; i++) {
        const a = n.args[i];
        if (!argIsB(a)) continue;
        if (key && BYTES_READERS.has(key)) { allowed++; continue; }
        const sub = key ? g.fnByName?.get(qkey(g, n.callee.segments)) : null;
        if (sub && bytesArgReadOnly(g, sub, i, 0)) { allowed++; continue; }
        ok = false; return;
      }
      if (n.callee?.type === 'Field' && isB(n.callee.object)) { ok = false; return; } // b.push / b.len on the value
      for (const a of n.args) if (!argIsB(a)) walk(a);
      return;
    }
    if (n.type === 'Binary' && CMP_OPS.has(n.op)) {
      for (const side of [n.left, n.right]) { if (isB(side)) allowed++; else walk(side); }
      return;
    }
    if (n.type === 'Index' && isB(n.object)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) { ok = false; return; } }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentionsTotal(name, nodes) === allowed;
}

// ---- Vec of flat structs -------------------------------------------------------------------
// `Vec<S>` where S is a struct whose fields are all scalar. Each element is its own heap block
// (push stores a pointer), so freeing the Vec means freeing every element block. That is sound
// only when no element block is named anywhere else, which is what the three functions below
// establish: the builder pushes struct LITERALS (never a local that could be kept), readers touch an
// element only as `v[i].field` (a scalar copy), and a lend (`&v`) goes only to a callee that reads
// the same way. A bare `v[i]`, `for x in v`, a captured v, a field store or any other call keeps the leak.
function flatStructVecName(g, ty) {
  if (!ty || ty.type !== 'NamedType' || ty.name !== 'Vec' || !Array.isArray(ty.args) || ty.args.length !== 1) return null;
  const e = ty.args[0];
  if (!e || e.type !== 'NamedType' || (e.args && e.args.length)) return null;
  let info;
  try { info = g.structInfo(e.name); } catch { return null; }
  if (!info || !info.fields || !info.fields.length) return null;
  for (const f of info.fields) {
    const rendered = String(typeName(f.ty) ?? f.ty?.name ?? '');
    const scalar = !!f.ty && ((f.ty.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || f.ty.k === 'enum');
    if (!scalar) return null;
  }
  return e.name;
}
// Walk `nodes` for every mention of `name`; true when all are one of the allowed reads. Builder
// mode (elemName set) also allows `name.push(<literal of that struct>)` and `return name`.
function onlyStructVecSafe(g, name, nodes, allowReturn, elemName) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isV = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (n.type === 'Closure') { if ((n.captures ?? []).some((c) => c.name === name) || mentionsName(name, n)) ok = false; return; }
    if (VEC_DENY.has(n.type)) { ok = false; return; }
    // v[i].field: a scalar read of one field of one element
    if (n.type === 'Field' && !n.computed && n.object && n.object.type === 'Index' && isV(n.object.object)) {
      mentions++; allowed++; walk(n.object.index); return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && isV(n.callee.object) && !n.callee.computed) {
      const m = n.callee.name;
      if ((m === 'len' || m === 'is_empty') && (n.args ?? []).length === 0) { mentions++; allowed++; return; }
      if (m === 'push' && elemName && (n.args ?? []).length === 1) {
        const a = n.args[0];
        if (a && a.type === 'StructLit' && a.ty && a.ty.k === 'named' && a.ty.name === elemName) {
          mentions++; allowed++;
          for (const f of a.fields ?? []) walk(f.value);
          return;
        }
      }
      ok = false; return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && (n.callee.segments ?? []).length === 1 &&
        n.callee.segments[0] === 'len' && (n.args ?? []).length === 1 && isV(n.args[0])) { mentions++; allowed++; return; }
    if (g && n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.callee.segments)) {
      let lends = false, bad = false;
      (n.args ?? []).forEach((a, i) => {
        if (a && a.type === 'Borrow' && !a.mut && isV(a.operand)) { lends = true; if (!elemReadBorrowAt(g, n, i)) bad = true; }
      });
      if (lends) {
        if (bad) { ok = false; return; }
        mentions++; allowed++;
        for (const a of n.args ?? []) if (!(a && a.type === 'Borrow' && isV(a.operand))) walk(a);
        return;
      }
    }
    if (allowReturn && n.type === 'Return' && isV(n.value)) { mentions++; allowed++; return; }
    if (n.type === 'Field') { walk(n.object); if (n.computed) walk(n.index); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  return ok && mentions === allowed;
}
// The builder side: `let out: Vec<S> = Vec::new()` bound once, only pushed with literals of S,
// never reassigned, otherwise read as above, returned. Returns 'elems:Vec<S>' or null.
function freshStructVecLocal(g, fnDecl, name) {
  const stmts = fnDecl.body.stmts ?? [];
  const idx = stmts.findIndex((x) => x.type === 'Let' && !x.pattern && x.name === name && x.init);
  if (idx < 0) return null;
  const decl = stmts[idx];
  const elem = flatStructVecName(g, decl.ty);
  if (!elem || !isFreshVecNewInit(decl.init)) return null;
  const rest = stmts.slice(idx + 1).concat(fnDecl.body.tail ? [fnDecl.body.tail] : []);
  if (assignsName(name, rest)) return null;
  if (!onlyStructVecSafe(g, name, rest, true, elem)) return null;
  return 'elems:' + String(typeName(decl.ty) ?? decl.ty?.name ?? '');
}
// Does parameter `i` of the call's callee only read the Vec it is lent as v[i].field, len and
// is_empty, passing it on only to callees that do the same? A cycle assumes itself, like the
// borrow proof above; nothing inside a cycle is cached.
function elemReadBorrowAt(g, callNode, i) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = qkey(g, cp.segments);
  if (!g.fnByName?.get(key)) return false;
  g._elemReadCache ??= new Map();
  const ck = key + ':' + i;
  if (!g._elemReadCache.has(ck)) g._elemReadCache.set(ck, elemReadParam(g, key, i, 0, new Set()));
  return g._elemReadCache.get(ck);
}
function elemReadParam(g, fnName, paramIdx, depth, seen) {
  return withCtx(g, fnName, () => {
    if (depth > 10) return false;
    const fnDecl = g.fnByName?.get(fnName);
    if (!fnDecl || fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method' || !fnDecl.body) return false;
    if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return false;
    const sig = g.fnTypes?.get(fnName);
    const pty = sig?.params?.[paramIdx]?.ty;
    if (!pty || pty.k !== 'ref' || pty.mut || !pty.inner || !/^Vec</.test(String(pty.inner.name ?? ''))) return false;
    const pm = fnDecl.params[paramIdx];
    if (!pm || !pm.name) return false;
    const key = fnName + ':' + paramIdx;
    if (seen.has(key)) return true;
    seen.add(key);
    const name = pm.name;
    let mentions = 0, allowed = 0, ok = true;
    const seen2 = new Set();
    const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
    const walk = (n) => {
      if (!ok || !n || typeof n !== 'object' || seen2.has(n)) return;
      seen2.add(n);
      if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
      if (n.type === 'Closure') { if (mentionsName(name, n)) ok = false; return; }
      if (VEC_DENY.has(n.type)) { ok = false; return; }
      if (n.type === 'Field' && !n.computed && n.object && n.object.type === 'Index' && isP(n.object.object)) { mentions++; allowed++; walk(n.object.index); return; }
      if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && isP(n.callee.object) && !n.callee.computed) {
        if ((n.callee.name === 'len' || n.callee.name === 'is_empty') && (n.args ?? []).length === 0) { mentions++; allowed++; return; }
        ok = false; return;
      }
      if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && (n.callee.segments ?? []).length === 1 &&
          n.callee.segments[0] === 'len' && (n.args ?? []).length === 1 && isP(n.args[0])) { mentions++; allowed++; return; }
      if (n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.callee.segments)) {
        let passes = false, bad = false;
        const cn = qkey(g, n.callee.segments);
        (n.args ?? []).forEach((a, i) => {
          const bare = a && a.type === 'Borrow' ? a.operand : a;
          if (isP(bare)) { passes = true; if ((a.type === 'Borrow' && a.mut) || !elemReadParam(g, cn, i, depth + 1, seen)) bad = true; }
        });
        if (passes) {
          if (bad) { ok = false; return; }
          mentions++; allowed++;
          for (const a of n.args ?? []) { const bare = a && a.type === 'Borrow' ? a.operand : a; if (!isP(bare)) walk(a); }
          return;
        }
      }
      if (n.type === 'Field') { walk(n.object); if (n.computed) walk(n.index); return; }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
        if (typeof v === 'string') { if (v === name) mentions++; }
        else walk(v);
      }
    };
    walk(fnDecl.body);
    seen.delete(key);
    return ok && mentions === allowed;
  });
}

// The local is bound once in this body as a scalar Vec built by Vec::new(), and every other mention
// is a use onlyVecSafe allows plus the returns themselves. A field store, a call argument or a
// capture means the buffer may outlive the return, and then the caller must not free it.
function freshVecLocal(g, fnDecl, name) {
  const stmts = fnDecl.body.stmts ?? [];
  const idx = stmts.findIndex((x) => x.type === 'Let' && !x.pattern && x.name === name && x.init);
  if (idx < 0) return null;
  const decl = stmts[idx];
  if (!vecOfScalar(decl.ty) || !isFreshVecInit(decl.init)) return null;
  const rest = stmts.slice(idx + 1).concat(fnDecl.body.tail ? [fnDecl.body.tail] : []);
  if (assignsName(name, rest)) return null;
  if (!onlyVecSafe(name, rest, true)) return null;
  return String(typeName(decl.ty) ?? decl.ty?.name ?? '');
}

function freshFieldValue(g, v, depth) {
  if (!v) return false;
  if (isFreshVecNewInit(v)) return true; // Vec::new() in the literal: a fresh block and buffer
  switch (v.type) {
    case 'Literal': return true; // numbers, bools, chars, string literals (each its own block)
    case 'StructLit': {
      if (!v.ty || v.ty.k !== 'named') return false;
      for (const f of v.fields ?? []) if (!freshFieldValue(g, f.value, depth)) return false;
      return true;
    }
    case 'Call': {
      if (v.callee?.type !== 'Path' || !Array.isArray(v.callee.segments)) return false;
      return !!freshStructReturn(g, g.fnByName?.get(qkey(g, v.callee.segments)), depth + 1);
    }
    case 'Path': {
      // A local Vec of scalars bound once to Vec::new() in this same body: the field gets either the
      // block itself (last use, moved) or a copy of it; both are private to the new struct.
      if (!v.segments || v.segments.length !== 1) return false;
      const ctx = g._ctx?.[g._ctx.length - 1];
      const fd = ctx ? g.fnByName?.get(ctx) : null;
      if (!fd || !fd.body) return false;
      if ((fd.params ?? []).some((pm) => pm.name === v.segments[0])) return false;
      const rendered = String(typeName(v.ty) ?? v.ty?.name ?? '');
      const vm = /^Vec<(.+)>$/.exec(rendered);
      if (!vm || !VEC_ELEM_SCALARS.has(vm[1].trim())) return false;
      let binds = 0, fresh = false;
      const scan = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { for (const x of n) scan(x); return; }
        if (n.type === 'Closure' || n.type === 'Fn') { if (mentionsName(v.segments[0], n)) binds += 99; return; }
        if ((n.type === 'Let' && n.name === v.segments[0])) { binds++; fresh = isFreshVecNewInit(n.init); }
        for (const [k, x] of Object.entries(n)) {
          if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
          if (x && typeof x === 'object') scan(x);
        }
      };
      scan(fd.body);
      return binds === 1 && fresh;
    }
    case 'Field': {
      // A Vec<scalar> read out of another struct's field, used as a struct-literal field value. The
      // lowering copies it: placeRead marks the value aliased, FnGen.expr never applies $owned to an
      // aliased read, and maybeClone then deep-clones it (checked in the IR for a local source, a
      // parameter source and a nested field, in a let and in a literal). So the new struct owns a
      // private Vec whichever struct it was read from. Only Vec<scalar> is accepted here.
      const rendered = String(typeName(v.ty) ?? v.ty?.name ?? '');
      const vm = /^Vec<(.+)>$/.exec(rendered);
      if (!vm || !VEC_ELEM_SCALARS.has(vm[1].trim())) return false;
      let root = v.object;
      while (root && root.type === 'Field') root = root.object;
      return !!root && root.type === 'Path' && root.segments?.length === 1;
    }
    default: return false; // Index, Borrow, MethodCall, ...
  }
}

// A Result value is a 16-byte block that the C helper `std_res` allocates on every construction
// (`Result::Ok`/`Result::Err` lower to it), and nothing in the language frees one: measured on the
// Arabic redraw page, 18,140,811 allocated and 0 freed in a single run. These two predicates are
// the narrow rule that starts closing that: a local bound directly to a constructor owns the block.
function isResultCtorCall(n) {
  return !!n && n.type === 'Call' && n.callee && n.callee.type === 'Path'
    && Array.isArray(n.callee.segments) && n.callee.segments.length === 2
    && n.callee.segments[0] === 'Result'
    && (n.callee.segments[1] === 'Ok' || n.callee.segments[1] === 'Err');
}

// True when every mention of `name` is a read that keeps the block in this scope: the subject of a
// `match` (which reads the tag and copies the payload out) or a field read on it. A return, a call
// argument, a borrow, a capture, an assignment or a store into another aggregate vetoes, and the
// block is left unfreed. Same rule as the struct free: a leak wastes memory, a double free corrupts.
function onlyResultReads(name, nodes) {
  let ok = true, mentions = 0, allowed = 0;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n, parent) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x, parent); return; }
    if (isP(n)) {
      mentions++;
      const p = parent;
      const pIsMatch = p && p.type === 'Match';
      const pIsField = p && p.type === 'Field' && p.object === n;
      if (pIsMatch || pIsField) allowed++; else ok = false;
      return;
    }
    if (n.type === 'Borrow' || n.type === 'Closure' || n.type === 'Return') { if (mentionsName(name, n)) ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v, n);
    }
  };
  walk(nodes, undefined);
  return ok && mentions === allowed;
}

// True when `n` is a call whose result is a Result block that nobody else holds: a constructor
// (`Result::Ok`/`Result::Err`), a native on the proven-fresh list, or a Ruu function whose every
// return is one of those (depth-limited). This is what lets a match on a call result free the
// temporary: the block was allocated for this expression alone.
function isResultTyName(t) { return /^Result</.test(String(typeName(t) ?? t?.name ?? '')); }

function isFreshResultCall(g, n, depth = 0) {
  if (!n || n.type !== 'Call' || depth > 6) return false;
  if (!isResultTyName(n.ty)) return false;
  const cp = n.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  if (cp.segments.length === 2 && cp.segments[0] === 'Result'
      && (cp.segments[1] === 'Ok' || cp.segments[1] === 'Err')) return true;
  const key = cp.segments.join('::');
  const nat = STD_NATIVES[key];
  if (nat) return FRESH_RESULT_NATIVES.has(nat.c);
  const fd = cp.segments.length === 1 ? g.fnByName?.get(cp.segments[0]) : null;
  if (!fd) return false;
  return resultReturnsFresh(g, fd, depth + 1);
}

function resultReturnsFresh(g, fnDecl, depth = 0) {
  if (!fnDecl || depth > 6 || fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method') return false;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return false;
  let seen = 0, ok = true;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Return') { seen++; if (!isFreshResultCall(g, n.value, depth + 1)) ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  return ok && seen > 0;
}

function onlyPlainReads(name, nodes) {
  let mentions = 0, allowed = 0, ok = true;
  const seen = new Set();
  const isS = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) { if (typeof x === 'string') { if (x === name) mentions++; } else walk(x); } return; }
    if (FREE_DENY.has(n.type)) { ok = false; return; }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && n.callee.segments && n.callee.segments.length === 1 &&
        (n.callee.segments[0] === 'print' || n.callee.segments[0] === 'len') && n.args && n.args.length === 1 && isS(n.args[0])) allowed++;
    else if (n.type === 'Binary' && (CMP_OPS.has(n.op) || n.op === '+')) { if (isS(n.left)) allowed++; if (isS(n.right)) allowed++; }
    else if (n.type === 'Interp' && Array.isArray(n.parts) && n.parts.filter((p) => !(p.kind === 'text' && p.value === '')).length >= 2) {
      for (const p of n.parts) if (p.kind !== 'text' && isS(p.expr)) allowed++;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved') continue;
      if (typeof v === 'string') { if (v === name) mentions++; }
      else walk(v);
    }
  };
  walk(nodes);
  // every Path read of the name was counted as one string mention (its segments entry)
  return ok && mentions === allowed;
}

// A value handed around during emission: the LLVM type, the text of the SSA name or
// constant, the Ruu type name where a runtime call needs it (checked arithmetic), and
// the resolved IR type object when the value is an aggregate or decimal.
// A V marked fresh holds a string this expression just allocated and nothing else points to
// (a concat result, an int or bool to_string). Only a consumer that copies it (concat) may free it.
const fresh = (v) => { v.fresh = true; return v; };
class V {
  constructor(lty, text, ruuTy, ty) {
    this.lty = lty;
    this.text = text;
    this.ruuTy = ruuTy ?? null;
    this.ty = ty ?? null;
  }
}

// An integer literal as the 64-bit pattern the compiled program manipulates. Values of
// unsigned types may not fit a signed i64, so constants print as their signed bit pattern.
function bigintBits(v) {
  return BigInt.asIntN(64, BigInt(v)).toString();
}

// The IEEE-754 bit pattern of a JS double, so float constants reach the IR exactly.
function f64Bits(x) {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(x);
  return b.readBigUInt64LE().toString();
}

// The compile-time value of a literal node, or null when it is not a plain literal.
function literalOf(e) {
  if (!e || typeof e !== 'object') return null;
  if (e.type === 'IntLit') {
    const ty = typeName(e.ty) ?? 'int32';
    if (WIDE_INTS.has(ty)) return new V('i128', BigInt.asIntN(128, BigInt(e.value)).toString(), ty, e.ty);
    if (!INT_TYPES.has(ty)) return null;
    return new V('i64', bigintBits(e.value), ty, e.ty);
  }
  if (e.type === 'BoolLit') return new V('i1', e.value ? '1' : '0', 'bool', e.ty);
  if (e.type === 'FloatLit') {
    const ty = typeName(e.ty) ?? 'float64';
    if (!FLOAT_TYPES.has(ty)) return null;
    // float32 literals are rounded to single precision at construction, as the
    // interpreter's Math.fround does.
    const val = ty === 'float32' ? Math.fround(Number(e.value)) : Number(e.value);
    return new V('double', `bitcast (i64 ${f64Bits(val)} to double)`, ty, e.ty);
  }
  if (e.type === 'StringLit') return new V('ptr', e.value, 'string', e.ty);
  return null;
}

// Parses `Box<int32, string>` into { base: 'Box', args: ['int32', 'string'] }.
function parseInstanceName(name) {
  const open = String(name).indexOf('<');
  if (open < 0) return { base: name, args: [] };
  const inner = String(name).slice(open + 1, -1);
  const args = [];
  let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '<' || ch === '(') depth++;
    if (ch === '>' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return { base: String(name).slice(0, open), args };
}

// Splits a type's argument list at top-level commas: 'Vec<int64>, (int64, int64)' is two
// entries, 'Result<Vec<int64>>' is one.
function splitTypeList(src) {
  const out = []; let depth = 0, cur = '';
  for (const ch of src) {
    if (ch === '<' || ch === '(' || ch === '[') depth++;
    else if (ch === '>' || ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// The ';' separating an array's element type from its length, at top level.
function arraySemi(src) {
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '<' || c === '(' || c === '[') depth++;
    else if (c === '>' || c === ')' || c === ']') depth--;
    else if (c === ';' && depth === 0) return i;
  }
  return -1;
}
// The index of the ')' that closes the '(' at `open`, or -1.
function closeParen(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

// The inverse of ty.show (compiler/types/types.js): a type spelled the way the checker spells it,
// parsed back into the same shape. Every place that rebuilds a type from a name goes through this
// one function - a generic instantiation carries its type arguments as text, and the old
// hand-written parser here only knew primitives, named types and optionals, so a tuple, array, fn,
// ref or trait spelling came back as a primitive named by its own text and no machine type could
// represent it. `isStruct` and `isEnum` answer for the names the program declares, including
// instances such as `Vec<int64>`.
export function parseShownType(name, isStruct = () => false, isEnum = () => false) {
  const s = String(name).trim();
  if (s.startsWith('struct:') && parseInstanceName(s.slice(7)).base === 'Vec') return { k: 'named', kind: 'struct', name: s.slice(7) };
  if (s.startsWith('&mut ')) { const inner = parseShownType(s.slice(5), isStruct, isEnum); return inner ? { k: 'ref', mut: true, inner } : null; }
  if (s.startsWith('&')) { const inner = parseShownType(s.slice(1), isStruct, isEnum); return inner ? { k: 'ref', mut: false, inner } : null; }
  if (s.startsWith('?')) { const inner = parseShownType(s.slice(1), isStruct, isEnum); return inner ? { k: 'opt', inner } : null; }
  if (s === '()') return { k: 'unit' };
  if (s.startsWith('(') && s.endsWith(')')) return { k: 'tuple', elems: splitTypeList(s.slice(1, -1)).map((x) => parseShownType(x, isStruct, isEnum)) };
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1);
    const semi = arraySemi(inner);
    const elem = parseShownType(semi < 0 ? inner : inner.slice(0, semi), isStruct, isEnum);
    const len = semi < 0 ? null : Number(inner.slice(semi + 1).trim());
    return elem ? { k: 'array', elem, len: Number.isFinite(len) ? len : null } : null;
  }
  if (s.startsWith('fn(')) {
    const close = closeParen(s, 2);
    const rest = close < 0 ? '' : s.slice(close + 1).trim();
    if (close < 0 || !rest.startsWith('->')) return null;
    return { k: 'fn', params: splitTypeList(s.slice(3, close)).map((x) => parseShownType(x, isStruct, isEnum)), ret: parseShownType(rest.slice(2), isStruct, isEnum) };
  }
  if (s.startsWith('dyn ')) return { k: 'dyn', name: s.slice(4) };
  if (s.startsWith('range<') && s.endsWith('>')) { const elem = parseShownType(s.slice(6, -1), isStruct, isEnum); return elem ? { k: 'range', elem } : null; }
  if (INT_TYPES.has(s) || WIDE_INTS.has(s) || FLOAT_TYPES.has(s) || s === 'bool' || s === 'string' || s === 'secure_id' || s === 'proof' || s === 'verified' || s === 'bytes' || s === 'secret' || s === 'timestamp' || DEC_TYPES.has(s)) return { k: 'prim', name: s };
  if (isStruct(s)) return { k: 'named', kind: 'struct', name: s };
  if (isEnum(s)) return { k: 'named', kind: 'enum', name: s };
  return { k: 'prim', name: s };
}

// ---- std natives lowered exactly -------------------------------------------------
// Each entry names a C function in the runtime below, its argument machine types and how
// its result is carried: 'i64', 'double', 'bool' (C returns i32), or 'ptr' (a Result
// block or other heap value the C side builds). The C bodies mirror std/*.js and
// compiler/backend/runtime.js, messages and codes included; tests/std_differential.test.js
// compares every entry with the interpreter byte for byte. A std function that is not
// listed here is refused, never approximated.
// Native entry points proven to hand back a freshly allocated Result block.
//
// A Result value is a 16-byte block that `std_res` mallocs. A native returning one is only safe to
// free at the call site if EVERY return path in its C body builds a new block - a native that
// returns a cached or static Result would be freed twice. This list is generated from the runtime
// source itself (RUU_RT_C below): every `char*` function whose every `return` is `std_res(...)`,
// `std_ok_*(...)` or `std_err*(...)`. Regenerate with compiler/backend/fresh-result-natives.mjs;
// a native that is not on this list keeps its leak, which is the safe direction.
const FRESH_RESULT_NATIVES = new Set([
  'ffi_err2',
  'fs_errv',
  'fs_getcwd',
  'fs_unit',
  'js_stringify',
  'js_wrong',
  'net_err',
  'process_err2',
  'ruu_std_abs_int',
  'ruu_std_bin_b64_decode',
  'ruu_std_bin_get',
  'ruu_std_bin_hex_decode',
  'ruu_std_bin_slice',
  'ruu_std_bin_to_utf8',
  'ruu_std_bin_u32_from_be',
  'ruu_std_bin_u64_from_be',
  'ruu_std_bin_xor',
  'ruu_std_clamp_int',
  'ruu_std_core_bad_arg',
  'ruu_std_core_err',
  'ruu_std_core_ok_f',
  'ruu_std_core_ok_f_i',
  'ruu_std_core_ok_f_u',
  'ruu_std_core_ok_i64',
  'ruu_std_core_to_int_f',
  'ruu_std_core_to_int_u',
  'ruu_std_dec_trunc',
  'ruu_std_div_rem',
  'ruu_std_ffi_call_f64',
  'ruu_std_ffi_call_i64',
  'ruu_std_gcd',
  'ruu_std_io_read_all',
  'ruu_std_io_read_line',
  'ruu_std_json_parse',
  'ruu_std_lcm',
  'ruu_std_net_tcp_connect',
  'ruu_std_net_tcp_recv',
  'ruu_std_net_tcp_send',
  'ruu_std_net_ws_recv',
  'ruu_std_net_ws_recv_text',
  'ruu_std_net_ws_send',
  'ruu_std_net_ws_send_text',
  'ruu_std_pow_int',
  'ruu_std_sql_changes',
  'ruu_std_sql_last_insert_id',
  'ruu_std_sql_prepare',
  'ruu_std_str_slice',
  'ruu_std_testing_fail',
  'ruu_std_time_add_millis',
  'ruu_std_time_days_in_month',
  'ruu_std_vec_get',
  'ruu_std_vec_slice',
  'ruu_std_vec_sum_int',
  'std_bad_mode',
  'std_div_q',
  'std_div_r',
  'std_err',
  'std_err_fmt',
  'std_ok_i64',
  'std_ok_pair',
  'std_ok_ptr',
  't_bad_format',
  't_range_err',
  'tst_fail',
  'tst_ok',
]);

const STD_NATIVES = {
  'math::abs_int': { c: 'ruu_std_abs_int', args: ['i64'], ret: 'ptr' },
  'math::sign_int': { c: 'ruu_std_sign_int', args: ['i64'], ret: 'i64' },
  'math::min_int': { c: 'ruu_std_min_int', args: ['i64', 'i64'], ret: 'i64' },
  'math::max_int': { c: 'ruu_std_max_int', args: ['i64', 'i64'], ret: 'i64' },
  'math::min_float': { c: 'ruu_std_min_float', args: ['double', 'double'], ret: 'double' },
  'math::max_float': { c: 'ruu_std_max_float', args: ['double', 'double'], ret: 'double' },
  'math::clamp_int': { c: 'ruu_std_clamp_int', args: ['i64', 'i64', 'i64'], ret: 'ptr' },
  'math::pow_int': { c: 'ruu_std_pow_int', args: ['i64', 'i64'], ret: 'ptr' },
  'math::is_even': { c: 'ruu_std_is_even', args: ['i64'], ret: 'bool' },
  'math::is_odd': { c: 'ruu_std_is_odd', args: ['i64'], ret: 'bool' },
  'math::gcd': { c: 'ruu_std_gcd', args: ['i64', 'i64'], ret: 'ptr' },
  'math::lcm': { c: 'ruu_std_lcm', args: ['i64', 'i64'], ret: 'ptr' },
  'math::div_floor': { c: 'ruu_std_div_floor', args: ['i64', 'i64'], ret: 'ptr' },
  'math::div_ceil': { c: 'ruu_std_div_ceil', args: ['i64', 'i64'], ret: 'ptr' },
  'math::div_trunc': { c: 'ruu_std_div_trunc', args: ['i64', 'i64'], ret: 'ptr' },
  'math::div_euclid': { c: 'ruu_std_div_euclid', args: ['i64', 'i64'], ret: 'ptr' },
  'math::rem_trunc': { c: 'ruu_std_rem_trunc', args: ['i64', 'i64'], ret: 'ptr' },
  'math::rem_euclid': { c: 'ruu_std_rem_euclid', args: ['i64', 'i64'], ret: 'ptr' },
  'math::div_rem': { c: 'ruu_std_div_rem', args: ['i64', 'i64'], ret: 'ptr' },
  'math::sign_decimal': { c: 'ruu_std_dec_sign', args: ['ptr'], ret: 'i64' },
  'math::decimal_scale': { c: 'ruu_std_dec_scale', args: ['ptr'], ret: 'i64' },
  'math::decimal_is_zero': { c: 'ruu_std_dec_is_zero', args: ['ptr'], ret: 'bool' },
  'math::decimal_is_negative': { c: 'ruu_std_dec_is_negative', args: ['ptr'], ret: 'bool' },
  'collections::len': { c: 'ruu_std_vec_len', args: ['ptr'], ret: 'i64' },
  'collections::is_empty': { c: 'ruu_std_vec_is_empty', args: ['ptr'], ret: 'bool' },
  'collections::contains_int': { c: 'ruu_std_vec_contains_int', args: ['ptr', 'i64'], ret: 'bool' },
  'collections::contains_string': { c: 'ruu_std_vec_contains_string', args: ['ptr', 'ptr'], ret: 'bool' },
  'collections::count_int': { c: 'ruu_std_vec_count_int', args: ['ptr', 'i64'], ret: 'i64' },
  'collections::sum_int': { c: 'ruu_std_vec_sum_int', args: ['ptr'], ret: 'ptr' },
  'collections::sort_int': { c: 'ruu_std_vec_sort_int', args: ['ptr'], ret: 'ptr' },
  'collections::unique_int': { c: 'ruu_std_vec_unique_int', args: ['ptr'], ret: 'ptr' },
  // Declared float64 / string but the std layer returns an Err Result on bad input: the
  // call site traps (kind std, located at the callee), as the interpreter and js do.
  'math::abs_float': { c: 'ruu_std_abs_float', args: ['double'], ret: 'double', loc: true },
  'math::sqrt_float': { c: 'ruu_std_sqrt_float', args: ['double'], ret: 'double', loc: true },
  'math::pow_float': { c: 'ruu_std_pow_float', args: ['double', 'double'], ret: 'double', loc: true },
  'string::replace': { c: 'ruu_std_str_replace', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'string::replace_all': { c: 'ruu_std_str_replace_all', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'string::pad_left': { c: 'ruu_std_str_pad_left', args: ['ptr', 'i64', 'ptr'], ret: 'ptr', loc: true },
  'string::format_int': { c: 'ruu_std_str_format_int', args: ['i64', 'i64'], ret: 'ptr', loc: true },
  'string::pad_right': { c: 'ruu_std_str_pad_right', args: ['ptr', 'i64', 'ptr'], ret: 'ptr', loc: true },
  'fs::read_text': { c: 'ruu_std_fs_read_text', args: ['ptr'], ret: 'ptr', loc: true },
  'fs::read_bytes': { c: 'ruu_std_fs_read_bytes', args: ['ptr'], ret: 'ptr' },
  'fs::read_range': { c: 'ruu_std_fs_read_range', args: ['ptr', 'i64', 'i64'], ret: 'ptr' },
  'fs::write_text': { c: 'ruu_std_fs_write_text', args: ['ptr', 'ptr'], ret: 'ptr' },
  'fs::write_bytes': { c: 'ruu_std_fs_write_bytes', args: ['ptr', 'ptr'], ret: 'ptr' },
  'fs::append_text': { c: 'ruu_std_fs_append_text', args: ['ptr', 'ptr'], ret: 'ptr' },
  'fs::exists': { c: 'ruu_std_fs_exists', args: ['ptr'], ret: 'bool' },
  'fs::is_file': { c: 'ruu_std_fs_is_file', args: ['ptr'], ret: 'bool' },
  'fs::is_dir': { c: 'ruu_std_fs_is_dir', args: ['ptr'], ret: 'bool' },
  'fs::size': { c: 'ruu_std_fs_size', args: ['ptr'], ret: 'ptr' },
  'fs::list_dir': { c: 'ruu_std_fs_list_dir', args: ['ptr'], ret: 'ptr' },
  'fs::create_dir': { c: 'ruu_std_fs_create_dir', args: ['ptr'], ret: 'ptr' },
  'fs::create_dir_all': { c: 'ruu_std_fs_create_dir_all', args: ['ptr'], ret: 'ptr' },
  'fs::remove_file': { c: 'ruu_std_fs_remove_file', args: ['ptr'], ret: 'ptr' },
  'fs::remove_dir': { c: 'ruu_std_fs_remove_dir', args: ['ptr'], ret: 'ptr' },
  'fs::rename': { c: 'ruu_std_fs_rename', args: ['ptr', 'ptr'], ret: 'ptr' },
  'fs::join': { c: 'ruu_std_fs_join', args: ['ptr', 'ptr'], ret: 'ptr' },
  'fs::basename': { c: 'ruu_std_fs_basename', args: ['ptr'], ret: 'ptr' },
  'fs::dirname': { c: 'ruu_std_fs_dirname', args: ['ptr'], ret: 'ptr' },
  'collections::smap_new': { c: 'ruu_std_smap_new', args: [], ret: 'ptr' },
  'collections::smap_len': { c: 'ruu_std_smap_len', args: ['ptr'], ret: 'i64' },
  'collections::smap_set': { c: 'ruu_std_smap_set', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  'collections::smap_get': { c: 'ruu_std_smap_get', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::smap_has': { c: 'ruu_std_smap_has', args: ['ptr', 'ptr'], ret: 'bool' },
  'collections::smap_remove': { c: 'ruu_std_smap_remove', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::smap_keys': { c: 'ruu_std_smap_keys', args: ['ptr'], ret: 'ptr' },
  'collections::smap_values': { c: 'ruu_std_smap_values', args: ['ptr'], ret: 'ptr' },
  'collections::smap_pairs': { c: 'ruu_std_smap_pairs', args: ['ptr'], ret: 'ptr' },
  'collections::smap_merge': { c: 'ruu_std_smap_merge', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::map_new': { c: 'ruu_std_map_new', args: [], ret: 'ptr' },
  'collections::map_len': { c: 'ruu_std_map_len', args: ['ptr'], ret: 'i64' },
  'collections::map_set': { c: 'ruu_std_map_set', args: ['ptr', 'ptr', 'i64'], ret: 'ptr' },
  'collections::map_get': { c: 'ruu_std_map_get', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::map_has': { c: 'ruu_std_map_has', args: ['ptr', 'ptr'], ret: 'bool' },
  'collections::map_remove': { c: 'ruu_std_map_remove', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::map_keys': { c: 'ruu_std_map_keys', args: ['ptr'], ret: 'ptr' },
  'collections::map_values': { c: 'ruu_std_map_values', args: ['ptr'], ret: 'ptr' },
  'collections::map_pairs': { c: 'ruu_std_map_pairs', args: ['ptr'], ret: 'ptr' },
  'collections::map_merge': { c: 'ruu_std_map_merge', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_new': { c: 'ruu_std_set_new', args: [], ret: 'ptr' },
  'collections::set_len': { c: 'ruu_std_set_len', args: ['ptr'], ret: 'i64' },
  'collections::set_add': { c: 'ruu_std_set_add', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_has': { c: 'ruu_std_set_has', args: ['ptr', 'ptr'], ret: 'bool' },
  'collections::set_remove': { c: 'ruu_std_set_remove', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_items': { c: 'ruu_std_set_items', args: ['ptr'], ret: 'ptr' },
  'collections::set_union': { c: 'ruu_std_set_union', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_intersect': { c: 'ruu_std_set_intersect', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_difference': { c: 'ruu_std_set_difference', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::set_is_subset': { c: 'ruu_std_set_is_subset', args: ['ptr', 'ptr'], ret: 'bool' },
  'string::join': { c: 'ruu_std_str_join', args: ['ptr', 'ptr'], ret: 'ptr' },
  'string::repeat': { c: 'ruu_std_str_repeat', args: ['ptr', 'i64'], ret: 'ptr', loc: true },
  'string::reverse': { c: 'ruu_std_str_reverse', args: ['ptr'], ret: 'ptr' },
  'string::find': { c: 'ruu_std_str_find', args: ['ptr', 'ptr'], ret: 'ptr' },
  'string::rfind': { c: 'ruu_std_str_rfind', args: ['ptr', 'ptr'], ret: 'ptr' },
  'string::chars': { c: 'ruu_std_str_chars', args: ['ptr'], ret: 'ptr' },
  'string::split': { c: 'ruu_std_str_split', args: ['ptr', 'ptr'], ret: 'ptr' },
  'string::lines': { c: 'ruu_std_str_lines', args: ['ptr'], ret: 'ptr' },
  'string::slice': { c: 'ruu_std_str_slice', args: ['ptr', 'i64', 'i64'], ret: 'ptr' },
  'string::parse_int': { c: 'ruu_std_str_parse_int', args: ['ptr'], ret: 'ptr' },
  'string::parse_float': { c: 'ruu_std_str_parse_float', args: ['ptr'], ret: 'ptr' },
  'string::compare': { c: 'ruu_std_str_compare', args: ['ptr', 'ptr'], ret: 'i64' },
  'collections::reverse': { c: 'ruu_std_vec_reverse', args: ['ptr'], ret: 'ptr', scalarElems: true },
  'collections::slice': { c: 'ruu_std_vec_slice', args: ['ptr', 'i64', 'i64'], ret: 'ptr', scalarElems: true },
  'collections::concat': { c: 'ruu_std_vec_concat', args: ['ptr', 'ptr'], ret: 'ptr', scalarElems: true },
  'json::parse': { c: 'ruu_std_json_parse', args: ['ptr'], ret: 'ptr' },
  'json::null': { c: 'ruu_std_json_null', args: [], ret: 'ptr' },
  'json::bool': { c: 'ruu_std_json_bool', args: ['bool'], ret: 'ptr' },
  'json::int': { c: 'ruu_std_json_int', args: ['i64'], ret: 'ptr' },
  'json::decimal': { c: 'ruu_std_json_decimal', args: ['ptr'], ret: 'ptr' },
  'json::as_decimal': { c: 'ruu_std_json_as_decimal', args: ['ptr'], ret: 'ptr', loc: true },
  'json::float': { c: 'ruu_std_json_float', args: ['double'], ret: 'ptr', loc: true },
  'json::str': { c: 'ruu_std_json_str', args: ['ptr'], ret: 'ptr' },
  'json::arr': { c: 'ruu_std_json_arr', args: ['ptr'], ret: 'ptr' },
  'json::obj': { c: 'ruu_std_json_obj', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'json::stringify': { c: 'ruu_std_json_stringify', args: ['ptr'], ret: 'ptr' },
  'json::stringify_pretty': { c: 'ruu_std_json_stringify_pretty', args: ['ptr', 'i64'], ret: 'ptr' },
  'json::kind': { c: 'ruu_std_json_kind', args: ['ptr'], ret: 'ptr' },
  'json::is_null': { c: 'ruu_std_json_is_null', args: ['ptr'], ret: 'bool' },
  'json::as_int': { c: 'ruu_std_json_as_int', args: ['ptr'], ret: 'ptr' },
  'json::as_float': { c: 'ruu_std_json_as_float', args: ['ptr'], ret: 'ptr' },
  'json::as_string': { c: 'ruu_std_json_as_string', args: ['ptr'], ret: 'ptr' },
  'json::as_bool': { c: 'ruu_std_json_as_bool', args: ['ptr'], ret: 'ptr' },
  'json::array_len': { c: 'ruu_std_json_array_len', args: ['ptr'], ret: 'ptr' },
  'json::object_len': { c: 'ruu_std_json_object_len', args: ['ptr'], ret: 'ptr' },
  'json::object_keys': { c: 'ruu_std_json_object_keys', args: ['ptr'], ret: 'ptr' },
  'json::get': { c: 'ruu_std_json_get', args: ['ptr', 'ptr'], ret: 'ptr' },
  'json::at': { c: 'ruu_std_json_at', args: ['ptr', 'i64'], ret: 'ptr' },
  'collections::get': { c: 'ruu_std_vec_get', args: ['ptr', 'i64'], ret: 'ptr', scalarElems: true },
  'collections::index_of_int': { c: 'ruu_std_vec_index_of_int', args: ['ptr', 'i64'], ret: 'ptr' },
  'collections::index_of_string': { c: 'ruu_std_vec_index_of_string', args: ['ptr', 'ptr'], ret: 'ptr' },
  'collections::min_int': { c: 'ruu_std_vec_min_int', args: ['ptr'], ret: 'ptr' },
  'collections::max_int': { c: 'ruu_std_vec_max_int', args: ['ptr'], ret: 'ptr' },
  'collections::sort_string': { c: 'ruu_std_vec_sort_string', args: ['ptr'], ret: 'ptr' },
  'collections::unique_string': { c: 'ruu_std_vec_unique_string', args: ['ptr'], ret: 'ptr' },
  'string::to_upper': { c: 'ruu_std_str_to_upper', args: ['ptr'], ret: 'ptr' },
  'string::to_lower': { c: 'ruu_std_str_to_lower', args: ['ptr'], ret: 'ptr' },
  'math::abs_decimal': { c: 'ruu_std_dec_abs', args: ['ptr'], ret: 'ptr' },
  'math::min_decimal': { c: 'ruu_std_dec_min', args: ['ptr', 'ptr'], ret: 'ptr' },
  'math::max_decimal': { c: 'ruu_std_dec_max', args: ['ptr', 'ptr'], ret: 'ptr' },
  'math::decimal_compare': { c: 'ruu_std_dec_compare', args: ['ptr', 'ptr'], ret: 'i64' },
  'math::decimal_mul': { c: 'ruu_std_dec_mul', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'math::rounding_modes': { c: 'ruu_std_math_rounding_modes', args: [], ret: 'ptr' },
  'collections::sort_decimal': { c: 'ruu_std_vec_sort_decimal', args: ['ptr'], ret: 'ptr', scalarElems: true },
  'math::decimal_add': { c: 'ruu_std_dec_add', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'math::decimal_sub': { c: 'ruu_std_dec_sub', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'math::decimal_abs_diff': { c: 'ruu_std_dec_abs_diff', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'math::decimal_format': { c: 'ruu_rt_dec_to_string', args: ['ptr'], ret: 'ptr' },
  'math::round_dec': { c: 'ruu_std_dec_round', args: ['ptr', 'i64', 'ptr'], ret: 'ptr', loc: true },
  'math::decimal_rescale': { c: 'ruu_std_dec_rescale', args: ['ptr', 'i64', 'ptr'], ret: 'ptr', loc: true },
  'math::trunc_dec': { c: 'ruu_std_dec_trunc', args: ['ptr'], ret: 'ptr' },
  'math::decimal_div': { c: 'ruu_std_dec_div', args: ['ptr', 'ptr', 'i64', 'ptr'], ret: 'ptr', loc: true },
  'math::decimal_parse': { c: 'ruu_std_dec_parse', args: ['ptr'], ret: 'ptr', loc: true },
  '$bytes_eq': { c: 'ruu_std_bytes_eq', args: ['ptr', 'ptr'], ret: 'bool' },
  'binary::len': { c: 'ruu_std_bin_len', args: ['ptr'], ret: 'i64' },
  'binary::get': { c: 'ruu_std_bin_get', args: ['ptr', 'i64'], ret: 'ptr' },
  'binary::slice': { c: 'ruu_std_bin_slice', args: ['ptr', 'i64', 'i64'], ret: 'ptr' },
  'binary::concat': { c: 'ruu_std_bin_concat', args: ['ptr', 'ptr'], ret: 'ptr' },
  'binary::repeat': { c: 'ruu_std_bin_repeat', args: ['ptr', 'i64'], ret: 'ptr', loc: true },
  'binary::zero': { c: 'ruu_std_bin_zero', args: ['i64'], ret: 'ptr', loc: true },
  'binary::copy': { c: 'ruu_std_bin_concat0', args: ['ptr'], ret: 'ptr' },
  'binary::from_utf8': { c: 'ruu_std_bin_from_utf8', args: ['ptr'], ret: 'ptr' },
  'binary::to_utf8': { c: 'ruu_std_bin_to_utf8', args: ['ptr'], ret: 'ptr', loc: true },
  'binary::hex_encode': { c: 'ruu_std_bin_hex_encode', args: ['ptr'], ret: 'ptr' },
  'binary::hex_decode': { c: 'ruu_std_bin_hex_decode', args: ['ptr'], ret: 'ptr' },
  'binary::base64_encode': { c: 'ruu_std_bin_b64_encode', args: ['ptr'], ret: 'ptr' },
  'binary::base64_decode': { c: 'ruu_std_bin_b64_decode', args: ['ptr'], ret: 'ptr' },
  'binary::xor': { c: 'ruu_std_bin_xor', args: ['ptr', 'ptr'], ret: 'ptr' },
  'binary::compare': { c: 'ruu_std_bin_compare', args: ['ptr', 'ptr'], ret: 'i64' },
  'binary::equal_ct': { c: 'ruu_std_bin_equal_ct', args: ['ptr', 'ptr'], ret: 'bool' },
  'binary::u8': { c: 'ruu_std_bin_u8', args: ['i64'], ret: 'ptr' },
  'binary::u32_be': { c: 'ruu_std_bin_u32_be', args: ['i64'], ret: 'ptr' },
  'binary::u32_from_be': { c: 'ruu_std_bin_u32_from_be', args: ['ptr'], ret: 'ptr' },
  'binary::u64_be': { c: 'ruu_std_bin_u64_be', args: ['i64'], ret: 'ptr' },
  'binary::u64_from_be': { c: 'ruu_std_bin_u64_from_be', args: ['ptr'], ret: 'ptr' },
  'testing::eq_int': { c: 'ruu_std_testing_eq_int', args: ['i64', 'i64', 'ptr'], ret: 'ptr' },
  'testing::eq_string': { c: 'ruu_std_testing_eq_string', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  'testing::eq_bool': { c: 'ruu_std_testing_eq_bool', args: ['bool', 'bool', 'ptr'], ret: 'ptr' },
  'testing::eq_bytes': { c: 'ruu_std_testing_eq_bytes', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  'testing::eq_decimal': { c: 'ruu_std_testing_eq_decimal', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  '$testing_ok': { c: 'ruu_std_testing_ok', args: [], ret: 'ptr' },
  '$testing_fail': { c: 'ruu_std_testing_fail3', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  '$testing_show_str': { c: 'ruu_std_testing_show_str', args: ['ptr'], ret: 'ptr' },
  '$testing_show_bytes': { c: 'ruu_std_testing_show_bytes', args: ['ptr'], ret: 'ptr' },
  '$testing_show_float': { c: 'ruu_std_testing_show_float', args: ['double'], ret: 'ptr' },
  'testing::check': { c: 'ruu_std_testing_check', args: ['bool', 'ptr'], ret: 'ptr' },
  'testing::fail': { c: 'ruu_std_testing_fail', args: ['ptr'], ret: 'ptr' },
  'testing::describe': { c: 'ruu_std_testing_describe', args: ['ptr'], ret: 'ptr' },
  'testing::passed': { c: 'ruu_std_testing_passed', args: ['ptr'], ret: 'bool' },
  'testing::require': { c: 'ruu_std_testing_require', args: ['ptr', 'ptr'], ret: 'void', loc: true },
  'crypto::from_hex': { c: 'ruu_std_crypto_from_hex', args: ['ptr'], ret: 'ptr', loc: true },
  'crypto::to_hex': { c: 'ruu_std_crypto_to_hex', args: ['ptr'], ret: 'ptr' },
  'crypto::utf8': { c: 'ruu_std_crypto_utf8', args: ['ptr'], ret: 'ptr' },
  'crypto::secret_from_bytes': { c: 'ruu_std_crypto_copy_block', args: ['ptr'], ret: 'ptr' },
  'crypto::secret_copy': { c: 'ruu_std_crypto_secret_copy', args: ['ptr'], ret: 'ptr' },
  'crypto::reveal': { c: 'ruu_std_crypto_reveal', args: ['ptr'], ret: 'ptr' },
  'crypto::secret_len': { c: 'ruu_std_crypto_secret_len', args: ['ptr'], ret: 'i64' },
  'crypto::secret_eq': { c: 'ruu_std_crypto_secret_eq', args: ['ptr', 'ptr'], ret: 'bool' },
  'crypto::sha256': { c: 'ruu_std_crypto_sha256', args: ['ptr'], ret: 'ptr' },
  'crypto::hkdf_sha256': { c: 'ruu_std_crypto_hkdf_sha256', args: ['ptr', 'ptr', 'ptr', 'i64'], ret: 'ptr', loc: true },
  'crypto::ed25519_generate': { c: 'ruu_std_crypto_ed25519_generate', args: [], ret: 'ptr', loc: true },
  'crypto::ed25519_public': { c: 'ruu_std_crypto_ed25519_public', args: ['ptr'], ret: 'ptr', loc: true },
  'crypto::ed25519_sign': { c: 'ruu_std_crypto_ed25519_sign', args: ['ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::ed25519_verify': { c: 'ruu_std_crypto_ed25519_verify', args: ['ptr', 'ptr', 'ptr'], ret: 'bool' },
  'crypto::sha512': { c: 'ruu_std_crypto_sha512', args: ['ptr'], ret: 'ptr' },
  'crypto::hmac_sha256': { c: 'ruu_std_crypto_hmac_sha256', args: ['ptr', 'ptr'], ret: 'ptr' },
  'crypto::aead_seal': { c: 'ruu_std_crypto_aead_seal', args: ['ptr', 'ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::aead_open': { c: 'ruu_std_crypto_aead_open', args: ['ptr', 'ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::aes_gcm_seal': { c: 'ruu_std_crypto_aes_gcm_seal', args: ['ptr', 'ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::aes_gcm_open': { c: 'ruu_std_crypto_aes_gcm_open', args: ['ptr', 'ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::random_bytes': { c: 'ruu_std_crypto_random_bytes', args: ['i64'], ret: 'ptr', loc: true },
  'crypto::random_secret': { c: 'ruu_std_crypto_random_secret', args: ['i64'], ret: 'ptr', loc: true },
  'net::http_get': { c: 'ruu_std_net_http_get', args: ['ptr'], ret: 'ptr' },
  'net::https_get': { c: 'ruu_std_net_https_get', args: ['ptr'], ret: 'ptr' },
  'net::http_post': { c: 'ruu_std_net_http_post', args: ['ptr', 'ptr'], ret: 'ptr' },
  'net::http_get_ms': { c: 'ruu_std_net_http_get_ms', args: ['ptr', 'i64'], ret: 'ptr' },
  'net::https_get_ms': { c: 'ruu_std_net_https_get_ms', args: ['ptr', 'i64'], ret: 'ptr' },
  'net::http_post_ms': { c: 'ruu_std_net_http_post_ms', args: ['ptr', 'ptr', 'i64'], ret: 'ptr' },
  // Internal to compiler/stdruu/http.ruu, not part of the public surface: the raw reply as bytes.
  'net::_fetch_raw': { c: 'ruu_std_net_fetch_raw', args: ['ptr', 'ptr', 'ptr', 'i64'], ret: 'ptr' },
  'net::dns_resolve': { c: 'ruu_std_net_dns_resolve', args: ['ptr'], ret: 'ptr' },
  'net::tcp_connect': { c: 'ruu_std_net_tcp_connect', args: ['ptr', 'i64'], ret: 'ptr' },
  'net::tcp_send': { c: 'ruu_std_net_tcp_send', args: ['i64', 'ptr'], ret: 'ptr' },
  'net::tcp_recv': { c: 'ruu_std_net_tcp_recv', args: ['i64', 'i64'], ret: 'ptr' },
  'net::tcp_close': { c: 'ruu_std_net_tcp_close', args: ['i64'], ret: 'i64' },
  'net::ws_connect': { c: 'ruu_std_net_ws_connect', args: ['ptr'], ret: 'ptr' },
  'net::ws_send_text': { c: 'ruu_std_net_ws_send_text', args: ['i64', 'ptr'], ret: 'ptr' },
  'net::ws_send': { c: 'ruu_std_net_ws_send', args: ['i64', 'ptr'], ret: 'ptr' },
  'net::ws_recv': { c: 'ruu_std_net_ws_recv', args: ['i64'], ret: 'ptr' },
  'net::ws_recv_text': { c: 'ruu_std_net_ws_recv_text', args: ['i64'], ret: 'ptr' },
  'net::ws_close': { c: 'ruu_std_net_ws_close', args: ['i64'], ret: 'i64' },
  'img::decode': { c: 'ruu_std_img_decode', args: ['ptr'], ret: 'i64' },
  'text::font_load': { c: 'ruu_std_text_font_load', args: ['ptr'], ret: 'i64' },
  'text::font_free': { c: 'ruu_std_text_font_free', args: ['i64'], ret: 'i64' },
  'text::font_glyphs': { c: 'rt_font_glyphs', args: ['i64'], ret: 'i64' },
  'text::font_ascent': { c: 'rt_font_ascent', args: ['i64', 'i64'], ret: 'i64' },
  'text::font_descent': { c: 'rt_font_descent', args: ['i64', 'i64'], ret: 'i64' },
  'text::font_height': { c: 'rt_font_height', args: ['i64', 'i64'], ret: 'i64' },
  'text::shape': { c: 'ruu_std_text_shape', args: ['i64', 'i64', 'ptr'], ret: 'i64' },
  'text::run_free': { c: 'ruu_std_text_run_free', args: ['i64'], ret: 'i64' },
  'text::run_len': { c: 'rt_run_len', args: ['i64'], ret: 'i64' },
  'text::run_width': { c: 'rt_run_width', args: ['i64'], ret: 'i64' },
  'text::run_rtl': { c: 'rt_run_rtl', args: ['i64'], ret: 'i64' },
  'text::run_gid': { c: 'rt_run_gid', args: ['i64', 'i64'], ret: 'i64' },
  'text::run_xadv': { c: 'rt_run_xadv', args: ['i64', 'i64'], ret: 'i64' },
  'text::run_xoff': { c: 'rt_run_xoff', args: ['i64', 'i64'], ret: 'i64' },
  'text::run_yoff': { c: 'rt_run_yoff', args: ['i64', 'i64'], ret: 'i64' },
  'text::run_cluster': { c: 'rt_run_cluster', args: ['i64', 'i64'], ret: 'i64' },
  'text::glyph_render': { c: 'ruu_std_text_glyph_render', args: ['i64', 'i64'], ret: 'i64' },
  'text::bm_w': { c: 'rt_bm_w', args: ['i64'], ret: 'i64' },
  'text::bm_h': { c: 'rt_bm_h', args: ['i64'], ret: 'i64' },
  'text::bm_left': { c: 'rt_bm_left', args: ['i64'], ret: 'i64' },
  'text::bm_top': { c: 'rt_bm_top', args: ['i64'], ret: 'i64' },
  'text::bm_px': { c: 'rt_bm_px', args: ['i64', 'i64', 'i64'], ret: 'i64' },
  'text::bm_free': { c: 'ruu_std_text_bm_free', args: ['i64'], ret: 'i64' },
  'img::width': { c: 'ruu_std_img_width', args: ['i64'], ret: 'i64' },
  'img::height': { c: 'ruu_std_img_height', args: ['i64'], ret: 'i64' },
  'img::px': { c: 'ruu_std_img_px', args: ['i64', 'i64', 'i64'], ret: 'i64' },
  'img::free': { c: 'ruu_std_img_free', args: ['i64'], ret: 'i64' },
  'img::blit': { c: 'ruu_std_img_blit', args: ['i64', 'i64', 'i64', 'i64', 'i64'], ret: 'i64' },
  'img::blit_rect': { c: 'ruu_std_img_blit_rect', args: ['ptr', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64'], ret: 'i64' },
  'img::blit_rect_scaled': { c: 'ruu_std_img_blit_rect_scaled', args: ['ptr', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64', 'i64'], ret: 'i64' },
  'sql::open': { c: 'ruu_std_sql_open', args: ['ptr'], ret: 'ptr' },
  'sql::close': { c: 'ruu_std_sql_close', args: ['i64'], ret: 'i64' },
  'sql::exec': { c: 'ruu_std_sql_exec', args: ['i64', 'ptr'], ret: 'ptr' },
  'sql::prepare': { c: 'ruu_std_sql_prepare', args: ['i64', 'ptr'], ret: 'ptr' },
  'sql::bind_text': { c: 'ruu_std_sql_bind_text', args: ['i64', 'i64', 'ptr'], ret: 'i64' },
  'sql::bind_int': { c: 'ruu_std_sql_bind_int', args: ['i64', 'i64', 'i64'], ret: 'i64' },
  'sql::bind_float': { c: 'ruu_std_sql_bind_float', args: ['i64', 'i64', 'double'], ret: 'i64' },
  'sql::bind_null': { c: 'ruu_std_sql_bind_null', args: ['i64', 'i64'], ret: 'i64' },
  'sql::bind_bytes': { c: 'ruu_std_sql_bind_bytes', args: ['i64', 'i64', 'ptr'], ret: 'i64' },
  'sql::step': { c: 'ruu_std_sql_step', args: ['i64'], ret: 'i64' },
  'sql::reset': { c: 'ruu_std_sql_reset', args: ['i64'], ret: 'i64' },
  'sql::clear_bindings': { c: 'ruu_std_sql_clear_bindings', args: ['i64'], ret: 'i64' },
  'sql::column_count': { c: 'ruu_std_sql_column_count', args: ['i64'], ret: 'i64' },
  'sql::column_name': { c: 'ruu_std_sql_column_name', args: ['i64', 'i64'], ret: 'ptr' },
  'sql::column_type': { c: 'ruu_std_sql_column_type', args: ['i64', 'i64'], ret: 'i64' },
  'sql::column_int': { c: 'ruu_std_sql_column_int', args: ['i64', 'i64'], ret: 'i64' },
  'sql::column_float': { c: 'ruu_std_sql_column_float', args: ['i64', 'i64'], ret: 'double' },
  'sql::column_text': { c: 'ruu_std_sql_column_text', args: ['i64', 'i64'], ret: 'ptr' },
  'sql::column_bytes': { c: 'ruu_std_sql_column_bytes', args: ['i64', 'i64'], ret: 'ptr' },
  'sql::finalize': { c: 'ruu_std_sql_finalize', args: ['i64'], ret: 'i64' },
  'sql::errmsg': { c: 'ruu_std_sql_errmsg', args: ['i64'], ret: 'ptr' },
  'sql::changes': { c: 'ruu_std_sql_changes', args: ['i64'], ret: 'ptr' },
  'sql::last_insert_id': { c: 'ruu_std_sql_last_insert_id', args: ['i64'], ret: 'ptr' },
  'sql::libversion': { c: 'ruu_std_sql_libversion', args: [], ret: 'ptr' },
  'crypto::prove': { c: 'ruu_std_crypto_prove', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr', loc: true },
  'crypto::verify_proof': { c: 'ruu_std_crypto_verify_proof', args: ['ptr', 'ptr', 'ptr'], ret: 'ptr' },
  'crypto::verified_payload': { c: 'ruu_std_crypto_verified_payload', args: ['ptr'], ret: 'ptr' },
  'crypto::proof_to_bytes': { c: 'ruu_std_crypto_proof_to_bytes', args: ['ptr'], ret: 'ptr' },
  'crypto::proof_from_bytes': { c: 'ruu_std_crypto_proof_from_bytes', args: ['ptr'], ret: 'ptr' },
  'crypto::secure_id': { c: 'ruu_std_crypto_secure_id', args: [], ret: 'ptr' },
  'crypto::secure_id_parse': { c: 'ruu_std_crypto_secure_id_parse', args: ['ptr'], ret: 'ptr' },
  'crypto::sha3_256': { c: 'ruu_std_crypto_sha3_256', args: ['ptr'], ret: 'ptr' },
  'crypto::blake2b': { c: 'ruu_std_crypto_blake2b', args: ['ptr'], ret: 'ptr' },
  'crypto::argon2id': { c: 'ruu_std_crypto_argon2id', args: ['ptr', 'ptr', 'i64', 'i64', 'i64', 'i64'], ret: 'ptr', loc: true },
  'string::is_alphabetic': { c: 'ruu_std_str_is_alphabetic', args: ['ptr'], ret: 'bool' },
  'string::is_digit': { c: 'ruu_std_str_is_digit', args: ['ptr'], ret: 'bool' },
  'string::is_ascii': { c: 'ruu_std_str_is_ascii', args: ['ptr'], ret: 'bool' },
  'string::is_valid_identifier': { c: 'ruu_std_str_is_ident', args: ['ptr'], ret: 'bool' },
  'string::is_numeric_text': { c: 'ruu_std_str_is_numtext', args: ['ptr'], ret: 'bool' },
  'string::has_control_chars': { c: 'ruu_std_str_has_ctl', args: ['ptr'], ret: 'bool' },
  'string::max_len_ok': { c: 'ruu_std_str_max_len_ok', args: ['ptr', 'i64'], ret: 'bool', loc: true },
  'string::is_alphanumeric': { c: 'ruu_std_str_is_alphanumeric', args: ['ptr'], ret: 'bool' },
  'string::is_whitespace': { c: 'ruu_std_str_is_whitespace', args: ['ptr'], ret: 'bool' },
  'string::is_uppercase': { c: 'ruu_std_str_is_uppercase', args: ['ptr'], ret: 'bool' },
  'string::is_lowercase': { c: 'ruu_std_str_is_lowercase', args: ['ptr'], ret: 'bool' },
  'string::is_punctuation': { c: 'ruu_std_str_is_punctuation', args: ['ptr'], ret: 'bool' },
  'wasm::fb_init': { c: 'ruu_std_wasm_fb_init', args: ['i64', 'i64'], ret: 'void', loc: true },
  'wasm::fb_width': { c: 'ruu_std_wasm_fb_width', args: [], ret: 'i64' },
  'wasm::fb_height': { c: 'ruu_std_wasm_fb_height', args: [], ret: 'i64' },
  'wasm::fb_ptr': { c: 'ruu_std_wasm_fb_ptr', args: [], ret: 'i64' },
  'wasm::fb_set': { c: 'ruu_std_wasm_fb_set', args: ['i64', 'i64', 'i64'], ret: 'void', loc: true },
  'wasm::fb_get': { c: 'ruu_std_wasm_fb_get', args: ['i64', 'i64'], ret: 'i64', loc: true },
  'wasm::fb_fill': { c: 'ruu_std_wasm_fb_fill', args: ['i64'], ret: 'void', loc: true },
  'wasm::fb_rect': { c: 'ruu_std_wasm_fb_rect', args: ['i64', 'i64', 'i64', 'i64', 'i64'], ret: 'void', loc: true },
  'wasm::fb_blend': { c: 'ruu_std_wasm_fb_blend', args: ['i64', 'i64', 'i64'], ret: 'void', loc: true },
  'wasm::fb_hash': { c: 'ruu_std_wasm_fb_hash', args: [], ret: 'i64', loc: true },
  'wasm::state_i': { c: 'ruu_std_wasm_state_i', args: ['i64'], ret: 'i64', loc: true },
  'wasm::state_set_i': { c: 'ruu_std_wasm_state_set_i', args: ['i64', 'i64'], ret: 'void', loc: true },
  'wasm::state_f': { c: 'ruu_std_wasm_state_f', args: ['i64'], ret: 'double', loc: true },
  'wasm::state_set_f': { c: 'ruu_std_wasm_state_set_f', args: ['i64', 'double'], ret: 'void', loc: true },
  'wasm::arr_new': { c: 'ruu_std_wasm_arr_new', args: ['i64'], ret: 'i64', loc: true },
  'wasm::arr_len': { c: 'ruu_std_wasm_arr_len', args: ['i64'], ret: 'i64', loc: true },
  'wasm::arr_get': { c: 'ruu_std_wasm_arr_get', args: ['i64', 'i64'], ret: 'i64', loc: true },
  'wasm::arr_set': { c: 'ruu_std_wasm_arr_set', args: ['i64', 'i64', 'i64'], ret: 'void', loc: true },
  'os::args': { c: 'ruu_std_os_args', args: [], ret: 'ptr', loc: true },
  'os::env': { c: 'ruu_std_os_env', args: ['ptr'], ret: 'ptr', loc: true },
  'os::exit': { c: 'ruu_std_os_exit', args: ['i64'], ret: 'void' },
  'os::sleep': { c: 'ruu_std_os_sleep', args: ['i64'], ret: 'void' },
  'os::platform': { c: 'ruu_std_os_platform', args: [], ret: 'ptr' },
  'process::run': { c: 'ruu_std_process_run', args: ['ptr'], ret: 'ptr', loc: true },
  'process::spawn': { c: 'ruu_std_process_spawn', args: ['ptr'], ret: 'ptr', loc: true },
  'ffi::open': { c: 'ruu_std_ffi_open', args: ['ptr'], ret: 'ptr' },
  'ffi::sym': { c: 'ruu_std_ffi_sym', args: ['i64', 'ptr'], ret: 'ptr' },
  'ffi::close': { c: 'ruu_std_ffi_close', args: ['i64'], ret: 'ptr' },
  'ffi::call_i64': { c: 'ruu_std_ffi_call_i64', args: ['i64', 'ptr'], ret: 'ptr' },
  'ffi::call_f64': { c: 'ruu_std_ffi_call_f64', args: ['i64', 'ptr'], ret: 'ptr' },
  'io::print': { c: 'ruu_std_io_print', args: ['ptr'], ret: 'void' },
  'io::print_line': { c: 'ruu_std_io_print_line', args: ['ptr'], ret: 'void' },
  'io::flush': { c: 'ruu_std_io_flush', args: [], ret: 'void' },
  'io::eprint': { c: 'ruu_std_io_eprint', args: ['ptr'], ret: 'void' },
  'io::eprint_line': { c: 'ruu_std_io_eprint_line', args: ['ptr'], ret: 'void' },
  'io::read_line': { c: 'ruu_std_io_read_line', args: [], ret: 'ptr', loc: true },
  'io::read_all': { c: 'ruu_std_io_read_all', args: [], ret: 'ptr', loc: true },
  'time::now_millis': { c: 'ruu_std_time_now_millis', args: [], ret: 'i64' },
  'time::now_unix': { c: 'ruu_std_time_now_unix', args: [], ret: 'i64' },
  'time::format_iso': { c: 'ruu_std_time_format_iso', args: ['i64'], ret: 'ptr', loc: true },
  'time::parse_iso': { c: 'ruu_std_time_parse_iso', args: ['ptr'], ret: 'ptr' },
  'time::format_date': { c: 'ruu_std_time_format_date', args: ['i64'], ret: 'ptr', loc: true },
  'time::format_time': { c: 'ruu_std_time_format_time', args: ['i64'], ret: 'ptr', loc: true },
  'time::format_month_name': { c: 'ruu_std_time_format_month_name', args: ['i64'], ret: 'ptr', loc: true },
  'time::weekday': { c: 'ruu_std_time_weekday', args: ['i64'], ret: 'ptr', loc: true },
  'time::diff_millis': { c: 'ruu_std_time_diff_millis', args: ['i64', 'i64'], ret: 'i64', loc: true },
  'time::add_millis': { c: 'ruu_std_time_add_millis', args: ['i64', 'i64'], ret: 'ptr' },
  'time::days_between': { c: 'ruu_std_time_days_between', args: ['i64', 'i64'], ret: 'i64', loc: true },
  'time::is_leap_year': { c: 'ruu_std_time_is_leap_year', args: ['i64'], ret: 'bool', loc: true },
  'time::days_in_month': { c: 'ruu_std_time_days_in_month', args: ['i64', 'i64'], ret: 'ptr' },
  'string::contains': { c: 'ruu_std_str_contains', args: ['ptr', 'ptr'], ret: 'bool' },
  'string::starts_with': { c: 'ruu_std_str_starts_with', args: ['ptr', 'ptr'], ret: 'bool' },
  'string::ends_with': { c: 'ruu_std_str_ends_with', args: ['ptr', 'ptr'], ret: 'bool' },
  'string::is_empty': { c: 'ruu_std_str_is_empty', args: ['ptr'], ret: 'bool' },
  'string::char_len': { c: 'ruu_rt_len', args: ['ptr'], ret: 'i64' },
  'string::byte_len': { c: 'ruu_std_str_byte_len', args: ['ptr'], ret: 'i64' },
  'string::count': { c: 'ruu_std_str_count', args: ['ptr', 'ptr'], ret: 'i64' },
  'string::trim': { c: 'ruu_std_str_trim', args: ['ptr'], ret: 'ptr' },
  'string::trim_matches': { c: 'ruu_std_str_trim_matches', args: ['ptr', 'ptr'], ret: 'ptr' },
  'string::insert': { c: 'ruu_std_str_insert', args: ['ptr', 'i64', 'ptr'], ret: 'ptr' },
  'string::remove': { c: 'ruu_std_str_remove', args: ['ptr', 'i64', 'i64'], ret: 'ptr' },
  'string::split_whitespace': { c: 'ruu_std_str_split_whitespace', args: ['ptr'], ret: 'ptr' },
  'string::trim_start': { c: 'ruu_std_str_trim_start', args: ['ptr'], ret: 'ptr' },
  'string::trim_end': { c: 'ruu_std_str_trim_end', args: ['ptr'], ret: 'ptr' },

  // ---- float, path and rand (added after 0.7.0) ----
  'float::pi': { c: 'ruu_std_float_pi', args: [], ret: 'double' },
  'float::e': { c: 'ruu_std_float_e', args: [], ret: 'double' },
  'float::epsilon': { c: 'ruu_std_float_epsilon', args: [], ret: 'double' },
  'float::max_value': { c: 'ruu_std_float_max_value', args: [], ret: 'double' },
  'float::min_positive': { c: 'ruu_std_float_min_positive', args: [], ret: 'double' },
  'float::infinity': { c: 'ruu_std_float_infinity', args: [], ret: 'double' },
  'float::nan': { c: 'ruu_std_float_nan', args: [], ret: 'double' },
  'float::is_nan': { c: 'ruu_std_float_is_nan', args: ['double'], ret: 'bool' },
  'float::is_finite': { c: 'ruu_std_float_is_finite', args: ['double'], ret: 'bool' },
  'float::is_infinite': { c: 'ruu_std_float_is_infinite', args: ['double'], ret: 'bool' },
  'float::sign': { c: 'ruu_std_float_sign', args: ['double'], ret: 'double' },
  'float::abs': { c: 'ruu_std_float_abs', args: ['double'], ret: 'double' },
  'float::floor': { c: 'ruu_std_float_floor', args: ['double'], ret: 'double' },
  'float::ceil': { c: 'ruu_std_float_ceil', args: ['double'], ret: 'double' },
  'float::trunc': { c: 'ruu_std_float_trunc', args: ['double'], ret: 'double' },
  'float::round': { c: 'ruu_std_float_round', args: ['double'], ret: 'double' },
  'float::round_half_even': { c: 'ruu_std_float_round_half_even', args: ['double'], ret: 'double' },
  'float::fract': { c: 'ruu_std_float_fract', args: ['double'], ret: 'double' },
  'float::sqrt': { c: 'ruu_std_float_sqrt', args: ['double'], ret: 'double' },
  'float::lerp': { c: 'ruu_std_float_lerp', args: ['double', 'double', 'double'], ret: 'double' },
  'float::clamp': { c: 'ruu_std_float_clamp', args: ['double', 'double', 'double'], ret: 'double' },
  'path::separator': { c: 'ruu_std_path_separator', args: [], ret: 'ptr' },
  'path::is_absolute': { c: 'ruu_std_path_is_absolute', args: ['ptr'], ret: 'bool' },
  'path::normalize': { c: 'ruu_std_path_normalize', args: ['ptr'], ret: 'ptr' },
  'path::file_name': { c: 'ruu_std_path_file_name', args: ['ptr'], ret: 'ptr' },
  'path::extension': { c: 'ruu_std_path_extension', args: ['ptr'], ret: 'ptr' },
  'path::stem': { c: 'ruu_std_path_stem', args: ['ptr'], ret: 'ptr' },
  'path::parent': { c: 'ruu_std_path_parent', args: ['ptr'], ret: 'ptr' },
  'path::with_extension': { c: 'ruu_std_path_with_extension', args: ['ptr', 'ptr'], ret: 'ptr' },
  'path::components': { c: 'ruu_std_path_components', args: ['ptr'], ret: 'ptr' },
  'rand::seed': { c: 'ruu_std_rand_seed', args: ['i64'], ret: 'void' },
  'rand::int_in': { c: 'ruu_std_rand_int_in', args: ['i64', 'i64'], ret: 'ptr' },
  'rand::pick': { c: 'ruu_std_rand_pick', args: ['i64'], ret: 'ptr' },
  'rand::float01': { c: 'ruu_std_rand_float01', args: [], ret: 'double' },
  'rand::bool': { c: 'ruu_std_rand_bool', args: [], ret: 'bool' },
  'rand::shuffle_int': { c: 'ruu_std_rand_shuffle_int', args: ['ptr'], ret: 'ptr' },
};
const stdNativeDecl = (n) => `declare ${n.ret === 'bool' ? 'i32' : n.ret} @${n.c}(${[...n.args.map((a) => (a === 'bool' ? 'i32' : a)), ...(n.loc ? ['ptr', 'i32', 'i32'] : [])].join(', ')})`;

const isVecTy = (t) => !!t && t.k === 'named' && parseInstanceName(t.name).base === 'Vec';

export default {
  id: 'llvm',
  target: 'a native executable for this machine, through LLVM IR and zig cc',
  status: 'works',
  summary: 'Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.',
  coverage: [
    'functions and calls (recursion included), literal const bindings, generic instances (monomorphised upstream)',
    'let/var, tuple destructuring, assignment and compound assignment, if/else as statement or expression, while, loop, for over a range or a fixed array, break, continue, return',
    "integers up to 128 bits with the interpreter's checked semantics, bool, string, unit",
    'float32 and float64 as IEEE-754 doubles with the interpreter\'s semantics, Vec through its native methods',
    'structs by value (with invariants enforced on build and field write), enums with payloads and match, tuples, fixed arrays with bounds-checked indexing',
    'exact decimals and money (128-bit unscaled), including div_round with every rounding mode',
    'string concatenation and comparison, the print, to_string and len builtins, assert and verify',
  ],
  rejects: [
    'a Vec or fixed array of int128, a closure capture of a 128-bit local, and mixed 128-bit and 64-bit operators',
    'trait objects by value, comparing trait objects, a generic function as a value',
    'Result of a user enum; fs, random and os::exit natives on the Windows and Android targets',
  ],
  executable: true,
  native: true,

  available() {
    const zig = findZig();
    if (!zig) {
      // A RUU_ZIG that points at nothing is the common case on Termux, and the generic advice
      // reads as advice the user already took, so say what the variable holds and that no zig ran there.
      const want = process.env.RUU_ZIG;
      if (want) return { ok: false, reason: `RUU_ZIG is set to '${want}', and no zig ran there: fix that path, put zig on the PATH, or see docs/BACKENDS.md for the download` };
      return { ok: false, reason: 'zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)' };
    }
    // zig's C API and flags move every release, so the toolchain is pinned: say which one this
    // build wants and which one it found, rather than letting zig cc fail with its own output.
    const v = zigVersionOf(zig);
    const mm = zigMajorMinor(v);
    if (mm && mm !== ZIG_REQUIRED) {
      return { ok: false, reason: `zig ${v} at ${zig} is not the toolchain this backend is built against: it needs zig ${ZIG_REQUIRED}.x, found ${v} (docs/BACKENDS.md has the download)` };
    }
    return { ok: true };
  },

  // emit() runs the whole pipeline because assembling and linking are part of producing
  // the artifact: program.ll and program.o are intermediate files, program is the
  // binary. All three come back for `ruu build` to write; the binary carries a mode so
  // the CLI can mark it executable.
  emit(unit, opts = {}) {
    const zig = findZig();
    if (!zig) throw new UnsupportedByBackend('llvm', null, 'zig cc toolchain not found on this machine');
    const target = resolveTarget(opts.target);
    opts = { ...opts, srcDir: opts.srcDir ?? sourceDirOf(unit.program) };
    const gen = new Generator(unit.env, { android: !!target && target.kind === 'android' });
    const ll = gen.program(unit.program);
    opts = { ...opts, cExterns: gen.cExterns, link: (opts.link ?? []).map((l) => resolvePath(l)) };
    for (const l of opts.link) if (!existsSync(l)) throw new UnsupportedByBackend('llvm', null, `--link library not found: ${l}`);
    if (opts.link.length && !gen.cExterns.length) throw new UnsupportedByBackend('llvm', null, '--link was given but the program declares no extern "C" function to use it');
    let prof;
    try { prof = profile(opts.mode, { lto: !!opts.lto, arch: target ? ({ 'aarch64-linux': 'aarch64', 'aarch64-linux-android': 'aarch64', 'aarch64-macos': 'aarch64', 'armv7-linux': 'arm', 'x86_64-linux-android': 'x86_64' }[target.name] ?? 'x86_64') : 'x86_64' }); } catch (e) {
      if (e instanceof ModeError) throw new UnsupportedByBackend('llvm', null, e.message);
      throw e;
    }

// Diagnostic only, off unless RUU_SITE_INSTR is set: give every emitted call to @ruu_rt_alloc its
// own counter, bumped just before the call, and print the totals from a global destructor. It
// answers "which allocation site runs four million times" from the IR itself, with no symbol
// table, no sampler and no change to the runtime ABI - so it needs no android or wasm branch.
const SITES_RT_C = String.raw`
// Diagnostic only (RUU_SITE_INSTR): live blocks per emitted allocation site. Nothing allocates
// through here; the instrumented IR calls note() with the block a site just returned and drop()
// before every free, so the exit dump is the survivor count per site - the number a sampler
// cannot give, because a sample cannot tell an allocation that is later freed from one that is not.
#include <stdio.h>
#include <stdlib.h>
#define RUUS_CAP (1u<<21)
#define RUUS_SITES 8192
static struct { void *p; int id; } ruus_tab[RUUS_CAP];
static unsigned long long ruus_cnt[RUUS_SITES], ruus_live[RUUS_SITES];
void ruu_site_drop(void *p);
void ruu_site_note(void *p, long long id) {
  if (!p || id < 0 || id >= RUUS_SITES) return;
  ruus_cnt[id]++;
  unsigned h = ((unsigned long)p >> 4) & (RUUS_CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (RUUS_CAP - 1);
    if (ruus_tab[j].p == p) return;
    if (!ruus_tab[j].p) { ruus_tab[j].p = p; ruus_tab[j].id = (int)id; return; }
  }
}
// The runtime frees blocks inside its own C (a Vec that grows frees its old buffer), so the IR
// alone cannot see every free. free() is defined here to drop the block first: the executable's
// symbol wins for every object in the link, so the runtime's own frees are counted too.
extern void __real_free(void *);
extern void *__real_realloc(void *, unsigned long);
void __wrap_free(void *p) { ruu_site_drop(p); __real_free(p); }
void *__wrap_realloc(void *p, unsigned long n) { ruu_site_drop(p); return __real_realloc(p, n); }

void ruu_site_drop(void *p) {
  if (!p) return;
  unsigned h = ((unsigned long)p >> 4) & (RUUS_CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (RUUS_CAP - 1);
    if (ruus_tab[j].p == p) { ruus_tab[j].p = 0; return; }
    if (!ruus_tab[j].p) return;
  }
}
__attribute__((destructor)) static void ruu_site_report(void) {
  for (unsigned i = 0; i < RUUS_CAP; i++) if (ruus_tab[i].p) ruus_live[ruus_tab[i].id]++;
  for (int i = 0; i < RUUS_SITES; i++)
    if (ruus_cnt[i] || ruus_live[i]) fprintf(stderr, "SITELIVE %d total=%llu live=%llu\n", i, ruus_cnt[i], ruus_live[i]);
}
`;

function instrumentSites(ll) {
  // Every runtime entry point that hands back a heap block, not just the raw allocator: a Vec
  // buffer comes from vec_from, vec_new, concat and append_local, and those are exactly the
  // per-frame buffers this tool exists to find.
  const ALLOCATORS = ['ruu_rt_alloc', 'ruu_rt_vec_new', 'ruu_rt_vec_from', 'ruu_rt_vec_with_cap',
    'ruu_rt_concat', 'ruu_rt_append_local', 'ruu_rt_vec_push_slot', 'ruu_rt_dyn_box', 'ruu_rt_string_from'];
  const re = new RegExp(`call ptr @(${ALLOCATORS.join('|')})\\(`);
  let n = 0;
  for (const line of ll.split('\n')) if (!/^declare/.test(line) && re.test(line)) n++;
  const gep = (id) => `getelementptr ([${n} x i64], ptr @ruu_site_counts, i64 0, i64 ${id})`;
  const out = [];
  let id = 0;
  for (const line of ll.split('\n')) {
    const m = /^\s*(%[-\w.$]+) = call ptr @(?:\w+)\(/.exec(line);
    if (!/^declare/.test(line) && re.test(line)) {
      out.push(`  %ruu_site_pre${id} = load i64, ptr ${gep(id)}`);
      out.push(`  %ruu_site_inc${id} = add i64 %ruu_site_pre${id}, 1`);
      out.push(`  store i64 %ruu_site_inc${id}, ptr ${gep(id)}`);
      out.push(line);
      if (m) out.push(`  call void @ruu_site_note(ptr ${m[1]}, i64 ${id})`);
      id++;
      continue;
    }
    const f = /call void @ruu_rt_free\(ptr (%[-\w.$]+)\)/.exec(line);
    if (f && !/^declare/.test(line)) out.push(`  call void @ruu_site_drop(ptr ${f[1]})`);
    out.push(line);
  }
  const dump = [];
  for (let i = 0; i < n; i++) {
    dump.push(`  %ruu_site_v${i} = load i64, ptr ${gep(i)}`);
    dump.push(`  %ruu_site_p${i} = call i32 (ptr, ...) @printf(ptr @.ruu_site_fmt, i64 ${i}, i64 %ruu_site_v${i})`);
  }
  return out.join('\n') + `
@ruu_site_counts = internal global [${n} x i64] zeroinitializer
@.ruu_site_fmt = private unnamed_addr constant [13 x i8] c"S %lld %lld\\0A\\00"
declare i32 @printf(ptr, ...)
declare void @ruu_site_note(ptr, i64)
declare void @ruu_site_drop(ptr)
define internal void @ruu_dump_sites() {
${dump.join('\n')}
  ret void
}
@llvm.global_dtors = appending global [1 x { i32, ptr, ptr }] [{ i32, ptr, ptr } { i32 65535, ptr @ruu_dump_sites, ptr null }]
`;
}

// The runtime C is one translation unit with two worlds: a hand-declared freestanding branch for
// Android, which has no <time.h>, no <stdio.h> and no bionic header of any kind, and an #else that
// includes the real ones. A name only a host header provides compiles on the host and fails on the
// phone, and until this check existed the Android build was the only thing that ever saw that class
// (time_t in os::sleep, which no header declares there). So every host build compiles the same
// runtime in the Android configuration, with no system headers and no output: a name the
// freestanding branch does not declare is a host-side failure, where it costs one small compile.
function auditFreestandingRun(zig, rt, dir) {
  const src = join(dir, 'ruu_rt.freestanding.c');
  writeFileSync(src, rt);
  // Two configurations, because they see different declarations: a plain Android app, and
  // --android-gfx, whose GLES2 block declares its own entry points on top of the bionic ones.
  let n = 0;
  for (const defs of [['-DRUU_ANDROID'], ['-DRUU_ANDROID', '-DRUU_GFX']]) {
    // A throwaway object, not -fsyntax-only: zig's syntax-only mode still insists on providing a
    // libc for an Android target it has none of, while a plain -c compile with -ffreestanding
    // needs none and is the same translation unit.
    try {
      execFileSync(zig, ['cc', '-target', 'aarch64-linux-android', '-Wno-override-module', '-ffreestanding', ...ANDROID_RUNTIME_INCLUDES, ...RUNTIME_FATAL_WARNINGS, ...defs, '-c', src, '-o', join(dir, 'ruu_rt.freestanding' + n++ + '.o')], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      const err = String(e.stderr ?? e.message).split('\n').filter((l) => l.trim()).slice(0, 12).join('\n');
      throw new Error('the runtime C does not compile in the Android (freestanding) configuration ' + defs.join(' ') + ':\n' + err +
        '\nThat is the translation unit the phone compiles, with no system headers: a type or function the RUU_ANDROID block does not declare does not exist there. Declare it in that block, or stop using it, rather than relying on a header the host happens to include.');
    }
  }
}
// The audit compiles the runtime twice for Android on every build - 4.5 s of a 4.8 s warm build,
// which after the runtime object cache is almost all of what is left. It is a pure function of its
// inputs, so its verdict is kept under the same key function the runtime object uses.
//
// In the key: the emitted runtime source, the contents of every -I root the audit reads, the zig
// version, the target triple, both define sets, and this file's own audit code (the runner's
// source text), so editing the audit invalidates it. Not in the key: the working directory, the
// object paths it writes, and the clock.
//
// Only a pass is recorded. A failure is never cached: it re-runs on the next build and throws
// again, because a cached failure would turn a fixed runtime into a build that keeps refusing.
const AUDIT_CACHE_CAP = 4;
function auditCacheEvict(dir) {
  let names;
  try { names = readdirSync(dir).filter((x) => x.endsWith('.json')); } catch { return; }
  if (names.length <= AUDIT_CACHE_CAP) return;
  let over = names.length - AUDIT_CACHE_CAP;
  const aged = names.map((x) => { const p = join(dir, x); let t = 0; try { t = statSync(p).mtimeMs; } catch { t = 0; } return { p, t }; }).sort((a, b) => a.t - b.t);
  for (const v of aged) { if (over <= 0) break; try { rmSync(v.p, { force: true }); } catch {} over--; }
}
function auditFreestanding(zig, rt, dir) {
  let ver = 'unknown';
  try { ver = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(); } catch {}
  const srcDigest = createHash('sha256').update(Buffer.from(rt, 'utf8')).digest('hex');
  const base = join(homedir(), '.cache', 'ruu', 'rt');
  mkdirSync(base, { recursive: true });
  const hdr = headerDigest(includeRoots(ANDROID_RUNTIME_INCLUDES), join(base, 'headers.json'));
  const code = createHash('sha256').update(String(auditFreestandingRun)).digest('hex');
  const key = rtCacheKeyOf(ver, ['audit', 'aarch64-linux-android', '-DRUU_ANDROID', '-DRUU_ANDROID -DRUU_GFX', ...ANDROID_RUNTIME_INCLUDES, code], srcDigest, hdr.digest);
  const cacheDir = join(base, 'audit');
  const verdict = join(cacheDir, `${key}.json`);
  if (existsSync(verdict)) {
    let v = null;
    try { v = JSON.parse(readFileSync(verdict, 'utf8')); } catch {}
    // A hit has to be the same answer, not the same key: the recorded verdict is checked against
    // the source, header and zig inputs it was produced from.
    if (v && v.ok === true && v.zig === ver && v.src === srcDigest.slice(0, 16) && v.headers === hdr.digest.slice(0, 16)) return;
  }
  auditFreestandingRun(zig, rt, dir);
  mkdirSync(cacheDir, { recursive: true });
  atomicWrite(verdict, JSON.stringify({ ok: true, zig: ver, src: srcDigest.slice(0, 16), headers: hdr.digest.slice(0, 16), files: hdr.count, at: new Date().toISOString() }) + '\n');
  auditCacheEvict(cacheDir);
}

    if (target) { requireVendor(ll, opts, target); return crossEmit(zig, ll, target, opts, prof); }
    requireVendor(ll, opts, null);
    const dir = mkdtempSync(join(tmpdir(), 'ruu-llvm-'));
    try {
      const instrSites = !!process.env.RUU_SITE_INSTR;
      writeFileSync(join(dir, 'program.ll'), (instrSites ? instrumentSites(ll) : ll) + fsRootGlobals(opts));
      if (instrSites) writeFileSync(join(dir, 'ruu_sites.c'), SITES_RT_C);
      const rtC = fsDefines(opts) + netDefines(opts, ll) + capDefines(opts) + vendorDefines(null) + RUU_RT_C;
      const rtSrc = Buffer.from(rtC, 'utf8');
      auditFreestanding(zig, rtC, dir);
      const run = (args) => {
        try { execFileSync(zig, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
          const le = linkError(e, opts, null);
          if (le !== e) throw le;
          // Say how the compiler died, not just what it last printed: a kill (the OOM killer
          // or a signal) leaves only whatever warning came before it, and reporting that
          // warning as the reason sends the reader after the wrong thing.
          const tail = String(e.stderr ?? '').split('\n').slice(0, 8).join('\n').trim();
          const how = e.signal
            ? `zig cc was killed by ${e.signal}`
            : e.status === 137
              ? 'zig cc was killed (exit 137, the out-of-memory killer)'
              : `zig cc exited ${e.status}`;
          throw new UnsupportedByBackend('llvm', null, `building with --mode=${prof.mode}${prof.lto ? ' --lto' : ''} failed: ${how}${tail ? `; last output:\n${tail}` : ' with no output'}`);
        }
      };
      run(['cc', ...prof.irFlags, '-c', 'program.ll', '-o', 'program.o']);
      const sqlLibs = sqliteLink(null, ll);
      // The C glue compiles only when the archive links: ruu_rt.o is one object, so its
      // sqlite3_* references would be undefined in a program that never calls sql::.
      const rtDir = rtCacheDir(zig, ['cc', prof.optFlag, ...prof.cflags, ...RUNTIME_INCLUDES, ...(sqlLibs.length ? ['-DRUU_SQLITE'] : []), '-c', '<rt>/ruu_rt.c', '-o', '<rt>/ruu_rt.o'], rtSrc, includeRoots(RUNTIME_INCLUDE_ROOTS));
      const rtObj = join(rtDir, 'ruu_rt.o');
      const rtTmp = join(rtDir, `ruu_rt.${process.pid}.o`);
      run(['cc', prof.optFlag, ...prof.cflags, ...RUNTIME_INCLUDES, ...(sqlLibs.length ? ['-DRUU_SQLITE'] : []), '-c', join(rtDir, 'ruu_rt.c'), '-o', rtTmp]);
      renameSync(rtTmp, rtObj);
      if (instrSites) run(['cc', prof.optFlag, ...prof.cflags, '-c', 'ruu_sites.c', '-o', 'ruu_sites.o']);
      const textLibs = textLink(null);
      run([textLibs.length ? 'c++' : 'cc', ...prof.pie, ...prof.ldflags, 'program.o', rtObj, ...(instrSites ? ['ruu_sites.o', '-Wl,--wrap=free', '-Wl,--wrap=realloc'] : []), ...opts.link, ...bearsslLink(opts, null, ll), ...stbLink(null), ...textLibs, ...sqlLibs, '-o', 'program']);
      return {
        backend: this.id,
        files: [
          { path: 'program.ll', contents: ll },
          { path: 'program.o', contents: readFileSync(join(dir, 'program.o')) },
          { path: 'program', contents: readFileSync(join(dir, 'program')), mode: 0o755 },
        ],
        entry: 'program',
        native: true,
        note: 'program is a native executable for this machine; program.ll is the LLVM IR it was built from' + linkNote(opts),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

// ---- binary hardening ----
// The flags live in ./modes.js (--mode=debug|release|audit|hardened, --lto); release is the default.
// On the Android .so and the Windows .exe only the optimization level, -g and symbol stripping
// of a mode apply: the compile-time protections (stack protector, fortify, sanitizers) are
// Linux-exe flags, and --lto is refused there.

// ---- cross targets ----
//
// `--target` picks what the artifact is built for; omitted, it is this machine. Every
// target goes through the same LLVM IR and the same C runtime (ruu_rt.c), both compiled by
// `zig cc -target <triple>`. The IR carries no triple or data layout of its own, so it is
// retargeted by the flag; the runtime is recompiled per target, and on Android it is
// compiled against hand-written libc declarations because zig ships no bionic headers.
// Two Android ABIs: arm64 (every device that matters) and x86_64 (the emulator image, which
// refuses an arm64-only APK outright with INSTALL_FAILED_NO_MATCHING_ABIS, and runs an arm64 one
// only through Google's translation layer when the image ships one). The `abi` field is what the
// vendored archives and the APK's lib/<abi>/ directory are keyed on; it is not part of the triple.
const TARGETS = {
  'aarch64-linux-android': { triple: 'aarch64-linux-android', kind: 'android', abi: 'arm64-v8a', desc: 'an Android arm64 shared object (.so) with a JNI entry point' },
  'x86_64-linux-android': { triple: 'x86_64-linux-android', kind: 'android', abi: 'x86_64', desc: 'an Android x86_64 shared object (.so) with a JNI entry point' },
  'x86_64-windows': { triple: 'x86_64-windows-gnu', kind: 'exe', ext: '.exe', windows: true, desc: 'a Windows x86-64 executable (PE32+)' },
  'aarch64-linux': { triple: 'aarch64-linux-musl', kind: 'exe', desc: 'a static aarch64 Linux executable (Raspberry Pi class)' },
  'armv7-linux': { triple: 'arm-linux-musleabihf', kind: 'exe', desc: 'a static 32-bit ARM Linux executable', int32: true },
  'x86_64-linux': { triple: 'x86_64-linux-musl', kind: 'exe', desc: 'a static x86-64 Linux executable' },
  'x86_64-macos': { triple: 'x86_64-macos', kind: 'exe', macos: true, desc: 'a macOS x86-64 executable (Mach-O, Intel)' },
  'aarch64-macos': { triple: 'aarch64-macos', kind: 'exe', macos: true, desc: 'a macOS arm64 executable (Mach-O, Apple Silicon)' },
};
const TARGET_ALIASES = {
  android: 'aarch64-linux-android', 'android-arm64': 'aarch64-linux-android', 'aarch64-android': 'aarch64-linux-android',
  'android-x86_64': 'x86_64-linux-android', 'x86_64-android': 'x86_64-linux-android',
  windows: 'x86_64-windows', 'x86_64-windows-gnu': 'x86_64-windows',
  'aarch64-linux-musl': 'aarch64-linux', 'aarch64-linux-gnu': 'aarch64-linux', raspberrypi: 'aarch64-linux', rpi: 'aarch64-linux',
  'arm-linux': 'armv7-linux', 'arm-linux-musleabihf': 'armv7-linux',
  'x86_64-linux-musl': 'x86_64-linux',
  'x86_64-darwin': 'x86_64-macos', 'macos-x86_64': 'x86_64-macos', 'macos-intel': 'x86_64-macos',
  'aarch64-darwin': 'aarch64-macos', 'arm64-macos': 'aarch64-macos', 'macos-arm64': 'aarch64-macos', 'macos-aarch64': 'aarch64-macos',
};
export const targetNames = () => Object.keys(TARGETS);

function resolveTarget(name) {
  if (!name || name === 'host' || name === 'native') return null;
  const key = TARGET_ALIASES[name] ?? name;
  const t = TARGETS[key];
  if (!t) throw new UnsupportedByBackend('llvm', null, `unknown --target '${name}'; known targets: host, ${Object.keys(TARGETS).join(', ')}`);
  return { name: key, ...t };
}

// JNI's name mangling: dots become underscores, a literal underscore becomes _1.
const jniName = (cls, method) => `Java_${cls.replace(/_/g, '_1').replace(/\./g, '_')}_${method}`;

// The filesystem root is baked into the C runtime at build time: the program's directory by
// default, --fs-root=<dir> to move it, --fs-open for none (the interpreter's three modes).
function fsDefines(opts) {
  if (opts.fsOpen) return '#define RUU_FS_OPEN 1\n';
  return '';
}
// The filesystem root is baked into the program object, not into the runtime source, so one
// cached runtime object serves every program (see rtCacheDir). A link that pulls in ruu_rt.o
// must define ruu_fs_root_default or fail at link time; --fs-open never references it.
function fsRootGlobals(opts) {
  if (opts.fsOpen) return '';
  if (!opts.fsRoot) return '@ruu_fs_root_default = constant ptr null\n';
  const bytes = [...Buffer.from(resolvePath(opts.fsRoot), 'utf8')];
  const esc = bytes.map((b) => (b >= 0x20 && b <= 0x7e && b !== 0x22 && b !== 0x5c ? String.fromCharCode(b) : '\\' + b.toString(16).toUpperCase().padStart(2, '0'))).join('');
  return `@ruu_fs_root_lit = private unnamed_addr constant [${bytes.length + 1} x i8] c"${esc}\\00"\n@ruu_fs_root_default = constant ptr @ruu_fs_root_lit\n`;
}
// The same value for a backend that writes its runtime source per program (wasm), where there is
// no cached object to protect. 0, not NULL: this line lands at the top of the emitted source,
// before any header is included.
function fsRootDef(opts) {
  if (opts.fsOpen) return '';
  if (!opts.fsRoot) return 'const char* const ruu_fs_root_default = 0;\n';
  const lit = [...Buffer.from(resolvePath(opts.fsRoot), 'utf8')].map((b) => (b >= 0x20 && b < 0x7f && b !== 0x22 && b !== 0x5c && b !== 0x3f ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0'))).join('');
  return `const char* const ruu_fs_root_default = "${lit}";\n`;
}
// Compiling the runtime is 94% of an llvm build (2.7 s of 2.9 s measured) and it is the same
// 541 KB of C for every program, so the object is kept per (target, flags, runtime source,
// runtime headers) in the user's cache directory, outside the repo.
//
// The directory name is a hash of four things. The full compiler argv, verbatim, because the opt
// level lives in it and an -O0 object handed to an -O1 build is a wrong binary, not a slow one -
// this half must never be "simplified" to a mode label. The zig version. A digest of the emitted
// runtime source, because the source varies by more than the argv does: --fs-open and the net,
// cap and vendor defines change the C without changing a single argument. And a digest of the
// headers the compile actually reads, because those are in neither the argv nor the source, so
// editing a vendored header would otherwise reuse a stale object and report success.
//
// The source bytes are still compared against the file already there and it is only rewritten when
// they differ, which is what lets zig's own cache hit: zig keys a compile on the source file's
// stat, mtime included, so rewriting an unchanged file would turn every build back into a cold one.
const RT_CACHE_CAP = 8;
function atomicWrite(path, data) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
function rtCacheEvict(base, keep) {
  let names;
  try { names = readdirSync(base); } catch { return; }
  if (names.length <= RT_CACHE_CAP) return;
  let over = names.length - RT_CACHE_CAP;
  const aged = names.filter((x) => x !== keep).map((x) => { const p = join(base, x); let t = 0; try { t = statSync(p).mtimeMs; } catch { t = 0; } return { p, t }; }).sort((a, b) => a.t - b.t);
  for (const v of aged) { if (over <= 0) break; try { rmSync(v.p, { recursive: true, force: true }); } catch {} over--; }
}
// The roots are the constants the include flag arrays are built from, not a second list and not a
// scan of a flag array for its include marker: a list to maintain is a list that goes stale, and a
// marker parsed back out of an array is the drift the runtime-includes test exists to catch. Passing
// the same constants means the cache hashes exactly the directories the compile reads.
function includeRoots(...roots) {
  return roots.flat();
}
// Content hashes keyed by relative path, in sorted order: a fresh checkout hashes the same and an
// mtime means nothing to the key. The result is memoised per process against the listing plus
// sizes and mtimes, which are an invalidation hint for this digest and never the cache key.
const HEADER_MEMO = new Map();
function headerDigest(roots, memoPath) {
  const files = [];
  for (const root of roots) {
    const walk = (rel) => {
      let ents;
      try { ents = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
      ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const e of ents) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { walk(r); continue; }
        if (!e.isFile()) continue;
        let st;
        try { st = statSync(join(root, r)); } catch { continue; }
        files.push({ root, r, size: st.size, mtime: st.mtimeMs });
      }
    };
    walk('');
  }
  const stamp = createHash('sha256').update(files.map((f) => `${f.root.length}:${f.r}\0${f.size}\0${f.mtime}`).join('\n')).digest('hex');
  const rootsKey = roots.join('|');
  const memo = HEADER_MEMO.get(rootsKey);
  if (memo && memo.stamp === stamp) return memo;
  // Hashing the headers costs ~9 ms, the listing and stat that validate them ~0.6 ms, so the
  // digest is kept across runs against the directory's own state. The stamp is a hint for this
  // digest and never the cache key: a header whose bytes change always changes the digest, and a
  // header edited without changing its size or its nanosecond mtime is not something a build can
  // see either.
  let disk = null;
  try { disk = JSON.parse(readFileSync(memoPath, 'utf8'))[rootsKey]; } catch {}
  if (disk && disk.stamp === stamp && typeof disk.digest === 'string' && typeof disk.count === 'number') {
    HEADER_MEMO.set(rootsKey, disk);
    return disk;
  }
  const h = createHash('sha256');
  for (const f of files) {
    let buf;
    try { buf = readFileSync(join(f.root, f.r)); } catch { continue; }
    h.update(f.r); h.update('\0'); h.update(createHash('sha256').update(buf).digest());
  }
  const res = { stamp, digest: h.digest('hex'), count: files.length };
  HEADER_MEMO.set(rootsKey, res);
  let all = {};
  try { all = JSON.parse(readFileSync(memoPath, 'utf8')); } catch {}
  all[rootsKey] = res;
  try { atomicWrite(memoPath, JSON.stringify(all)); } catch {}
  return res;
}
// A cache miss that says which part of the key changed. A hit when it should not have is the
// disaster; the only way to tell the two apart afterwards is a line naming the part.
function rtCacheExplain(base, argv, ver, srcDigest, hdr, key) {
  let names;
  try { names = readdirSync(base); } catch { return; }
  for (const x of names) {
    if (x === key) continue;
    let man;
    try { man = readFileSync(join(base, x, 'manifest.txt'), 'utf8'); } catch { continue; }
    if (!man.includes(`\nargv ${argv.join(' ')}\n`) || !man.includes(`\nzig ${ver}\n`)) continue;
    const src = /\nsource ([0-9a-f]+) /.exec(man);
    const hdrM = /\nheaders (\d+) ([0-9a-f]+)/.exec(man);
    const why = [];
    if (!src || src[1] !== srcDigest.slice(0, 16)) why.push('the emitted runtime source');
    if (!hdrM || hdrM[2] !== hdr.digest.slice(0, 16)) why.push(`the runtime headers (${hdr.count} files)`);
    if (why.length) process.stderr.write(`ruu: runtime cache miss for the same flags because ${why.join(' and ')} changed (cache ${key}, was ${x})\n`);
    return;
  }
}
// argv is the compiler command line with the cache paths as the placeholders <rt>/ruu_rt.c and
// <rt>/ruu_rt.o; src is the runtime source for this build; roots are its -I directories.
// One key function, two caches: the runtime object and the Android audit both key on the zig
// version, the argv that describes the compile, the emitted source digest and the header digest.
function rtCacheKeyOf(ver, argv, srcDigest, hdrDigest) {
  return createHash('sha256').update(`${ver}\0${argv.join('\0')}\0${srcDigest}\0${hdrDigest}`).digest('hex').slice(0, 16);
}
function rtCacheDir(zig, argv, src, roots) {
  let ver = 'unknown';
  try { ver = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(); } catch {}
  const srcDigest = createHash('sha256').update(src).digest('hex');
  const base = join(homedir(), '.cache', 'ruu', 'rt');
  mkdirSync(base, { recursive: true });
  const hdr = headerDigest(roots, join(base, 'headers.json'));
  const key = rtCacheKeyOf(ver, argv, srcDigest, hdr.digest);
  const dir = join(base, key);
  const fresh = !existsSync(dir);
  mkdirSync(dir, { recursive: true });
  const manifest = join(dir, 'manifest.txt');
  const man = `# one directory per (argv, zig version, runtime source, runtime headers); the name is a hash of all four\nzig ${ver}\nargv ${argv.join(' ')}\nsource ${srcDigest.slice(0, 16)} ${src.length} bytes\nheaders ${hdr.count} ${hdr.digest.slice(0, 16)}\n`;
  const curMan = existsSync(manifest) ? readFileSync(manifest, 'utf8') : null;
  if (curMan !== man) atomicWrite(manifest, man);
  const cPath = join(dir, 'ruu_rt.c');
  const cur = existsSync(cPath) ? readFileSync(cPath) : null;
  if (!cur || !cur.equals(src)) {
    atomicWrite(cPath, src);
    process.stderr.write(`ruu: compiling the runtime for this build (${cur ? 'the emitted runtime source changed' : 'first build with these flags'}, cache ${key})\n`);
    if (fresh) rtCacheExplain(base, argv, ver, srcDigest, hdr, key);
  }
  rtCacheEvict(base, key);
  return dir;
}
// A failed link of a program that calls C: an undefined symbol is reported against the
// extern declaration that named it, not as raw linker output.
function linkNote(opts) {
  return (opts.link ?? []).length ? `\nlinked C libraries (statically, in this order): ${opts.link.join(', ')}` : '';
}
// zig cc compiles C in Debug mode with UBSan, and zig ships no UBSan runtime for
// aarch64-linux-android: an archive built exactly the way docs/C_ABI.md says references
// __ubsan_handle_* that nothing on the target can resolve. That is the user's instrumentation,
// not a missing symbol in our runtime, so name it and the way out instead of a raw ld.lld dump.
function sanitizerLinkError(e, opts, target) {
  const text = String(e.stderr ?? e.message ?? '');
  const undef = [...text.matchAll(/undefined symbol: (\S+)/g)].map((m) => m[1]);
  if (!undef.length || undef.some((s) => !/^__(?:ubsan|asan|tsan|msan|lsan|hwasan|sanitizer|sancov)_/.test(s))) return null;
  const libs = (opts.link ?? []).length ? (opts.link).join(', ') : 'the C library';
  return new UnsupportedByBackend('llvm', null, `the C library ${libs} carries sanitizer instrumentation (${[...new Set(undef)].slice(0, 3).join(', ')}) and no UBSan runtime exists for ${target.triple}: rebuild it with -fno-sanitize=undefined, then link again`);
}
function linkError(e, opts, target) {
  const text = String(e.stderr ?? e.message);
  const m = /undefined (?:symbol|reference to)[:\s`']*([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
  const decl = m && (opts.cExterns ?? []).find((f) => f.name === m[1]);
  if (decl) {
    const libs = (opts.link ?? []).length ? ` in ${(opts.link).join(', ')}` : '; pass the library with --link=<path>';
    return new UnsupportedByBackend('llvm', decl, `the C symbol '${decl.name}' is not defined${libs}${target ? ` (target ${target.triple})` : ''}`);
  }
  return e;
}
function capDefines(opts) {
  const caps = (opts.caps ?? []).filter((c) => c === 'env' || c === 'args' || c === 'spawn');
  return caps.length ? `#define RUU_CAPS "${caps.join(',')},"\n` : '';
}
// The hosts net:: may reach, baked in at build time like the filesystem root: "host1,host2," or nothing.
// Vendored BearSSL (TLS for net:: https): headers for the compile, prebuilt .a per target.
// Vendored C archives are per target: lib<name>-<suffix>.a next to the vendor build.sh. The suffix is
// `host` (no --target: this machine), `android`, or the --target name (x86_64-windows, aarch64-linux,
// armv7-linux, x86_64-macos, aarch64-macos). A static x86-64 Linux target uses the host x86-64 archive.
// Returns the archive path, or null when there is none for this target; a wrong-architecture archive
// is never returned (it fails the link with "unknown file type"/"incompatible with ...").
function vendorSuffix(target) {
  if (!target) return ['host'];
  // Android archives are per ABI. One `android` archive cannot serve both: an arm64 object linked
  // into an x86_64 library is a wrong-architecture archive, and the link either refuses it or, in
  // the worst case, produces a library that is wrong in ways only the device shows. The bare
  // `android` suffix is the arm64 one - every archive built before x86_64 existed carries it - so
  // arm64 keeps finding its archives with no rebuild, and a checkout that never built the x86_64
  // ones simply has none.
  if (target.kind === 'android') return target.abi === 'x86_64' ? ['android-x86_64'] : ['android-arm64', 'android'];
  if (target.name === 'x86_64-linux') return ['x86_64-linux', 'host'];
  return [target.name];
}
function vendorArchive(dir, base, target) {
  for (const suf of vendorSuffix(target)) {
    const a = fileURLToPath(new URL(`./${base}-${suf}.a`, dir));
    if (existsSync(a)) return a;
  }
  return null;
}
const BEARSSL_DIR = new URL('./vendor/bearssl/', import.meta.url);
const BEARSSL_INC = fileURLToPath(new URL('./inc/', BEARSSL_DIR));
const BEARSSL_SHIM = fileURLToPath(new URL('./shim/', BEARSSL_DIR));
// The targets a BearSSL archive actually exists for on this machine, read from the directory rather
// than written down. Nothing is committed (git ls-files '*.a' is empty), so a fresh clone has none,
// and a refusal that names a target as a place to go has to name one of these or none at all.
// A message telling the user to build "for a target that has them (host, android)" named android,
// which has no archive in a checkout and no way to get one without running the vendor build for
// that ABI - the compiler pointing at itself as the fix for its own refusal.
export function bearsslArchiveTargets(dir = BEARSSL_DIR) {
  let base;
  try { base = typeof dir === 'string' ? dir : fileURLToPath(dir); } catch { return []; }
  let names;
  try { names = readdirSync(base); } catch { return []; }
  return names
    .filter((f) => /^libbearssl-.+\.a$/.test(f))
    .map((f) => f.slice('libbearssl-'.length, -'.a'.length))
    .sort();
}
// TLS is in the build only when the program can reach it: https_get always, and ws_connect
// because its URL is a run-time value that may be wss://. A plain http program links no BearSSL,
// so it builds and runs on a checkout where the archive was never built.
function usesTls(ll) {
  // Any call that can reach TLS counts. http_get and http_post take the URL as a run-time value,
  // so an https:// URL reaches the same client: the native one speaks TLS there (the interpreter
  // refuses it), which is why a program calling them needs the archive even if its own literals
  // are all http. dns_resolve and the tcp_* calls cannot reach TLS and pull nothing.
  const tls = ['ruu_std_net_http_get', 'ruu_std_net_http_post', 'ruu_std_net_https_get', 'ruu_std_net_ws_connect', 'ruu_std_net_http_get_ms', 'ruu_std_net_http_post_ms', 'ruu_std_net_https_get_ms', 'ruu_std_net_fetch_raw'];
  return tls.some((c) => new RegExp(`\\bcall\\s[^\\n]*@${c}\\(`).test(ll));
}
function bearsslLink(opts, target, ll) {
  if (!(opts.netAllow ?? []).length || !ll || !usesTls(ll)) return [];
  const a = vendorArchive(BEARSSL_DIR, 'libbearssl', target) ?? BEARSSL_BUILT.get(target ? vendorSuffix(target)[0] : 'host');
  return a ? [a] : [];
}
// On demand: the vendored .a files are local build artifacts, not part of the checkout, so a
// program that needs TLS used to stop at a named error telling the user to run a script. The
// compiler can run that script itself, once, into a cache outside the checkout.
function vendorCacheDir(env = process.env) {
  const base = env.XDG_CACHE_HOME ? env.XDG_CACHE_HOME : join(homedir(), '.cache');
  return join(base, 'ruu', 'vendor');
}
let bearsslSources = null;
function bearsslSourceHash() {
  if (bearsslSources) return bearsslSources;
  const files = [fileURLToPath(new URL('./build.sh', BEARSSL_DIR))];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else files.push(p);
    }
  };
  for (const d of ['src', 'inc', 'shim']) {
    const r = fileURLToPath(new URL(`./${d}/`, BEARSSL_DIR));
    if (existsSync(r)) walk(r);
  }
  files.sort();
  const h = createHash('sha256');
  const root = fileURLToPath(BEARSSL_DIR);
  for (const f of files) { h.update(relative(root, f)); h.update('\0'); h.update(readFileSync(f)); }
  bearsslSources = h.digest('hex').slice(0, 16);
  return bearsslSources;
}
const BEARSSL_BUILT = new Map();
function ensureBearsslArchive(target) {
  // Host only: a cross target needs its own triple and freestanding libc, which is a different
  // job from "the archive was never built here" and keeps the named error as its answer.
  if (target) return null;
  let zig;
  try { zig = findZig(); } catch { return null; }
  let zigVersion;
  try { zigVersion = String(execFileSync(zig, ['version'], { encoding: 'utf8' })).trim(); } catch { return null; }
  const dir = vendorCacheDir();
  // Keyed by compiler version and source hash: a zig upgrade or a changed source rebuilds
  // instead of reusing an archive that would be silently wrong.
  const name = `libbearssl-host-zig${zigVersion}-${bearsslSourceHash()}.a`;
  const out = join(dir, name);
  if (existsSync(out)) { BEARSSL_BUILT.set('host', out); return out; }
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${name}.${process.pid}.tmp`);
  process.stderr.write(`ruu: building the TLS archive once, cached at ${out}\n`);
  try {
    execFileSync('sh', [fileURLToPath(new URL('./build.sh', BEARSSL_DIR)), zig, 'x86_64-linux-gnu', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    renameSync(tmp, out);
  } catch {
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
    return null;
  }
  BEARSSL_BUILT.set('host', out);
  return out;
}
// Vendored stb_image (img:: decode): always linked; gc-sections drops it when unused.
const STB_DIR = new URL('./vendor/stb/', import.meta.url);
const FB_BLEND_ROW_SRC = readFileSync(new URL('./fbrow/blend_row.h', import.meta.url), 'utf8');
function stbLink(target) {
  const a = vendorArchive(STB_DIR, 'libstb', target) ?? stbCachedArchive(target);
  return a ? [a] : [];
}
// stb_image is one C file that compiles in about a second and its archives are not committed, so a
// missing one is built on first use into a per-user cache directory (never the package directory:
// a global install is usually read-only). The cache key hashes the build script and the sources, so
// an upgraded ruu never links a stale archive. Order: package dir (CI and checkouts that ran
// build.sh), cache, then build into the cache, then the package dir as a last resort. No zig or no
// writable place falls through to the existing clear error.
const stbBuildTried = new Map();
function stbCacheDirs() {
  const dirs = [];
  if (process.env.RUU_CACHE_DIR) dirs.push(process.env.RUU_CACHE_DIR);
  else if (process.env.XDG_CACHE_HOME) dirs.push(join(process.env.XDG_CACHE_HOME, 'ruu'));
  else if (homedir()) dirs.push(join(homedir(), '.cache', 'ruu'));
  dirs.push(join(tmpdir(), 'ruu-cache-' + (process.getuid ? process.getuid() : 'u')));
  return dirs;
}
function stbCachedArchive(target) {
  const suf = vendorSuffix(target)[0];
  if (stbBuildTried.has(suf)) return stbBuildTried.get(suf);
  stbBuildTried.set(suf, null);
  const srcDir = fileURLToPath(STB_DIR);
  const h = createHash('sha256');
  for (const f of ['build.sh', 'stb_image_impl.c', 'stb_image.h']) h.update(readFileSync(join(srcDir, f)));
  const key = h.digest('hex').slice(0, 12);
  const name = `libstb-${suf}.a`;
  const zig = findZig();
  // target.triple, not a per-kind constant: an Android archive is per ABI, so the triple that
  // builds it has to be the target's own (aarch64-linux-android, x86_64-linux-android).
  const triple = !target ? 'native' : target.name === 'x86_64-linux' ? 'x86_64-linux-musl' : target.triple;
  const places = stbCacheDirs().map((d) => join(d, 'vendor', 'stb-' + key));
  for (const dir of places) { const f = join(dir, name); if (existsSync(f)) { stbBuildTried.set(suf, f); return f; } }
  if (!zig) return null;
  for (const dir of [...places, srcDir]) {
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `${name}.${process.pid}.tmp`);
      execFileSync('sh', [join(srcDir, 'build.sh'), zig, triple, tmp], { stdio: ['ignore', 'pipe', 'pipe'] });
      renameSync(tmp, join(dir, name));
      stbBuildTried.set(suf, join(dir, name));
      return join(dir, name);
    } catch { /* not writable, or the build failed: try the next place */ }
  }
  return null;
}
// Vendored text stack (text:: shape/render): FreeType + HarfBuzz + SheenBidi behind the small
// ruu_text_glue ABI. Always linked like stb; unreferenced archives contribute nothing. The glue
// is C but HarfBuzz is C++, so final links that include these archives run under the c++ driver.
const TEXT_DIR = new URL('./vendor/text/', import.meta.url);
const FT_DIR = new URL('./vendor/freetype/', import.meta.url);
const HB_DIR = new URL('./vendor/harfbuzz/', import.meta.url);
const SB_DIR = new URL('./vendor/sheenbidi/', import.meta.url);
function textLink(target) {
  const libs = [vendorArchive(TEXT_DIR, 'libtextglue', target), vendorArchive(HB_DIR, 'libharfbuzz', target), vendorArchive(FT_DIR, 'libfreetype', target), vendorArchive(SB_DIR, 'libsheenbidi', target)];
  return libs.every((l) => l) ? libs : [];
}
// Defines that compile the img::/text:: runtime glue in ruu_rt.c, on only when the matching
// vendored archives are linked for this target (requireVendor has already refused a program
// that needs a feature whose archive the target lacks).
function vendorDefines(target) {
  return (stbLink(target).length ? '#define RUU_VENDOR_STB 1\n' : '') + (textLink(target).length ? '#define RUU_VENDOR_TEXT 1\n' : '');
}
// Vendored SQLite (sql:: database): one amalgamation, one archive per target in
// compiler/backend/vendor/sqlite (build.sh). Linked only when the program names sql::, and a
// target without its archive gets the build instruction here instead of a linker error. The
// android archive is built freestanding against vendor/sqlite/shim (bionic declared by hand),
// like the RUU_ANDROID block in the runtime below.
const SQLITE_DIR = new URL('./vendor/sqlite/', import.meta.url);
const SQLITE_INC = fileURLToPath(SQLITE_DIR);

// The include path the emitted runtime is compiled with. One list, read by every compile of that
// translation unit: the host build, the cross build, and the freestanding audit. The audit exists to
// compile the C the phone compiles, so if its include path could drift from the build's it would keep
// passing while the build rejected the same file, which is worse than no audit at all. The shim is
// Android-only, so it is an addition to this list rather than a second list beside it.
const RUNTIME_INCLUDE_ROOTS = [BEARSSL_INC, SQLITE_INC];
const RUNTIME_INCLUDES = ['-I', BEARSSL_INC, '-I', SQLITE_INC];
const ANDROID_RUNTIME_INCLUDE_ROOTS = [...RUNTIME_INCLUDE_ROOTS, BEARSSL_SHIM];
const ANDROID_RUNTIME_INCLUDES = [...RUNTIME_INCLUDES, '-I', BEARSSL_SHIM];
// The audit compiles the runtime the phone compiles, so a warning in it is an emitter defect: a
// char*/const char* mismatch that is only a warning here is the same mismatch that reads the wrong
// bytes on the phone. Fatal in the audit, one list, so the set has one home like the includes.
const RUNTIME_FATAL_WARNINGS = ['-Werror=incompatible-pointer-types-discards-qualifiers', '-Werror=incompatible-pointer-types', '-Werror=int-conversion'];
function sqliteLink(target, ll) {
  // Call sites only: every native build declares all sql natives, so a bare name match
  // would link the archive into programs that never touch sql::.
  if (!/call\b[^\n]*@ruu_std_sql_/.test(ll)) return [];
  // Per ABI on Android, like every other vendored archive: `android` is the arm64 one.
  const name = !target ? 'host' : target.kind === 'android' ? (target.abi === 'x86_64' ? 'android-x86_64' : 'android') : target.name;
  const a = fileURLToPath(new URL(`./libsqlite-${name}.a`, SQLITE_DIR));
  if (!existsSync(a)) {
    const how = target ? ` ${name} ${target.triple}` : '';
    throw new UnsupportedByBackend('llvm', null, `this program uses sql:: but the vendored SQLite archive is not built for the ${name} target: run compiler/backend/vendor/sqlite/build.sh${how} first`);
  }
  return [a];
}
function netDefines(opts, ll) {
  const hosts = (opts.netAllow ?? []).filter((h) => /^[a-z0-9.-]+$/.test(h));
  if (!hosts.length) return '';
  // RUU_NET_TLS is what pulls BearSSL in, so it follows the program's calls, not the flag: a
  // plain http program with --net-allow must not need the TLS archive.
  const tls = ll && usesTls(ll) ? '\n#define RUU_NET_TLS 1' : '';
  return `#define RUU_NET_ALLOW "${hosts.join(',')},"${tls}\n`;
}
// A cross target with no vendored archive links none (gc-sections would drop them anyway), so
// programs that do not use img::, text:: or net TLS build as before. A program that does use one
// gets a clear error naming the feature instead of a wrong-architecture link failure.
// The refusal a program gets when a vendored archive it needs is not there. Exported because the
// message is the product here: it is the only thing a user sees, and the defect it had was naming a
// target that has no archive as the place to go. tests/vendor_refusal_targets.test.js reads the
// archive list off the directory and holds every message to it.
export function vendorRefusal(feature, libs, how, target) {
  // What exists is read, never assumed: naming a target that has no archive sends the reader to a
  // build that fails the same way.
  // No target is offered as a place to go. The archives are local build artifacts and none is
  // committed, so any target named here would be a promise this checkout cannot keep: the message
  // says how to build the one the user actually needs, and names only the target they asked for.
  const where = ' The archives are local build artifacts, not part of the checkout, so a fresh copy has none for any target.';
  return target
    ? `${feature} is not available for --target=${target.triple}: no prebuilt ${libs} archive for this target exists yet (build it with ${how}).${where} Or leave ${feature.split(' ')[0]} out.`
    : `${feature} is not available on this machine: no ${libs} archive has been built for it (build it with ${how}).${where}`;
}
function requireVendor(ll, opts, target) {
  // Match call sites only: the module emits a `declare` line for every std native it imports,
  // so a bare `@name(` substring also matches programs that never call the native.
  const usesNative = (prefix) => Object.entries(STD_NATIVES).some(([k, v]) => k.startsWith(prefix) && new RegExp(`\\bcall\\s[^\\n]*@${v.c}\\(`).test(ll));
  // Host builds need the same archives and the same clear error: the .a files are local build
  // artifacts, not part of the checkout, so a fresh copy that never ran build.sh used to die in
  // the linker with an undefined symbol from a toolchain the user did not choose.
  // It has to throw. It used to return the sentence and drop it, so the check ran, computed the
  // right message, and let the build continue into the linker: a fresh checkout without the
  // archive got "ld.lld: error: undefined symbol: br_ssl_client_init_full" instead of the sentence
  // that says which script builds the archive. Every need() below was affected, BearSSL included.
  const need = (feature, libs, how) => { throw new UnsupportedByBackend('llvm', null, vendorRefusal(feature, libs, how, target)); };
  if (usesNative('img::') && !stbLink(target).length) need('img:: (image decoding)', 'stb_image', 'compiler/backend/vendor/stb/build.sh');
  if (usesNative('text::') && !textLink(target).length) need('text:: (shaping and glyph rendering)', 'FreeType/HarfBuzz/SheenBidi', 'the build.sh in vendor/{text,freetype,harfbuzz,sheenbidi}');
  // Only when the runtime will actually reference BearSSL: RUU_NET_TLS follows the program's calls
  // (netDefines), so a program that never reaches TLS links no archive and must not be refused for
  // wanting one. --net-allow alone is not the test; usesTls(ll) is, and it is the same test the C
  // is compiled under.
  if ((opts.netAllow ?? []).length && usesTls(ll) && !bearsslLink(opts, target, ll).length) need('net:: with TLS (--net-allow)', 'BearSSL', 'compiler/backend/vendor/bearssl/build.sh');
  // gfx:: has no vendored archive: its framebuffer lives in fb/shim_env.c, which the kit suites
  // link with --link. The runtime defines those symbols for android only, so on every other target
  // a program that touches a canvas used to die in the linker with "undefined symbol:
  // ruu_gfx_fb_init >>> referenced by program.o:(ruuf_gfx::new_canvas)" - a raw link error that
  // says nothing about the shim, on the one path a person takes when they build an example from a
  // fresh checkout. Refuse it here instead, with the command that fixes it.
  const usesGfxFb = /\bcall\s[^\n]*@ruu_gfx_fb_/.test(ll);
  if (usesGfxFb && !(target && target.kind === 'android') && !(opts.link ?? []).length) {
    throw new UnsupportedByBackend('llvm', null,
      'this program draws through gfx::, and the framebuffer it draws into is not part of the runtime for this target: pass --link=<libshimenv.a> built from fb/shim_env.c (zig cc -O2 -mcpu=baseline -c fb/shim_env.c && ar rcs libshimenv.a shim_env.o), or set RUU_SHIMENV, which the kit suites do. A program that does not touch gfx:: needs neither.');
  }
}
function crossEmit(zig, ll, target, opts, prof) {
  if (prof.lto && (target.kind === 'android' || target.windows || target.macos)) throw new UnsupportedByBackend('llvm', null, `--lto is not supported for the ${target.name} target yet`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-cross-'));
  const run = (args, maxLines = 12) => {
    try {
      return execFileSync(zig, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      const le = linkError(e, opts, target);
      if (le !== e) throw le;
      const err = String(e.stderr ?? e.message).split('\n').filter((l) => !/overriding the module target triple|warning generated/.test(l)).slice(0, maxLines).join('\n');
      throw new UnsupportedByBackend('llvm', null, `cross-compiling for ${target.triple} failed: ${err.trim()}`);
    }
  };
  try {
    // -ffreestanding keeps zig from looking for a libc sysroot that Android targets lack.
    // macOS (Mach-O) has no stack-clash or CET support; clang marks both flags unused there.
    const macSafe = (fl) => (target.macos ? fl.filter((x) => x !== '-fstack-clash-protection' && !x.startsWith('-fcf-protection')) : fl);
    const rtInc = target.kind === 'android' ? ANDROID_RUNTIME_INCLUDES : RUNTIME_INCLUDES;
    const cflags = ['-target', target.triple, '-Wno-override-module', '-fPIC', ...rtInc, ...(target.kind === 'exe' && !target.windows ? macSafe(prof.cflags) : []), ...(target.kind === 'android' ? ['-ffreestanding'] : [])];
    writeFileSync(join(dir, 'program.ll'), ll + fsRootGlobals(opts));
    let rt = fsDefines(opts) + netDefines(opts, ll) + capDefines(opts) + vendorDefines(target) + RUU_RT_C;
    if (target.kind === 'android') {
      const cls = opts.jniClass ?? 'dev.ruu.Program';
      if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(cls)) throw new UnsupportedByBackend('llvm', null, `--jni-class '${cls}' is not a Java class name`);
      // The bridge goes in before the JNI entries: JNI_OnLoad is what caches the JavaVM and the
      // wrapper class, and androidapi needs it whether or not the program draws anything.
      rt += "\n" + ANDROID_BRIDGE_C;
      const sym = jniName(cls, 'run');
      rt += `\n// JNI entry: static native int run() on ${cls}. env and clazz are unused.\nint ${sym}(void* env, void* clazz) { return ruu_run(); }\n`;
      // JNI_OnLoad must stay a dynamic symbol: the loader finds it with dlsym, and a local one is
      // never called, which would leave the bridge uninitialised and every androidapi call on the
      // slow file channel with no error to show for it.
      let exported = `ruu_run; ${sym}; JNI_OnLoad; ruu_bridge_ready; ruu_bridge_call;`;
      if (opts.androidGfx) {
        const ssym = jniName(cls, 'nativeSurface');
        rt += `\n// JNI entry: static native void nativeSurface(android.view.Surface) on ${cls}: hands the window to the GLES2 layer (RUU_GFX).\nextern void ruu_gfx_set_surface(void*, void*);\nvoid ${ssym}(void* env, void* clazz, void* surf) { ruu_gfx_set_surface(env, surf); }\n`;
        exported += ` ${ssym};`;
      }
      writeFileSync(join(dir, 'exports.map'), `{ global: ${exported} local: *; };\n`);
      target.jni = { cls, sym };
    } else if (opts.androidGfx) {
      throw new UnsupportedByBackend('llvm', null, '--android-gfx only applies to an Android target (--target=aarch64-linux-android or x86_64-linux-android)');
    }
    const rtSrcX = Buffer.from(rt, 'utf8');
    // 32-bit targets have no __int128, and the runtime's checked arithmetic and decimals
    // use it. clang's _BitInt(128) is the same 128-bit integer on every target (C23), so
    // the runtime is compiled with __int128 spelled as that.
    const sqlLibs = sqliteLink(target, ll);
    const defs = [
      // RUU_NO_FB follows the target, not whether a framebuffer seam is linked: a cross target
      // that links its own seam still compiles the stub branch, and its img:: calls then trap
      // saying they have no seam they do have. Known limitation, written down rather than
      // rediscovered later: the flag would have to be derived from whether a shim was linked,
      // which is a change to this build's flag logic, not a one-liner. It is loud and wrong
      // instead of silent and wrong, which is why it was left for its own change.
      ...(target.kind === 'android' ? ['-DRUU_ANDROID'] : ['-DRUU_NO_FB']),
      ...(target.kind === 'android' && opts.androidGfx ? ['-DRUU_GFX'] : []),
      ...(target.int32 ? ['-std=gnu2x', '-D__int128=_BitInt(128)'] : []),
      ...(sqlLibs.length ? ['-DRUU_SQLITE'] : []),
    ];
    // Android's loader has no emutls runtime to resolve: a library lowered with emulated TLS carries
    // an undefined __emutls_get_address and dlopen refuses the whole .so on the device, so the app
    // shows nothing. Clang defaults to emulated TLS for an Android triple without an API level >= 29,
    // and which default applies depends on the zig/clang version, so native TLS is requested outright.
    //
    // x86_64 is the other way round, and for a reason bionic's own source states: bionic exports
    // __tls_get_addr only from API 29, and it refuses initial-exec access to a TLS symbol defined in
    // a dlopen'd library ("using IE access model", linker_relocate.cpp). arm64 gets TLSDESC
    // relocations, which bionic resolves for a dlopen'd module; x86_64 has no TLSDESC in bionic, so
    // neither native model works there. Emulated TLS is the only one that needs no loader support,
    // and the runtime defines __emutls_get_address for exactly this target (see the RUU_ANDROID
    // block in ruu_rt.c), so the symbol is defined rather than undefined and every API level works.
    const tlsFlags = target.kind === 'android'
      ? (target.abi === 'x86_64' || process.env.RUU_TEST_FORCE_EMUTLS ? ['-femulated-tls'] : ['-fno-emulated-tls'])
      : [];
    run(['cc', ...cflags, ...tlsFlags, ...macSafe(prof.irFlags), '-c', 'program.ll', '-o', 'program.o']);
    const rtDirX = rtCacheDir(zig, ['cc', ...cflags, ...tlsFlags, ...defs, prof.optFlag, '-c', '<rt>/ruu_rt.c', '-o', '<rt>/ruu_rt.o'], rtSrcX, includeRoots(target.kind === 'android' ? ANDROID_RUNTIME_INCLUDE_ROOTS : RUNTIME_INCLUDE_ROOTS));
    const rtObjX = join(rtDirX, 'ruu_rt.o');
    const rtTmpX = join(rtDirX, `ruu_rt.${process.pid}.o`);
    run(['cc', ...cflags, ...tlsFlags, ...defs, prof.optFlag, '-c', join(rtDirX, 'ruu_rt.c'), '-o', rtTmpX]);
    renameSync(rtTmpX, rtObjX);
    let outName, files;
    if (target.kind === 'android') {
      // Empty stubs named like the system libraries give the library DT_NEEDED entries
      // for libc.so, libm.so and liblog.so; the device's real ones satisfy them. The
      // 128-bit integer helpers (__divti3 and friends) are not in bionic, so zig's
      // compiler-rt is linked statically (-rtlib=compiler-rt).
      // Link against the real bionic stub libraries from the NDK sysroot when one is
      // available (RUU_NDK=/path/to/android-ndk-rXX, RUU_NDK_API for the API level, default
      // 24). Their exported symbol tables are the device's contract, so a reference to
      // something bionic does not export (atexit, dlopen without libdl, ...) fails at LINK
      // time instead of crashing the app on the phone at load time. Without an NDK we fall
      // back to empty stubs named like the system libraries: those give the DT_NEEDED
      // entries but cannot catch a missing symbol.
      const ndkLibs = opts.androidGfx ? ['c', 'm', 'log', 'dl', 'android', 'EGL', 'GLESv2'] : ['c', 'm', 'log', 'dl'];
      // The sysroot directory is the target triple's: .../usr/lib/aarch64-linux-android/24 and
      // .../usr/lib/x86_64-linux-android/24 are different export tables, and reading the wrong one
      // would check an x86_64 library against arm64's bionic.
      const ndkDir = process.env.RUU_NDK ? join(process.env.RUU_NDK, `toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/${target.triple}`, process.env.RUU_NDK_API || '24') : null;
      let androidLibs;
      if (ndkDir && existsSync(join(ndkDir, 'libc.so'))) {
        androidLibs = ndkLibs.map((l) => join(ndkDir, `lib${l}.so`));
      } else {
        writeFileSync(join(dir, 'stub.c'), 'void ruu_stub(void) {}\n');
        // dl is not optional: bionic keeps dlopen/dlsym/dlclose/dlerror in libdl.so, not in
        // libc.so. The ffi runtime calls dlopen, so without a DT_NEEDED entry for libdl.so the
        // library loads on the device with "cannot locate symbol dlopen referenced by
        // libprogram.so" and the app dies before it draws anything.
        for (const lib of ndkLibs) run(['cc', '-target', target.triple, '-ffreestanding', '-shared', '-nostdlib', '-fPIC', `-Wl,-soname,lib${lib}.so`, 'stub.c', '-o', `lib${lib}.so`]);
        androidLibs = ndkLibs.map((l) => `./lib${l}.so`);
      }
      outName = 'libprogram.so';
      const strictLink = !!(ndkDir && existsSync(join(ndkDir, 'libc.so')));
      try {
        run([textLink(target).length ? 'c++' : 'cc', '-target', target.triple, '-ffreestanding', '-shared', '-nostdlib', '-rtlib=compiler-rt', '-fPIC', 'program.o', rtObjX, ...opts.link, ...bearsslLink(opts, target, ll), ...stbLink(target), ...textLink(target), ...sqlLibs, '-Wl,--no-as-needed', ...androidLibs, // by path: `-lc` would make zig look for a libc it lacks
          // with real NDK stubs every reference must resolve at link time; --no-undefined makes
          // an unexported bionic symbol a build error instead of a dlopen failure on the phone
          ...(strictLink ? ['-Wl,--no-undefined'] : []),
          '-Wl,--version-script=exports.map', '-Wl,-z,max-page-size=16384', '-Wl,-z,noexecstack', '-Wl,-z,relro', '-Wl,-z,now', ...(prof.strip ? ['-Wl,--strip-all'] : []), '-Wl,-soname,libprogram.so', '-o', outName], 400);
      } catch (e) {
        throw sanitizerLinkError(e, opts, target) ?? e;
      }
    } else {
      outName = `program${target.ext ?? ''}`;
      const textLibsX = textLink(target);
      run([textLibsX.length ? 'c++' : 'cc', '-target', target.triple, ...(target.windows ? [...(prof.strip ? ['-Wl,--strip-all'] : []), ...(prof.lto ? ['-flto'] : []), '-lws2_32', '-lbcrypt'] : [...prof.pie, ...prof.ldflags]), 'program.o', rtObjX, ...opts.link, ...bearsslLink(opts, target, ll), ...stbLink(target), ...textLibsX, ...sqlLibs, '-o', outName]);
    }
    files = [
      { path: 'program.ll', contents: ll },
      { path: outName, contents: readFileSync(join(dir, outName)), mode: target.kind === 'exe' ? 0o755 : undefined },
    ];
    const note = target.kind === 'android'
      ? `${outName} is ${target.desc} for ${target.triple}; System.loadLibrary("program") then call ${target.jni.cls}.run() (JNI symbol ${target.jni.sym}); print goes to logcat tag "ruu"; run() returns 0, or 1 after a trap`
      : `${outName} is ${target.desc} for ${target.triple}; it was built here and cannot be run on this machine`;
    return { backend: 'llvm', files, entry: outName, native: false, crossTarget: target.triple, note: note + linkNote(opts), runHint: false };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- module-level generation ----

// Each syntactic stack slot has one lifetime per call, not one per loop trip.
// Apply this to the finished module so closures and generated helpers obey it too.
function hoistStackSlots(module) {
  return module.replace(/(^define [^\n]+\{\n)([\s\S]*?)(^})/gm, (whole, header, body, end) => {
    const slots = [];
    const rest = body.split('\n').filter(line => {
      if (/^\s+%[\w.]+ = alloca /.test(line)) { slots.push(line); return false; }
      return true;
    });
    if (!slots.length) return whole;
    const entry = rest.findIndex(line => /^[\w.]+:$/.test(line));
    if (entry < 0) throw new Error('generated function has no entry block');
    rest.splice(entry + 1, 0, ...slots);
    return header + rest.join('\n') + end;
  });
}

// A tiny block-structured emitter for the generated helper functions (to_string, eq,
// clone, invariants), which are plain straight-line code with a few branches.
class LLFn {
  constructor(gen, labelPrefix) {
    this.g = gen;
    this.blocks = [];
    this.cur = [];
    this.curLabel = 'entry';
    this.terminated = false;
  }
  reg() { return this.g.reg(); }
  block(p) { return this.g.block(p); }
  ins(s) { if (!this.terminated) this.cur.push(s); }
  startBlock(label) {
    this.blocks.push(`${this.curLabel}:`);
    this.blocks.push(...this.cur);
    this.cur = [];
    this.curLabel = label;
    this.terminated = false;
  }
  br(label) { this.ins(`  br label %${label}`); this.terminated = true; }
  done(header) {
    this.blocks.push(`${this.curLabel}:`);
    this.blocks.push(...this.cur);
    return `${header} {\n${this.blocks.join('\n')}\n}`;
  }
}

class Generator {
  constructor(env, gopts = {}) {
    this.env = env ?? null;
    this.android = !!gopts.android; // a library inside an app: os::exit would end the host process
    this.noRandom = !!gopts.noRandom;
    this.wasm = !!gopts.wasm; // extern "C" cannot be called from a wasm module
    this.ptr32 = !!gopts.ptr32; // a 32-bit target: size_t is 32 bits wide
    this.cExterns = []; // extern "C" declarations, for the module's declare lines and link diagnostics
    this.noNet = !!gopts.noNet; // the wasm build has no sockets wired up here
    this.gc = !!gopts.gc; // wasm page builds with the collector: entry points count themselves in and out
    this.wasmExports = !!gopts.wasmExports; // the wasm backend may expose `export fn` functions
    this.exportList = [];
    this.externDecls = [];
    this.externList = []; // wasm host imports: { name, params, ret } per distinct extern "js" fn
    this.noThreads = !!gopts.noThreads; // targets without native threads refuse concurrent:: at build time
    this.noFs = !!gopts.noFs; // targets without the native file calls refuse fs:: at build time
    this.globals = []; // module-level string constants
    this.helpers = []; // generated helper functions (to_string, eq, clone, invariants)
    this.strings = new Map(); // literal text -> operand text
    this.fnTypes = new Map(); // IR function name -> {name, ret:{lty,ty}, params:[{lty,ty}]}
    this.globalVars=new Map();
    this.consts = new Map(); // const name -> V (literal only)
    this.items = { structs: new Map(), enums: new Map() };
    this.structInfoMemo = new Map();
    this.enumInfoMemo = new Map();
    this.helperMemo = new Map(); // "tos:<typekey>" etc -> function name
    this.n = 0;
    this.labelN = 0;
  }

  // By-value Vec<scalar> parameters a function may free on every exit (S1b). Only a plain
  // top-level function that is never used as a value (a callback could be called by the runtime
  // with a block it does not own), has no contract, and only touches the parameter through the
  // whitelisted Vec uses (onlyVecSafe). Call sites then pass an owned Vec or a private copy.
  markDropParams(program, fns) {
    const names = new Set(fns.filter((f) => f.kind !== 'method' && !f.extern).map((f) => f.name));
    const valueUsed = new Set();
    const seen = new Set();
    const walk = (n, asCallee) => {
      if (!n || typeof n !== 'object' || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) { for (const x of n) walk(x, false); return; }
      if (n.type === 'Path' && !asCallee && n.segments && n.segments.length === 1 && names.has(n.segments[0])) valueUsed.add(n.segments[0]);
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved') continue;
        if (v && typeof v === 'object') walk(v, n.type === 'Call' && k === 'callee');
      }
    };
    walk(program.items, false);
    // One pass would make the answer depend on declaration order: a callee can only be found
    // to pass its parameter to a dropping callee once that callee's dropStructParams exists.
    // Adding drops only ever enables more drops, so iterate until nothing changes.
    for (let changed = true; changed;) {
    changed = false;
    for (const f of fns) {
      if (f.kind === 'method' || f.extern || f.name === 'main' || f.name.includes('<') || valueUsed.has(f.name)) continue;
      if (!f.body || f.body.type !== 'Block' || (f.requires ?? []).length || (f.ensures ?? []).length) continue;
      const sig = this.fnTypes.get(f.name);
      if (!sig) continue;
      const drop = new Set();
      f.params.forEach((pm, i) => {
        const t = sig.params[i]?.ty;
        if (!isVecTy(t)) return;
        const el = this.vecElemOf(t);
        if (!el || !VEC_ELEM_SCALARS.has(typeName(el))) return;
        if (onlyVecSafe(pm.name, [f.body])) drop.add(i);
      });
      // A by-value struct parameter the callee only reads fields of: the caller hands over a private
      // copy (by-value arguments are copied), so the callee owns that block and frees it on every
      // exit. This is the same rule as the Vec<scalar> parameter above, for the same reason - the
      // alternative, eliding the copy, is unsound when the caller still reads the value afterwards.
      const dropStruct = new Set(sig.dropStructParams ?? []);
      f.params.forEach((pm, i) => {
        // A Vec is a named struct type, so it matches the shape test below: when the Vec rule already
        // owns this parameter, the struct rule must not add a second free for the same block. Two
        // frees of one block is a double free, not a leak, and it aborts (probe: a Vec param read only
        // through len/index, hostile-call-sites in tests/vec_drop_params.test.js).
        if (drop.has(i)) return;
        const t = sig.params[i]?.ty;
        if (!t || t.k !== 'named' || t.kind !== 'struct') return;
        // The same guard the Let rules use: only field reads, or passed by value to a callee
        // that drops that parameter without the read being an $owned move. Strictness here was
        // measured to leak (probe h5): inner frees the copy, nobody frees the original.
        if (!onlyFieldReadsOrDroppedArg(this, pm.name, [f.body])) return;
        dropStruct.add(i);
      });
      if (dropStruct.size) {
        if (!sig.dropStructParams || sig.dropStructParams.size !== dropStruct.size) changed = true;
        sig.dropStructParams = dropStruct;
      }
      if (drop.size) sig.dropParams = drop;
    }
    }
  }

  // An async fn, in the subset this backend has: the body is a normal function, a thunk runs
  // it from a task block, and the name a call site writes only builds that block. Nothing runs
  // until `await`, which is exactly what the interpreter and the js backend do with their lazy
  // tasks, so the observable order of side effects matches across the three backends.
  asyncFn(f) {
    const key = f.kind === 'method' ? `${f.owner}::${f.name}` : f.name;
    const b = this.asyncBodySigs.get(key);
    const call = this.fnTypes.get(key);
    const body = new FnGen(this).run(f, b);
    // The thunk: read the arguments out of the task block (slot 0 is the thunk itself) and call
    // the body. One shape covers every arity, so the C side needs no per-signature knowledge.
    const t = ['define internal i64 @' + b.thunk + '(ptr %blk) {', 'entry:'];
    const args = b.params.map((p, i) => {
      t.push(`  %q${i} = getelementptr i8, ptr %blk, i64 ${8 + i * 8}`);
      t.push(`  %a${i} = load i64, ptr %q${i}`);
      return `i64 %a${i}`;
    });
    if (b.ret.lty === 'void') { t.push(`  call void @${b.name}(${args.join(', ')})`, '  ret i64 0', '}'); }
    else { t.push(`  %r = call ${b.ret.lty} @${b.name}(${args.join(', ')})`, `  ret i64 %r`, '}'); }
    // The task builder: allocate the block, store the thunk and the arguments, hand it back as
    // the FutureInt64. The size is 8 bytes of thunk plus one 8-byte slot per argument.
    const plist = b.params.map((p, i) => `${p.lty} %p${i}`).join(', ');
    const build = [`define ptr @${call.name}(${plist}) {`, 'entry:', `  %t = call ptr @ruu_rt_alloc(i64 ${8 + b.params.length * 8})`, '  store ptr @' + b.thunk + ', ptr %t'];
    b.params.forEach((p, i) => {
      build.push(`  %s${i} = getelementptr i8, ptr %t, i64 ${8 + i * 8}`);
      build.push(`  store i64 %p${i}, ptr %s${i}`);
    });
    build.push('  ret ptr %t', '}');
    return [body, t.join('\n'), build.join('\n')].join('\n');
  }

  program(program) {
    this.sourceRoot = program.file ? dirname(resolvePath(program.file)) : process.cwd();
    for (const it of program.items) {
      if (it.type === 'Struct') this.items.structs.set(it.name, it);
      else if (it.type === 'Enum') this.items.enums.set(it.name, it);
    }
    const fns = program.items.filter((it) => it.type === 'Fn');
    // Callee bodies, for the passes that have to look inside a function to trust its result
    // (site 2: a struct returned by a call is freed only when every return is a fresh literal).
    this.fnByName = new Map(fns.map((f) => [f.name, f]));
    for (const it of program.items) {
      if(it.type==='GlobalVar'){
        const ty=this.env.globals.get(it.name).ty,lty=this.ltyChecked(ty,it,'module var'),ptr='@'+this.mangle('ruug',it.name);
        this.globalVars.set(it.name,{ptr,lty,ty,ready:ptr+'_ready',ruuTy:typeName(ty)});
        this.globals.push(`${ptr}_ready = internal thread_local global i1 false`);
        this.globals.push(`${ptr} = internal thread_local global ${lty} ${lty==='ptr'?'null':lty==='double'?'0.0':'0'}`);
      }else if (it.type === 'Const') this.globalConst(it);
      else if (!['Fn', 'Struct', 'Enum', 'Trait', 'TypeAlias'].includes(it.type)) {
        throw new UnsupportedByBackend('llvm', it, 'this item is not in the llvm backend yet');
      }
    }
    // Signatures first, so calls can be emitted before the callee's body is seen.
    for (const f of fns) {
      if (f.extern && f.extern.abi === 'C') {
        if (this.wasm) throw new UnsupportedByBackend('llvm', f, `extern "C" function '${f.name}' cannot run in a wasm module: wasm cannot call C libraries (build with the native or android llvm backend)`);
        this.cExterns.push(f);
        const prim = (n) => ({ k: 'prim', name: n });
        for (const n of [...f.extern.params, f.extern.ret]) if (typeof n === 'string' && n.startsWith('struct:')) this.cStructType(n.slice(7));
        const cp = f.extern.params.map((n) => ({ lty: n === 'string' || n.startsWith('callback:') || n.startsWith('struct:') ? 'ptr' : n === 'bool' ? 'i1' : n.startsWith('float') ? 'double' : 'i64', ty: n.startsWith('callback:') ? { k: 'fn' } : n.startsWith('struct:') ? { k: 'named', kind: 'struct', name: n.slice(7) } : prim(n) }));
        this.fnTypes.set(f.name, { name: f.name, ret: { lty: f.extern.ret === 'unit' ? 'void' : f.extern.ret === 'bool' ? 'i1' : f.extern.ret === 'string' ? 'ptr' : f.extern.ret.startsWith('float') ? 'double' : 'i64', ty: f.extern.ret === 'unit' ? { k: 'unit' } : prim(f.extern.ret) }, params: cp, cabi: f.extern });
        continue;
      }
      if (f.extern && !this.wasmExports) throw new UnsupportedByBackend('llvm', f, 'extern JS functions need a host: build with --backend=wasm (host imports) or --backend=js; the native llvm backend has none');
      // In a method, `Self` names the impl's owner and `&self`/`&mut self` arrive as a
      // param with ref flags and no type; the receiver uses the Borrow convention (the
      // address of the slot holding the value).
      const selfTy = f.kind === 'method' ? (
        INT_TYPES.has(f.owner) || WIDE_INTS.has(f.owner) || FLOAT_TYPES.has(f.owner) || DEC_TYPES.has(f.owner) || ['bool', 'string'].includes(f.owner)
          ? { k: 'prim', name: f.owner }
          : { k: 'named', kind: this.items.enums.has(f.owner) || this.items.enums.has(parseInstanceName(f.owner).base) ? 'enum' : 'struct', name: f.owner }
      ) : null;
      const subst = this.fnSubstFor(f);
      const resolveM = (t) => {
        if (t && t.type === 'NamedType' && t.name === 'Self' && selfTy) return selfTy;
        return this.resolveSyntax(t, subst);
      };
      const llvmTypeM = (t) => (t && t.type === 'NamedType' && t.name === 'Self' && selfTy ? 'ptr' : llvmType(t));
      const params = f.params.map((p) => {
        if (p.ref || p.refMut) {
          if (!(f.kind === 'method' && p.name === 'self')) throw new UnsupportedByBackend('llvm', f, `reference parameter '${p.name}' is not in the llvm backend yet`);
          this.ltyChecked(selfTy, f, 'the receiver');
          return { lty: 'ptr', ty: { k: 'ref', mut: !!p.refMut, inner: selfTy } };
        }
        if (f.kind === 'method' && p.name === 'self' && !p.ty) {
          // By-value self: the aggregate arrives as a pointer to its own copy.
          this.ltyChecked(selfTy, f, 'the receiver');
          return { lty: 'ptr', ty: selfTy };
        }
        const ty = resolveM(p.ty);
        const lty = llvmTypeM(p.ty) !== 'ptr' ? llvmTypeM(p.ty) : this.ltyChecked(ty, f, `parameter '${p.name}'`);
        if (!lty || lty === 'void') throw new UnsupportedByBackend('llvm', f, `parameter '${p.name}' has a type this backend cannot represent (${describeType(p.ty)})`);
        return { lty, ty };
      });
      const retTy = f.ret ? resolveM(f.ret) : null;
      let retLty = f.ret ? llvmTypeM(f.ret) : 'void';
      if (retLty === null) throw new UnsupportedByBackend('llvm', f.ret, `return type this backend cannot represent (${describeType(f.ret)})`);
      if (retLty === 'ptr') {
        const checked = this.ltyChecked(retTy, f, 'return type');
        // A type parameter spells itself as a name (ptr-shaped in syntax) but the
        // instance can resolve it to a scalar: the resolved type decides.
        if (subst) retLty = checked;
      }
      const key = f.kind === 'method' ? `${f.owner}::${f.name}` : f.name;
      if (f.isAsync) {
        // An async fn is two things. The name a call site writes builds a task (a FutureInt64:
        // the thunk plus this call's arguments, on the heap) and runs nothing yet, which is
        // what the interpreter and the js backend do too. The body is a separate function with
        // the declared return type, reached only through the thunk, and `await` runs it on the
        // calling thread. No scheduler, no second thread: docs/REFERENCE.md says so plainly.
        for (const p of params) if (p.lty !== 'i64') throw new UnsupportedByBackend('llvm', f, `async fn '${f.name}' has a parameter this backend cannot put in a task (${p.lty}): the async subset takes int64 parameters only`);
        this.asyncBodySigs ??= new Map();
        this.asyncBodySigs.set(key, { name: this.mangle('ruuf', key + '$body'), ret: { lty: retLty, ty: retTy }, params, thunk: this.mangle('ruuf', key + '$thunk') });
        this.fnTypes.set(key, { name: this.mangle('ruuf', key), ret: { lty: 'ptr', ty: { k: 'named', kind: 'struct', name: 'FutureInt64' } }, params });
        continue;
      }
      this.fnTypes.set(key, { name: this.mangle('ruuf', key), ret: { lty: retLty, ty: retTy }, params });
    }
    this.markDropParams(program, fns);
    if (!this.fnTypes.has('main')) throw new UnsupportedByBackend('llvm', program, 'the program has no main function');
    this.globals.push('@ruu_globals_initialized = internal thread_local global i1 false');
    const initGen=new FnGen(this);
    const globalInit=initGen.runCustom('define void @ruu_init_globals()', 'void',f=>{
      const ready=f.reg(),done=f.block(),init=f.block();f.ins(`  ${ready} = load i1, ptr @ruu_globals_initialized`);f.ins(`  br i1 ${ready}, label %${done}, label %${init}`);f.terminated=true;f.startBlock(done);f.ins('  ret void');f.terminated=true;f.startBlock(init);f.ins('  store i1 true, ptr @ruu_globals_initialized');
      for(const it of program.items)if(it.type==='GlobalVar'){const slot=this.globalVars.get(it.name),v=f.expr(it.value);f.ins(`  store ${slot.lty} ${v.text}, ptr ${slot.ptr}`);f.ins(`  store i1 true, ptr ${slot.ready}`);}
    });
    const exportWrappers = this.exportWrappers(fns);
    const bodies = fns.filter((f) => !(f.extern && f.extern.abi === 'C')).map((f) => (f.extern ? this.externWrapper(f) : f.isAsync ? this.asyncFn(f) : new FnGen(this).run(f)));
    const ms = this.fnTypes.get('main');
    // main's value is the exit code (`-> int32`) or a Result: an Err is reported on stderr as
    // `error: code: message` and exits 1, like the interpreter. Any other return type exits 0.
    const mainTy = typeName(ms.ret.ty);
    const mainIsAsync = !!(fns.find((f) => f.name === 'main')?.isAsync);
    const mainKind = mainIsAsync ? 'async' : ms.ret.lty === 'void' ? 'void' : INT_TYPES.has(mainTy) ? 'int' : (/^Result</.test(mainTy) || isResultTy(ms.ret.ty)) ? 'result' : 'other';
    const mainCall = {
      void: [`  call void @${ms.name}()`, '  ret i32 0'],
      int: [`  %r = call i64 @${ms.name}()`, '  %c = trunc i64 %r to i32', '  %m = and i32 %c, 255', '  ret i32 %m'],
      result: [`  %r = call ptr @${ms.name}()`, '  %c = call i32 @ruu_rt_main_result(ptr %r)', '  ret i32 %c'],
      other: [`  call ${ms.ret.lty} @${ms.name}()`, '  ret i32 0'],
      // An async main is an entry point the program cannot call: the entry builds its task and
      // awaits it, which runs the body here, then exits 0 (the gate keeps main unit-returning).
      async: [`  %t = call ptr @${ms.name}()`, `  %v = call i64 @ruu_rt_task_await(ptr %t, ptr ${this.stringGlobal(relative(this.sourceRoot ?? process.cwd(), resolvePath(fns.find((f) => f.name === 'main').file ?? this.file)).replace(/\\/g, '/'))}, i32 ${fns.find((f) => f.name === 'main').line ?? 0}, i32 ${fns.find((f) => f.name === 'main').col ?? 0})`, '  ret i32 0'],
    }[mainKind];
    const main = [
      // The WASI C runtime enters through __main_void; the alias costs nothing natively.
      '@__main_argc_argv = hidden alias i32 (i32, ptr), ptr @main',
      'define i32 @ruu_prog_main(i32 %argc, ptr %argv) {',
      'entry:',
      '  call void @ruu_rt_set_args(i32 %argc, ptr %argv)',
      '  call void @ruu_init_globals()',
      ...mainCall,
      '}',
      'define i32 @main(i32 %argc, ptr %argv) {',
      'entry:',
      '  %rc = call i32 @ruu_rt_main_on_big_stack(ptr @ruu_prog_main, i32 %argc, ptr %argv)',
      '  ret i32 %rc',
      '}',
    ].join('\n');
    // A reactor module (one with export fn) is not run by the host: the host calls
    // _initialize, then ruu_main once for the program's own main, then the exports. Output
    // is flushed after each entry because nothing exits the process to flush it.
    const reactorMain = (this.exportList.length || this.externList.length) ? [
      'define i32 @ruu_export_main() #99 {',
      'entry:',
      ...(this.gc ? ['  call void @ruu_gc_enter()'] : []),
      '  call void @ruu_rt_set_args(i32 0, ptr null)',
      '  call void @ruu_init_globals()',
      ...mainCall.slice(0, -1),
      '  call void @ruu_rt_flush()',
      ...(this.gc ? ['  call void @ruu_gc_leave()'] : []),
      mainCall[mainCall.length - 1],
      '}',
      'attributes #99 = { noinline "wasm-export-name"="ruu_main" }',
    ].join('\n') : null;
    return hoistStackSlots([
      '; Compiled from Ruu by the ruu llvm backend.',
      ...(this.cStructTypes ? [...this.cStructTypes.values()].map((t) => t.def) : []),
      ...this.decls(),
      ...((this.exportList.length || this.externList.length) ? ['declare void @ruu_rt_flush()'] : []),
      ...(this.gc ? ['declare void @ruu_gc_enter()', 'declare void @ruu_gc_leave()'] : []),
      ...this.externDecls,
      ...(this.cThunks ? [...this.cThunks.values()].map((t) => t.def) : []),
      ...[...(this.callbackWrappers?.values()??[])],
      ...this.globals,
      ...this.helpers,
      globalInit,
      ...bodies,
      main,
      ...exportWrappers,
      ...(reactorMain ? [reactorMain, ...this.fbExports()] : []),
      '',
    ].join('\n'));
  }

  // The page finds the framebuffer through these: ruu_fb_ptr, ruu_fb_width, ruu_fb_height.
  fbExports() {
    return ['ptr', 'width', 'height'].map((n, i) => [
      `define i32 @ruu_export_fb_${n}() #${90 + i} {`,
      'entry:',
      `  %r = call i64 @ruu_std_wasm_fb_${n}()`,
      '  %t = trunc i64 %r to i32',
      '  ret i32 %t',
      '}',
      `attributes #${90 + i} = { noinline "wasm-export-name"="ruu_fb_${n}" }`,
    ].join('\n'));
  }

  // extern "js" on the wasm backend. Each distinct extern name becomes one wasm import in the
  // module "ruu"; the Ruu-facing function is a wrapper that converts the lowered values to the
  // import's C-ABI types. Marshalling (the page or harness applies the same table):
  //   bool, int32, uint32 -> i32      int64 -> i64      float64 -> f64
  //   string -> i32 pointer to NUL-terminated UTF-8 (host reads it from memory)
  //   bytes  -> i32 pointer to a block: u64 length, then the data
  //   fn() / fn(string) callback -> i32 closure handle; the host calls it back through the
  //     exports ruu_cb0(handle) and ruu_cb1(handle, stringPtr)
  //   a string or bytes RESULT is an i32 pointer the host made with the export ruu_alloc(n)
  //     (same layouts as above; a string needs its NUL, bytes need the length word)
  // The C layout of a scalar-only record: an identified LLVM struct whose field types are
  // the C spellings (bool -> i8, fixed-width ints at their width, float32 -> float). LLVM's
  // natural layout for it matches the target's C struct layout.
  cStructType(name) {
    this.cStructTypes = this.cStructTypes ?? new Map();
    const key = name.replace(/[^A-Za-z0-9_]/g, '_');
    if (this.cStructTypes.has(key)) return `%struct.ruu.${key}`;
    const info = this.structInfo(name);
    const ct = (n) => n === 'bool' ? 'i8' : /^u?int(8|16)$/.test(n) ? `i${n.replace(/\D/g, '')}` : /^u?int32$/.test(n) ? 'i32' : /^u?int64$/.test(n) ? 'i64' : n === 'float32' ? 'float' : 'double';
    const fields = info.fields.map((f) => {
      const n = f.ty && f.ty.k === 'prim' ? f.ty.name : null;
      if (!n || (!/^(bool|u?int(8|16|32|64)|float32|float64)$/.test(n))) throw new UnsupportedByBackend('llvm', info.node, `field '${f.name}' of '${name}' is not a C scalar (${describeType(f.ty)}): a struct crossing the C ABI may only hold bool, the fixed-width integers, float32 and float64`);
      return { name: f.name, n, ct: ct(n) };
    });
    // Natural C layout: field size and alignment 1/2/4/8 by type, struct padded to the
    // widest field. Up to 16 bytes it crosses by value (the SysV register class); larger
    // uses byval/sret, which LLVM lowers correctly on every target.
    const sz = (f) => (f.n === 'bool' || /^u?int8$/.test(f.n) ? 1 : /^u?int16$/.test(f.n) ? 2 : /^u?int32$/.test(f.n) || f.n === 'float32' ? 4 : 8);
    let size = 0, align = 1;
    for (const f of fields) { const s = sz(f); align = Math.max(align, s); size = Math.ceil(size / s) * s + s; }
    size = Math.ceil(size / align) * align;
    this.cStructTypes.set(key, { def: `%struct.ruu.${key} = type { ${fields.map((f) => f.ct).join(', ')} }`, fields, name, size, align });
    return `%struct.ruu.${key}`;
  }

  // The C-callable spelling of a struct parameter: by value in the register class (up to 16
  // bytes), a byval pointer beyond it.
  cStructParam(name) {
    const key = name.replace(/[^A-Za-z0-9_]/g, '_');
    const t = `%struct.ruu.${key}`;
    const s = this.cStructTypes.get(key);
    return s.size > 16 ? `ptr byval(${t}) align ${s.align}` : t;
  }

  // A static thunk that lets a top-level Ruu fn cross an extern "C" call as a plain C
  // function pointer. spec is '<params>:<ret>' from the checker (scalars and string; a string
  // parameter arrives as (pointer, byte length), the same convention as an extern "C"
  // argument, and is borrowed: valid for the duration of the call, never freed by Ruu).
  cThunk(name, fsig, spec, loc) {
    this.cThunks = this.cThunks ?? new Map();
    if (this.cThunks.has(name)) {
      const t = this.cThunks.get(name);
      if (t.spec !== spec) throw new UnsupportedByBackend('llvm', null, `fn '${name}' is used as a C callback with two different signatures`);
      return t.tname;
    }
    const m = spec.split(':');
    const cparams = m[0] === 'unit' ? [] : m[0].split(',');
    const cret = m[1];
    const lenT = this.ptr32 ? 'i32' : 'i64';
    const w = (n) => Number(/^u?int(\d+)$/.exec(n)?.[1] ?? 0);
    // C-side parameter spellings (attribute after the type, as in a define); a string expands
    // to (ptr, len).
    const cpt = (n) => n === 'string' ? ['ptr', lenT] : n === 'bool' ? ['i8 zeroext'] : /^u?int(8|16)$/.test(n) ? [`i${w(n)} ${n.startsWith('u') ? 'zeroext' : 'signext'}`] : /^u?int32$/.test(n) ? ['i32'] : /^u?int64$/.test(n) ? ['i64'] : n === 'float32' ? ['float'] : ['double'];
    const lines = ['entry:'];
    const args = [];
    let ai = 0;
    cparams.forEach((n, i) => {
      const a = `%a${ai}`;
      if (n === 'string') {
        // The (pointer, length) pair is copied into an owned NUL-terminated Ruu string:
        // the C buffer may not be NUL-terminated and must not be used after the call.
        let lenV = `%a${ai + 1}`;
        if (this.ptr32) { lines.push(`  %w${i} = zext i32 %a${ai + 1} to i64`); lenV = `%w${i}`; }
        lines.push(`  %s${i} = call ptr @ruu_rt_c_strn(ptr ${a}, i64 ${lenV}, ptr ${loc})`);
        args.push(`ptr %s${i}`); ai += 2; return;
      }
      ai++;
      if (n === 'bool') { lines.push(`  %z${i} = zext i8 ${a} to i64`, `  %t${i} = call i1 @ruu_rt_c_bool_arg(i64 %z${i}, ptr ${loc})`); args.push(`i1 %t${i}`); return; }
      if (n === 'float32') { lines.push(`  %t${i} = fpext float ${a} to double`); args.push(`double %t${i}`); return; }
      if (n === 'float64') { args.push(`double ${a}`); return; }
      const width = w(n);
      if (width === 64) { args.push(`i64 ${a}`); return; }
      lines.push(`  %t${i} = ${n.startsWith('u') ? 'zext' : 'sext'} i${width} ${a} to i64`);
      args.push(`i64 %t${i}`);
    });
    const rl = fsig.ret.lty;
    const call = `@${fsig.name}(${args.join(', ')})`;
    let rt, rattr;
    if (cret === 'unit') { lines.push(`  call void ${call}`, '  ret void'); rt = 'void'; rattr = ''; }
    else {
      lines.push(`  %r = call ${rl} ${call}`);
      if (cret === 'bool') { lines.push('  %rr = zext i1 %r to i8'); rt = 'i8'; rattr = 'zeroext '; lines.push('  ret i8 %rr'); }
      else if (cret === 'float32') { lines.push('  %rr = fptrunc double %r to float'); rt = 'float'; rattr = ''; lines.push('  ret float %rr'); }
      else if (cret === 'float64') { rt = 'double'; rattr = ''; lines.push('  ret double %r'); }
      else { const width = w(cret); if (width === 64) { rt = 'i64'; rattr = ''; lines.push('  ret i64 %r'); } else { lines.push(`  %rr = trunc i64 %r to i${width}`); rt = `i${width}`; rattr = `${cret.startsWith('u') ? 'zeroext' : 'signext'} `; lines.push(`  ret i${width} %rr`); } }
    }
    let pc = 0;
    const ps = cparams.flatMap((n) => cpt(n).map((t) => `${t} %a${pc++}`));
    const tname = `ruu_c_thunk_${name.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const def = `define ${rattr}${rt} @${tname}(${ps.join(', ')}) {\n${lines.join('\n')}\n}`;
    this.cThunks.set(name, { spec, tname, def });
    return tname;
  }

  externWrapper(f) {
    const sig = this.fnTypes.get(f.name);
    const T = f.extern;
    const IMP = { bool: 'i32', int32: 'i32', uint32: 'i32', int64: 'i64', float64: 'double', string: 'ptr', bytes: 'ptr', 'callback:unit': 'ptr', 'callback:string': 'ptr', 'callback:float64': 'ptr' };
    this.externDecls = this.externDecls ?? [];
    this.callbackWrappers??=new Map();
    for(const type of T.params)if(type.startsWith('callback:')){
      IMP[type]='ptr';const kinds=type.slice(9)==='unit'?[]:type.slice(9).split(','),key=kinds.join('_')||'unit';
      if(!this.callbackWrappers.has(key)){
        const lty=k=>k==='float64'?'double':k==='string'?'ptr':'i32',inner=k=>k==='int32'?'i64':k==='bool'?'i1':lty(k);
        const lines=['entry:',...(this.gc?['  call void @ruu_gc_enter()']:[]),'  %fp = load ptr, ptr %env'];
        const args=kinds.map((k,i)=>{if(k==='int32'){lines.push(`  %v${i} = sext i32 %a${i} to i64`);return `i64 %v${i}`;}if(k==='bool'){lines.push(`  %v${i} = icmp ne i32 %a${i}, 0`);return `i1 %v${i}`;}return `${inner(k)} %a${i}`;});
        lines.push(`  call void %fp(ptr %env${args.length?', '+args.join(', '):''})`,'  call void @ruu_rt_flush()',...(this.gc?['  call void @ruu_gc_leave()']:[]),'  ret void');
        const id=500+this.callbackWrappers.size;
        this.callbackWrappers.set(key,`define void @ruu_callback_${key}(ptr %env${kinds.map((k,i)=>', '+lty(k)+' %a'+i).join('')}) #${id} {\n${lines.join('\n')}\n}\nattributes #${id} = { noinline "wasm-export-name"="ruu_callback_${key}" }`);
      }
    }
    const ent = { name: T.name, params: T.params, ret: T.ret };
    const prev = this.externList.find((e) => e.name === T.name);
    if (prev) {
      if (JSON.stringify(prev) !== JSON.stringify(ent)) throw new UnsupportedByBackend('llvm', f, `extern "js" fn '${T.name}' is declared twice with different signatures`);
    } else {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(T.name)) throw new UnsupportedByBackend('llvm', f, `'${T.name}' is not a usable import name`);
      const id = 200 + this.externList.length;
      this.externList.push(ent);
      this.externDecls.push(`declare ${T.ret === 'unit' ? 'void' : IMP[T.ret]} @ruu_imp_${T.name}(${T.params.map((t) => IMP[t]).join(', ')}) #${id}`,
        `attributes #${id} = { "wasm-import-module"="ruu" "wasm-import-name"="${T.name}" }`);
    }
    const lines = ['entry:'];
    const args = T.params.map((t, i) => {
      const pl = sig.params[i].lty;
      if (t === 'bool') { lines.push(`  %c${i} = zext i1 %a${i} to i32`); return `i32 %c${i}`; }
      if (t === 'int32' || t === 'uint32') { lines.push(`  %c${i} = trunc i64 %a${i} to i32`); return `i32 %c${i}`; }
      return `${IMP[t]} %a${i}`;
    }).join(', ');
    const ps = sig.params.map((p, i) => `${p.lty} %a${i}`).join(', ');
    const call = `@ruu_imp_${T.name}(${args})`;
    const rl = sig.ret.lty;
    if (T.ret === 'unit') lines.push(`  call void ${call}`, '  ret void');
    else {
      lines.push(`  %r = call ${IMP[T.ret]} ${call}`);
      if (T.ret === 'bool') lines.push('  %rr = icmp ne i32 %r, 0', '  ret i1 %rr');
      else if (T.ret === 'int32') lines.push('  %rr = sext i32 %r to i64', '  ret i64 %rr');
      else if (T.ret === 'uint32') lines.push('  %rr = zext i32 %r to i64', '  ret i64 %rr');
      else lines.push(`  ret ${rl} %r`);
    }
    return `define ${rl} @${sig.name}(${ps}) {\n${lines.join('\n')}\n}`;
  }

  // Wrappers that give each export fn its C-ABI signature on wasm32 and its wasm export
  // name. Scalars only: int32, uint32, bool, int64, float64 (and no result for unit).
  exportWrappers(fns) {
    const out = [];
    const WIDTH = { int32: 'i32', uint32: 'i32', bool: 'i32', int64: 'i64', float64: 'double' };
    let k = 0;
    for (const f of fns) {
      if (!f.export) continue;
      if (!this.wasmExports) throw new UnsupportedByBackend('llvm', f, `export fn '${f.name}' is for the wasm backend (--backend=wasm); this backend builds a normal program`);
      if (f.kind !== 'fn' || /[<>]/.test(f.name) || (f.generics && f.generics.length)) throw new UnsupportedByBackend('llvm', f, `export fn '${f.name}' cannot be generic or a method`);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(f.name) || ['memory', '_initialize', 'ruu_main', '_start'].includes(f.name)) throw new UnsupportedByBackend('llvm', f, `'${f.name}' is not a usable export name`);
      if (f.name === 'main') throw new UnsupportedByBackend('llvm', f, 'main cannot be an export fn (the host runs it as ruu_main)');
      const sig = this.fnTypes.get(f.name);
      const wt = (ty, what) => {
        const n = ty && ty.k === 'prim' ? ty.name : null;
        if (!n || !WIDTH[n]) throw new UnsupportedByBackend('llvm', f, `export fn '${f.name}': ${what} must be int32, uint32, bool, int64 or float64 (found ${describeType(ty)})`);
        return n;
      };
      const pn = f.params.map((p, i) => wt(sig.params[i].ty, `parameter '${p.name}'`));
      const rn = sig.ret.lty === 'void' ? null : wt(sig.ret.ty, 'the result');
      const ps = pn.map((n, i) => `${WIDTH[n]} %a${i}`).join(', ');
      const lines = [];
      const args = pn.map((n, i) => {
        if (n === 'int32') { lines.push(`  %c${i} = sext i32 %a${i} to i64`); return `i64 %c${i}`; }
        if (n === 'uint32') { lines.push(`  %c${i} = zext i32 %a${i} to i64`); return `i64 %c${i}`; }
        if (n === 'bool') { lines.push(`  %c${i} = icmp ne i32 %a${i}, 0`); return `i1 %c${i}`; }
        return `${WIDTH[n]} %a${i}`;
      }).join(', ');
      const id = 100 + k++;
      const head = `define ${rn ? WIDTH[rn] : 'void'} @ruu_export_${f.name}(${ps}) #${id} {`;
      const body = ['entry:', ...lines];
      if (!rn) {
        body.push(`  call void @${sig.name}(${args})`, '  call void @ruu_rt_flush()', '  ret void');
      } else {
        body.push(`  %r = call ${sig.ret.lty} @${sig.name}(${args})`);
        let rv = '%r';
        if (rn === 'int32' || rn === 'uint32') { body.push('  %rr = trunc i64 %r to i32'); rv = '%rr'; }
        if (rn === 'bool') { body.push('  %rr = zext i1 %r to i32'); rv = '%rr'; }
        body.push('  call void @ruu_rt_flush()', `  ret ${WIDTH[rn]} ${rv}`);
      }
      out.push([head, ...body, '}', `attributes #${id} = { noinline "wasm-export-name"="${f.name}" }`].join('\n'));
      this.exportList.push({ name: f.name, params: pn, ret: rn });
    }
    return out;
  }

  // The symbol a C declaration refers to: C has no namespaces, so a module-qualified
  // declaration (extern "C" fn inside a module file) names its last segment.
  cSym(name) {
    const i = name.lastIndexOf('::');
    return i < 0 ? name : name.slice(i + 2);
  }

  // One declare per extern "C" function, with the C widths and extension attributes.
  // Two modules may declare the same C symbol (each sees only its own extern):
  // C has no namespaces, so they are one function. Emit the declare once per
  // symbol or llc reports an invalid redefinition.
  cDecls() {
    const seen = new Map();
    const uniq = [];
    for (const f of this.cExterns) {
      const s = this.cSym(f.name);
      const sig = JSON.stringify([f.extern.params, f.extern.ret]);
      if (seen.has(s)) {
        // One C function, two Ruu declarations that disagree: the call would
        // pass or read the wrong ABI shape, a wrong answer, so refuse.
        const prev = seen.get(s);
        if (prev.sig !== sig) {
          const show = (e) => `fn(${e.params.join(', ')}) -> ${e.ret}`;
          throw new UnsupportedByBackend('llvm', null, `extern "C" fn ${s} is declared twice with different signatures: ${show(prev.f.extern)} and ${show(f.extern)}. C has one function per name; make every declaration match, or call the module that already declares it (android::sleep_ms for ruu_gfx_sleep).`);
        }
        continue;
      }
      seen.set(s, { sig, f });
      uniq.push(f);
    }
    return uniq.map((f) => {
      const ext = (n) => (n === 'bool' ? 'zeroext i8' : n === 'string' ? 'ptr' : n.startsWith('struct:') ? (this.cStructTypes.get(n.slice(7).replace(/[^A-Za-z0-9_]/g, '_')).size > 16 ? 'void' : this.cStructType(n.slice(7))) : /^u?int(8|16)$/.test(n) ? `${n.startsWith('u') ? 'zeroext' : 'signext'} i${n.replace(/\D/g, '')}` : /^u?int32$/.test(n) ? 'i32' : /^u?int64$/.test(n) ? 'i64' : n === 'float32' ? 'float' : 'double');
      const pext = (n) => { const e = ext(n); const m = /^(zeroext|signext) (i\d+)$/.exec(e); return m ? `${m[2]} ${m[1]}` : e; };
      const sret = typeof f.extern.ret === 'string' && f.extern.ret.startsWith('struct:') && this.cStructTypes.get(f.extern.ret.slice(7).replace(/[^A-Za-z0-9_]/g, '_')).size > 16;
      const params = f.extern.params.flatMap((n) => (n === 'string' ? ['ptr', this.ptr32 ? 'i32' : 'i64'] : n.startsWith('callback:') ? ['ptr'] : n.startsWith('struct:') ? [this.cStructParam(n.slice(7))] : [pext(n)]));
      if (sret) params.unshift(`ptr sret(${this.cStructType(f.extern.ret.slice(7))}) align ${this.cStructTypes.get(f.extern.ret.slice(7).replace(/[^A-Za-z0-9_]/g, '_')).align}`);
      return `declare ${f.extern.ret === 'unit' ? 'void' : ext(f.extern.ret)} @${this.cSym(f.name)}(${params.join(', ')})`;
    });
  }

  decls() {
    return [
      'declare ptr @ruu_rt_alloc(i64)',
      'declare void @ruu_rt_set_args(i32, ptr)',
      'declare i32 @ruu_rt_main_on_big_stack(ptr, i32, ptr)',
      'declare i64 @ruu_rt_c_strlen(ptr)',
      'declare i1 @ruu_rt_c_bool(i64, ptr, i32, i32)',
      'declare ptr @ruu_rt_c_str(ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_c_strn(ptr, i64, ptr, i32, i32)',
      'declare i1 @ruu_rt_c_bool_arg(i64, ptr, i32, i32)',
      'declare i1 @ruu_rt_c_bool_field(i64, ptr, i32, i32)',
      ...this.cDecls(),
      'declare i32 @ruu_rt_main_result(ptr)',
      'declare ptr @ruu_std_core_err(ptr, ptr)',
      'declare ptr @ruu_std_core_ok_i64(i64)',
      'declare ptr @ruu_std_core_ok_f(double)',
      'declare ptr @ruu_std_core_ok_f_i(i64)',
      'declare ptr @ruu_std_core_ok_f_u(i64)',
      'declare ptr @ruu_std_core_bad_arg(ptr)',
      'declare ptr @ruu_std_core_to_int_u(i64)',
      'declare ptr @ruu_std_core_to_int_f(double)',
      'declare ptr @ruu_std_error_field(ptr, i64, i64)',
      'declare ptr @ruu_rt_vec_clone(ptr, ptr)',
      'declare void @ruu_rt_trap(ptr, i32, i32, ptr, ptr) noreturn',
      'declare ptr @ruu_rt_spawn_int64(ptr, i64)',
      'declare i64 @ruu_rt_join_int64(ptr, ptr, i32, i32)',
      'declare i64 @ruu_rt_task_await(ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_spawn_ptr(ptr, ptr, i32)',
      'declare ptr @ruu_rt_chan_new(i64, ptr, i32, i32)',
      'declare void @ruu_rt_chan_send(ptr, i64, ptr, i32, i32)',
      'declare i64 @ruu_rt_chan_recv(ptr, ptr, i32, i32)',
      'declare i32 @ruu_rt_chan_try_send(ptr, i64, ptr, i32, i32)',
      'declare ptr @ruu_rt_chan_try_recv(ptr, ptr, i32, i32)',
      'declare void @ruu_rt_chan_close(ptr, i32)',
      'declare ptr @ruu_rt_chan_clone_sender(ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_mchan_new(i64, ptr, i32, i32, i32)',
      'declare void @ruu_rt_mchan_send(ptr, ptr, ptr, i32, i32, i32)',
      'declare i32 @ruu_rt_mchan_try_send(ptr, ptr, ptr, i32, i32, i32)',
      'declare ptr @ruu_rt_mchan_recv(ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_mchan_try_recv(ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_copy_str(ptr)',
      'declare ptr @ruu_rt_copy_bytes(ptr)',
      'declare ptr @ruu_rt_abool_new(i32)',
      'declare i32 @ruu_rt_abool_load(ptr)',
      'declare void @ruu_rt_abool_store(ptr, i32)',
      'declare i32 @ruu_rt_abool_swap(ptr, i32)',
      'declare i32 @ruu_rt_abool_cas(ptr, i32, i32)',
      'declare ptr @ruu_rt_mutex_try_update(ptr, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_cell_new(i64)',
      'declare i64 @ruu_rt_atomic_load(ptr)',
      'declare void @ruu_rt_atomic_store(ptr, i64)',
      'declare i64 @ruu_rt_atomic_add(ptr, i64)',
      'declare i64 @ruu_rt_mutex_update(ptr, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_wipe_secret(ptr)',
      'declare void @ruu_rt_intop128(ptr, i32, i64, i64, i64, i64, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_neg128(ptr, i64, i64, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_to_string_i128(i64, i64, ptr)',
      'declare void @ruu_rt_cast_to_128(ptr, i64, ptr, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_cast_from_128(ptr, i64, i64, ptr, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_f64_to_int128(ptr, double, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_print(ptr)',
      'declare ptr @ruu_rt_i64_to_string(i64, ptr)',
      'declare ptr @ruu_rt_bool_to_string(i32)',
      'declare ptr @ruu_rt_concat(ptr, ptr)',
      'declare void @ruu_rt_free(ptr)',
      'declare void @ruu_rt_bytes_free(ptr)',
      'declare ptr @ruu_rt_append_local(ptr, ptr, ptr)',
      'declare void @ruu_rt_share_local(ptr)',
      'declare i32 @ruu_rt_streq(ptr, ptr)',
      'declare i64 @ruu_rt_len(ptr)',
      'declare i64 @ruu_rt_check_index(i64, i64, ptr, i32, i32)',
      'declare i64 @ruu_rt_intop(i32, i64, i64, ptr, ptr, i32, i32)',
      'declare i64 @ruu_rt_neg(i64, ptr, ptr, i32, i32)',
      'declare i64 @ruu_rt_cast(i64, ptr, ptr, ptr, i32, i32)',
      'declare void @ruu_rt_enter_call(ptr, i32, i32)',
      'declare void @ruu_rt_stack_trap(ptr, i32, i32) noreturn',
      `@ruu_call_depth = external ${this.wasm || this.noThreads ? '' : 'thread_local '}global i32`,
      `@ruu_stack_limit = external ${this.wasm || this.noThreads ? '' : 'thread_local '}global ptr`,
      'declare ptr @llvm.frameaddress.p0(i32)',
      'declare void @ruu_rt_leave_call()',
      'declare ptr @ruu_rt_dec_lit(i128, i64, i64)',
      'declare ptr @ruu_rt_dec_lit_str(ptr, i64, i64)',
      'declare ptr @ruu_rt_dec_op(i32, ptr, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_dec_neg(ptr)',
      'declare i32 @ruu_rt_dec_cmp(ptr, ptr)',
      'declare ptr @ruu_rt_dec_to_string(ptr)',
      'declare ptr @ruu_rt_dec_from_i64(i64, ptr, i64)',
      'declare i64 @ruu_rt_dec_to_int(ptr, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_dec_with_money(ptr, i64)',
      'declare ptr @ruu_rt_div_round(ptr, ptr, i64, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_f64_to_string(double)',
      'declare i64 @ruu_rt_f64_to_int(double, ptr, ptr, i32, i32)',
      'declare ptr @ruu_rt_vec_new()',
      'declare void @ruu_rt_vec_free(ptr)',
      'declare void @ruu_rt_vec_free_deep(ptr)',
      'declare void @ruu_rt_vec_free_elems(ptr)',
      'declare ptr @ruu_rt_vec_snapshot(ptr)',
      'declare ptr @ruu_rt_arr_snapshot(ptr, i64)',
      'declare ptr @ruu_rt_vec_from(ptr, i64)',
      'declare ptr @ruu_rt_vec_push_slot(ptr)',
      'declare ptr @ruu_rt_vec_get(ptr, i64)',
      'declare ptr @ruu_rt_vec_pop(ptr)',
      'declare ptr @ruu_rt_vec_set(ptr, i64, ptr, i32, i32)',
      'declare ptr @ruu_rt_vec_insert_slot(ptr, i64, ptr, i32, i32)',
      'declare ptr @ruu_rt_vec_remove(ptr, i64, ptr, i32, i32)',
      'declare ptr @ruu_rt_vec_tos(ptr, ptr)',
      'declare ptr @ruu_std_blk_tos(ptr, i64)',
      'declare i32 @ruu_std_blk_eq(ptr, ptr, i64)',
      'declare i32 @ruu_rt_vec_eq(ptr, ptr, ptr)',
      'declare ptr @ruu_rt_opt_tos(ptr, ptr)',
      'declare double @ruu_rt_dec_to_f64(ptr)',
      ...Object.values(STD_NATIVES).filter((n) => !n.c.startsWith('ruu_rt_')).map(stdNativeDecl),
      '',
    ];
  }

  globalConst(it) {
    const v = literalOf(it.value);
    if (!v) throw new UnsupportedByBackend('llvm', it, `const '${it.name}' is not a literal; only literal const values are in the llvm backend yet`);
    if (v.lty === 'ptr') this.consts.set(it.name, new V('ptr', this.stringGlobal(v.text), 'string', it.value.ty));
    else this.consts.set(it.name, v);
  }

  mangle(prefix, name) {
    return `${prefix}_${String(name).replace(/[^A-Za-z0-9_]/g, (c) => `$${c.charCodeAt(0).toString(16)}`)}`;
  }

  reg() { return `%t${++this.n}`; }
  block(p) { return `${p}${++this.labelN}`; }

  // A UTF-8 string literal as a private global, escaped the way LLVM's c"..." form wants.
  stringGlobal(s) {
    // Strings are NUL-terminated C strings here, so a literal with an embedded NUL would be silently
    // cut short (and an fs path built from it would name a different file). Refuse it, as
    // io::read_line and fs::read_text already refuse NUL input.
    if (s.includes('\0')) throw new UnsupportedByBackend('llvm', null, 'a string literal holds a NUL byte (\\u{0}), which a string cannot hold in the llvm and wasm backends');
    const hit = this.strings.get(s);
    if (hit) return hit;
    const bytes = Buffer.from(s, 'utf8');
    const esc = [];
    for (const b of bytes) {
      if (b >= 0x20 && b <= 0x7e && b !== 0x22 && b !== 0x5c) esc.push(String.fromCharCode(b));
      else esc.push(`\\${b.toString(16).toUpperCase().padStart(2, '0')}`);
    }
    const name = `@.str.${this.strings.size}`;
    this.globals.push(`${name} = private unnamed_addr constant [${bytes.length + 1} x i8] c"${esc.join('')}\\00"`);
    const operand = `getelementptr ([${bytes.length + 1} x i8], ptr ${name}, i64 0, i64 0)`;
    this.strings.set(s, operand);
    return operand;
  }

  // ---- type environment ----

  // Turns a type in syntax form into the resolved shape the codegen works with, or null
  // when it names something the backend does not represent (bytes, dyn, fn...).
  resolveSyntax(t, subst = null) {
    if (!t) return null;
    if (t.k) return t;
    if (t.type === 'NamedType') {
      if (subst && subst.has(t.name)) return subst.get(t.name);
      // Instance names are keyed exactly as the checker keys them: base<arg,arg>, each argument
      // spelled by ty.show (compiler/types/types.js). Spelling them here by hand drifted: an
      // array argument came out '[int64;3]' where the checker writes '[int64; 3]', so the instance
      // was never found and the type fell through to a prim named by its own text.
      const name = t.args && t.args.length ? `${t.name}<${t.args.map((a) => showType(this.resolveSyntax(a, subst))).join(',')}>` : t.name;
      if (this.env?.structs?.has(name)) return { k: 'named', kind: 'struct', name };
      if (this.env?.enums?.has(name)) return { k: 'named', kind: 'enum', name };
      if (this.items.structs.has(name)) return { k: 'named', kind: 'struct', name };
      if (this.items.enums.has(name)) return { k: 'named', kind: 'enum', name };
      const { base } = parseInstanceName(name);
      if (this.items.structs.has(base)) return { k: 'named', kind: 'struct', name };
      if (this.items.enums.has(base)) return { k: 'named', kind: 'enum', name };
      // A trait name in type position is a trait object: `let s: Shape` is `dyn Shape`.
      if (!t.args || !t.args.length) {
        if (this.env?.traits?.has?.(t.name) || this.env?.traitSigs?.has?.(t.name)) return { k: 'dyn', name: t.name };
      }
      return { k: 'prim', name: t.name === name ? t.name : name };
    }
    if (t.type === 'RefType') return { k: 'ref', mut: !!t.mut, inner: this.resolveSyntax(t.inner, subst) };
    if (t.type === 'OptionalType') return { k: 'opt', inner: this.resolveSyntax(t.inner, subst) };
    if (t.type === 'TupleType') return { k: 'tuple', elems: t.elems.map((x) => this.resolveSyntax(x, subst)) };
    if (t.type === 'DynType') return { k: 'dyn', name: t.name };
    if (t.type === 'FnType') return { k: 'fn', params: t.params.map((x) => this.resolveSyntax(x, subst)), ret: t.ret ? this.resolveSyntax(t.ret, subst) : { k: 'unit' } };
    if (t.type === 'ArrayType') return { k: 'array', elem: this.resolveSyntax(t.elem, subst), len: t.len };
    return null;
  }

  // The LLVM type for a resolved type object, refusing what the backend cannot represent.
  ltyChecked(ty, node, what) {
    const lty = llvmType(ty);
    if (!lty || lty === 'void') throw new UnsupportedByBackend('llvm', node, `${what} has a type this backend cannot represent (${describeType(ty)})`);
    if (ty?.k === 'prim' && !INT_TYPES.has(ty.name) && !WIDE_INTS.has(ty.name) && ty.name !== 'timestamp' && !['bool', 'string', 'secure_id', 'proof', 'verified', 'bytes', 'secret', ...DEC_TYPES, ...FLOAT_TYPES].includes(ty.name)) {
      throw new UnsupportedByBackend('llvm', node, `${what}: ${ty.name} is not in the llvm backend yet`);
    }
    if (ty?.k === 'named' && (ty.kind !== 'struct' && ty.kind !== 'enum') && ty.name !== 'Map' && ty.name !== 'StrSet' && ty.name !== 'StrMap') {
      throw new UnsupportedByBackend('llvm', node, `${what}: ${ty.name} is not in the llvm backend yet`);
    }
    // A reference to a trait object is a fat block [vtable, data]: representable, even
    // though a bare dyn value is not.
    if (ty?.k === 'ref' && ty.inner?.k === 'dyn') return lty;
    if (ty?.k === 'ref' || ty?.k === 'opt') {
      this.ltyChecked(ty.inner, node, what);
      return lty;
    }
    return lty;
  }

  // Field layout of a struct: declaration order, one 8-byte slot per field, with resolved
  // field types. Sources: the checker's env (resolved) and the program items (invariants).
  structInfo(name) {
    const hit = this.structInfoMemo.get(name);
    if (hit) return hit;
    const entry = this.env?.structs?.get(name);
    const item = this.items.structs.get(name) ?? this.items.structs.get(parseInstanceName(name).base);
    let fields;
    if (entry?.fields instanceof Map) {
      const order = item ? item.fields.map((f) => f.name) : [...entry.fields.keys()];
      fields = order.map((fname) => ({ name: fname, ty: entry.fields.get(fname) ?? null }));
    } else if (item) {
      const subst = this.substFor(item, name);
      fields = item.fields.map((f) => ({ name: f.name, ty: this.resolveSyntax(f.ty, subst) }));
    } else {
      throw new UnsupportedByBackend('llvm', null, `no struct named '${name}' is known to the llvm backend`);
    }
    for (const f of fields) {
      if (!f.ty || !llvmType(f.ty)) throw new UnsupportedByBackend('llvm', item, `field '${f.name}' of '${name}' has a type this backend cannot represent (${describeType(f.ty)})`);
      // A trait object stored inside an aggregate needs field-write coercion and
      // per-field clone, which this backend does not lower yet: refuse, never store a
      // raw struct pointer where a fat block is expected.
    }
    const info = { name, fields, invariants: item?.invariants ?? [], node: item ?? null };
    this.structInfoMemo.set(name, info);
    return info;
  }

  // Variant layout of an enum: declaration order, tag in slot 0, payloads from slot 1.
  enumInfo(name) {
    const hit = this.enumInfoMemo.get(name);
    if (hit) return hit;
    const entry = this.env?.enums?.get(name);
    const item = this.items.enums.get(name) ?? this.items.enums.get(parseInstanceName(name).base);
    let variants;
    if (entry?.variants instanceof Map) {
      variants = [...entry.variants.entries()].map(([vname, types]) => ({ name: vname, types }));
    } else if (item) {
      const subst = this.substFor(item, name);
      variants = item.variants.map((v) => ({ name: v.name, types: v.fields.map((f) => this.resolveSyntax(f, subst)) }));
    } else {
      throw new UnsupportedByBackend('llvm', null, `no enum named '${name}' is known to the llvm backend`);
    }
    for (const v of variants) {
      for (const t of v.types) {
        // A never payload is uninhabited: the variant can never be built, so its slot stays
        // zeroed and no LLVM type is needed for it (Result<never> from a bare core::err).
        if (t && t.k === 'never') continue;
        if (!t || !llvmType(t)) throw new UnsupportedByBackend('llvm', item, `payload of '${name}::${v.name}' has a type this backend cannot represent (${describeType(t)})`);
      }
    }
    // JsonValue carries a hidden third word (the interpreter keeps a float's source text there), so its block is always 3 words.
    const info = { name, variants, maxArity: Math.max(name === 'JsonValue' ? 2 : 0, ...variants.map((v) => v.types.length)) };
    this.enumInfoMemo.set(name, info);
    return info;
  }

  // Generic substitution for a fallback item lookup: Box<int32> with generics [T] maps T
  // to the parsed argument.
  substFor(item, instanceName) {
    const { args } = parseInstanceName(instanceName);
    const names = (item.generics ?? []).map((g) => g.name ?? g);
    const subst = new Map();
    names.forEach((n, i) => { if (args[i]) subst.set(n, this.resolveTypeName(args[i])); });
    return subst;
  }

  // The type-parameter substitution for a monomorphized fn instance such as
  // `show<Cat>` or a method on a generic aggregate (`Box<int32>::get`). The checker's
  // instance clones keep the template's annotations (`T`) in param/ret/let positions;
  // the resolved signature in env.fns pairs with them to bind each parameter, the way
  // the checker's own infer matches a declared type against a concrete one. Returns
  // null for a plain fn.
  fnSubstFor(f) {
    if (!this.fnSubstMemo) this.fnSubstMemo = new Map();
    if (this.fnSubstMemo.has(f)) return this.fnSubstMemo.get(f);
    let subst = null;
    const sig = f.kind === 'method'
      ? this.env?.methods?.get?.(f.owner)?.get?.(f.name)
      : (f.name.includes('<') ? this.env?.fns?.get?.(f.name) : null);
    if (sig && sig.params) {
      // The resolved signature pairs with the template annotations positionally;
      // matching them binds every type parameter the signature mentions.
      subst = new Map();
      f.params.forEach((p, i) => { if (p.ty && sig.params[i] && sig.params[i].ty) this.bindGenerics(subst, p.ty, sig.params[i].ty); });
      if (f.ret && sig.ret && sig.ret.k !== 'unit') this.bindGenerics(subst, f.ret, sig.ret);
    }
    this.fnSubstMemo.set(f, subst);
    return subst;
  }

  // Matches a template type in syntax form against the resolved type the checker gave
  // the instance, recording what each type parameter stands for.
  bindGenerics(subst, syn, res) {
    if (!syn || !res || typeof syn !== 'object' || syn.k) return;
    switch (syn.type) {
      case 'NamedType': {
        if (syn.name === 'Self') return;
        if (syn.args && syn.args.length) {
          if (res.k === 'named') {
            const rargs = parseInstanceName(res.name).args;
            syn.args.forEach((a, i) => { if (rargs[i]) this.bindGenerics(subst, a, this.resolveTypeName(rargs[i])); });
          }
          return;
        }
        if (subst.has(syn.name) || this.isConcreteTypeName(syn.name)) return;
        subst.set(syn.name, res);
        return;
      }
      case 'RefType': return this.bindGenerics(subst, syn.inner, res.k === 'ref' ? res.inner : null);
      case 'OptionalType': return this.bindGenerics(subst, syn.inner, res.k === 'opt' ? res.inner : null);
      case 'TupleType':
        if (res.k === 'tuple') syn.elems.forEach((a, i) => this.bindGenerics(subst, a, res.elems[i]));
        return;
      case 'ArrayType': return this.bindGenerics(subst, syn.elem, res.k === 'array' ? res.elem : null);
      case 'FnType':
        if (res.k === 'fn') {
          syn.params.forEach((a, i) => this.bindGenerics(subst, a, res.params[i]));
          if (syn.ret) this.bindGenerics(subst, syn.ret, res.ret);
        }
        return;
    }
  }

  isConcreteTypeName(name) {
    return INT_TYPES.has(name) || WIDE_INTS.has(name) || FLOAT_TYPES.has(name) || DEC_TYPES.has(name)
      || ['bool', 'string', 'secure_id', 'proof', 'verified', 'bytes', 'secret'].includes(name)
      || name.includes('<')
      || this.items.structs.has(name) || this.items.enums.has(name)
      || !!this.env?.structs?.has(name) || !!this.env?.enums?.has(name)
      || !!this.env?.traits?.has?.(name) || !!this.env?.traitSigs?.has?.(name);
  }

  // A type spelled the way the checker spells it: parseShownType below does the work, so the
  // inverse of ty.show is one function that a test can enumerate rather than a method that only
  // a full build reaches.
  resolveTypeName(name) {
    return parseShownType(
      name,
      (n) => !!(this.env?.structs?.has(n) || this.items.structs.has(n) || this.items.structs.has(parseInstanceName(n).base)),
      (n) => !!(this.env?.enums?.has(n) || this.items.enums.has(n) || this.items.enums.has(parseInstanceName(n).base)),
    );
  }

  // ---- generated helpers: to_string, equality, clone, invariants ----

  helper(key, make) {
    const hit = this.helperMemo.get(key);
    if (hit) return hit;
    const name = this.mangle('ruuh', key);
    this.helperMemo.set(key, name); // memoize first so recursive types can recurse
    make(name);
    return name;
  }

  // Deep copy of a fat block: clone the payload through the vtable's last slot into a
  // fresh box, keep the same vtable. Used wherever a dyn value is copied.
  dynCloneName(traitName) {
    return this.helper(`dynclone_${traitName}`, (fname) => {
      const methods = this.env?.traitSigs?.get?.(traitName);
      if (!methods) throw new UnsupportedByBackend('llvm', null, `copying a '${traitName}' trait object is not in the llvm backend yet`);
      const f = new LLFn(this);
      const vt = f.reg();
      f.ins(`  ${vt} = load ptr, ptr %v`);
      const da = f.reg();
      f.ins(`  ${da} = getelementptr i8, ptr %v, i64 8`);
      const data = f.reg();
      f.ins(`  ${data} = load ptr, ptr ${da}`);
      const ca = f.reg();
      f.ins(`  ${ca} = getelementptr ptr, ptr ${vt}, i64 ${methods.size}`);
      const cf = f.reg();
      f.ins(`  ${cf} = load ptr, ptr ${ca}`);
      // The payload slot holds the struct pointer; the clone helper takes that pointer.
      const payload = f.reg();
      f.ins(`  ${payload} = load ptr, ptr ${data}`);
      const nd = f.reg();
      f.ins(`  ${nd} = call ptr ${cf}(ptr ${payload})`);
      const nbox = f.reg();
      f.ins(`  ${nbox} = call ptr @ruu_rt_alloc(i64 8)`);
      f.ins(`  store ptr ${nd}, ptr ${nbox}`);
      const blk = f.reg();
      f.ins(`  ${blk} = call ptr @ruu_rt_alloc(i64 16)`);
      f.ins(`  store ptr ${vt}, ptr ${blk}`);
      const da2 = f.reg();
      f.ins(`  ${da2} = getelementptr i8, ptr ${blk}, i64 8`);
      f.ins(`  store ptr ${nbox}, ptr ${da2}`);
      f.ins(`  ret ptr ${blk}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
    });
  }

  // The vtable global for a (struct, trait) pair: one fn pointer per trait method, in
  // trait-declaration order. Impl methods point at their compiled bodies; a method the
  // struct does not override points at a compiled default (see defaultMethodFn).
  vtableGlobal(structName, traitName, node) {
    const key = `vt_${structName}::${traitName}`;
    const hit = this.helperMemo.get(key);
    if (hit) return hit;
    const gname = this.mangle('ruuv', `${structName}::${traitName}`);
    // Memoize before emitting: a default body can dispatch back through this vtable.
    this.helperMemo.set(key, gname);
    const methods = this.env?.traitSigs?.get?.(traitName);
    if (!methods) throw new UnsupportedByBackend('llvm', node, `no trait named '${traitName}' is known to the llvm backend`);
    const entries = [];
    for (const [mname, msig] of methods) {
      const impl = this.fnTypes.get(`${structName}::${mname}`);
      if (impl) { entries.push(`ptr @${impl.name}`); continue; }
      if (msig.node && msig.node.body) { entries.push(`ptr @${this.defaultMethodFn(structName, traitName, mname, msig)}`); continue; }
      throw new UnsupportedByBackend('llvm', node, `'${structName}' provides no '${traitName}::${mname}' for the llvm backend`);
    }
    // The last slot is the payload clone function, used when a by-value trait object
    // is copied (value semantics); dynClone loads it at index methods.size.
    entries.push(`ptr @${this.cloneName({ k: 'named', kind: 'struct', name: structName })}`);
    this.globals.push(`@${gname} = private unnamed_addr constant [${entries.length} x ptr] [${entries.join(', ')}]`);
    return gname;
  }

  // A trait's default method body compiled for one (struct, trait) pair. The body was
  // checked with self as &dyn Trait (a dyn value has no fields, only method calls), so
  // the generated function rebuilds a fat block around the payload pointer it
  // receives; method calls on self then dispatch through the vtable, which is what the
  // interpreter's late binding does.
  defaultMethodFn(structName, traitName, mname, msig) {
    const key = `dm_${structName}::${traitName}::${mname}`;
    const hit = this.helperMemo.get(key);
    if (hit) return hit;
    const fname = this.mangle('ruud', key);
    this.helperMemo.set(key, fname);
    const selfTy = msig.params[0].ty;
    const rest = msig.params.slice(1);
    const paramLtys = rest.map((p) => this.ltyChecked(p.ty, msig.node, `parameter '${p.name}'`));
    const retLty = llvmType(msig.ret);
    if (!retLty) throw new UnsupportedByBackend('llvm', msig.node, `the result of '${traitName}::${mname}' has a type this backend cannot represent`);
    const sub = new FnGen(this);
    sub.file = msig.node.file ?? 'main.ruu';
    sub.promote = new Set();
    sub.sig = { name: fname, ret: { lty: retLty, ty: msig.ret }, params: [{ lty: 'ptr', ty: null }, ...rest.map((p, i) => ({ lty: paramLtys[i], ty: p.ty }))] };
    const vt = this.vtableGlobal(structName, traitName, msig.node);
    const blk = sub.reg();
    sub.ins(`  ${blk} = call ptr @ruu_rt_alloc(i64 16)`);
    sub.ins(`  store ptr @${vt}, ptr ${blk}`);
    const da = sub.reg();
    sub.ins(`  ${da} = getelementptr i8, ptr ${blk}, i64 8`);
    sub.ins(`  store ptr %p_self, ptr ${da}`);
    sub.bindLocal('self', new V('ptr', blk, null, selfTy));
    rest.forEach((p, i) => sub.bindLocal(p.name, new V(paramLtys[i], `%p_${p.name}`, typeName(p.ty), p.ty)));
    sub.enterCall(msig.node);
    sub.body(msig.node.body);
    if (!sub.terminated) {
      if (retLty === 'void') sub.ins('  ret void');
      else sub.ins(`  ret ${retLty} ${retLty === 'i1' ? '0' : retLty === 'ptr' ? 'null' : '0'}`);
    }
    sub.blocks.push(`${sub.curLabel}:`);
    sub.blocks.push(...sub.cur);
    const paramsText = ['ptr %p_self', ...rest.map((p, i) => `${paramLtys[i]} %p_${p.name}`)].join(', ');
    this.helpers.push(`define ${retLty} @${fname}(${paramsText}) {\n${sub.blocks.join('\n')}\n}`);
    return fname;
  }

  // Name of the function rendering a value of this type the way the interpreter's
  // show() does. Primitives go through the C runtime directly; aggregates get a
  // generated function.
  tosName(ty) {
    return this.helper(`tos_${typeKey(ty)}`, (fname) => this.makeTos(fname, ty));
  }

  eqName(ty) {
    return this.helper(`eq_${typeKey(ty)}`, (fname) => this.makeEq(fname, ty));
  }

  // deep: core::clone copies Vecs too (a plain by-value copy moves them). Used only there.
  cloneName(ty, deep = false) {
    return this.helper(`${deep ? 'dclone' : 'clone'}_${typeKey(ty)}`, (fname) => this.makeClone(fname, ty, deep));
  }

  invName(structName) {
    return this.helper(`inv_${structName}`, (fname) => this.makeInv(fname, structName));
  }

  // Renders one slot of a value: how a field, payload or element becomes a string.
  tosSlot(f, ptrText, offset, ty) {
    if (ty && ty.k === 'unit') return this.stringGlobal('()'); // the payload of Ok(()) has no slot
    if (ty && ty.k === 'never') return this.stringGlobal('never'); // uninhabited: the variant holding it can never exist
    const lty = llvmType(ty);
    const addr = slotAddr(f, ptrText, offset, ty);
    const val = f.reg();
    f.ins(`  ${val} = load ${lty}, ptr ${addr}`);
    return this.tosValue(f, val, lty, ty);
  }

  tosValue(f, valText, lty, ty) {
    if (isStdBlockTy(ty)) {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_std_blk_tos(ptr ${valText}, i64 ${blkKind(ty)})`);
      return r;
    }
    if (lty === 'i128') {
      const [lo, sh, hi, r] = [f.reg(), f.reg(), f.reg(), f.reg()];
      f.ins(`  ${lo} = trunc i128 ${valText} to i64`);
      f.ins(`  ${sh} = lshr i128 ${valText}, 64`);
      f.ins(`  ${hi} = trunc i128 ${sh} to i64`);
      f.ins(`  ${r} = call ptr @ruu_rt_to_string_i128(i64 ${lo}, i64 ${hi}, ptr ${this.stringGlobal(typeName(ty) ?? 'int128')})`);
      return r;
    }
    if (lty === 'i64') {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_i64_to_string(i64 ${valText}, ptr ${this.stringGlobal(typeName(ty) ?? 'int64')})`);
      return r;
    }
    if (lty === 'i1') {
      const w = f.reg();
      f.ins(`  ${w} = zext i1 ${valText} to i32`);
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_bool_to_string(i32 ${w})`);
      return r;
    }
    if (lty === 'double') {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_f64_to_string(double ${valText})`);
      return r;
    }
    if (typeName(ty) === 'string' || typeName(ty) === 'secure_id') return valText; // a secure_id is held as its 32 hex characters
    if (BYTES_LIKE.has(typeName(ty))) {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_std_crypto_to_hex(ptr ${valText})`);
      return r;
    }
    if (typeName(ty) === 'secret') throw new UnsupportedByBackend('llvm', null, 'to_string for a secret is not in the llvm backend');
    if (ty && ty.k === 'opt') {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_opt_tos(ptr ${valText}, ptr @${this.slotTosName(ty.inner)})`);
      return r;
    }
    if (isVecTy(ty)) {
      const elem = this.vecElemOf(ty);
      if (!elem) throw new UnsupportedByBackend('llvm', null, `to_string for ${describeType(ty)} is not in the llvm backend yet`);
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_vec_tos(ptr ${valText}, ptr @${this.slotTosName(elem)})`);
      return r;
    }
    if (isDecType(ty)) {
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_dec_to_string(ptr ${valText})`);
      return r;
    }
    const r = f.reg();
    f.ins(`  ${r} = call ptr @${this.tosName(ty)}(ptr ${valText})`);
    return r;
  }

  concatChain(f, parts) {
    let acc = null, accIsConcat = false;
    for (const p of parts) {
      const operand = typeof p === 'string' && p.startsWith('@lit:') ? this.stringGlobal(p.slice(5)) : p;
      if (acc === null) { acc = operand; continue; }
      const r = f.reg();
      f.ins(`  ${r} = call ptr @ruu_rt_concat(ptr ${acc}, ptr ${operand})`);
      if (accIsConcat) f.ins(`  call void @ruu_rt_free(ptr ${acc})`); // a previous concat result, private to this chain
      acc = r; accIsConcat = true;
    }
    return acc;
  }

  makeTos(fname, ty) {
    const f = new LLFn(this);
    if (ty.k === 'named' && ty.kind === 'struct') {
      const info = this.structInfo(ty.name);
      const parts = [`@lit:${info.name} { `];
      info.fields.forEach((field, i) => {
        parts.push(`@lit:${field.name}: `);
        parts.push(this.tosSlot(f, '%v', i, field.ty));
        parts.push(`@lit:${i === info.fields.length - 1 ? ' }' : ', '}`);
      });
      const out = this.concatChain(f, parts);
      f.ins(`  ret ptr ${out}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
      return;
    }
    if (ty.k === 'named' && ty.kind === 'enum') {
      const info = this.enumInfo(ty.name);
      const tagAddr = f.reg();
      f.ins(`  ${tagAddr} = getelementptr i8, ptr %v, i64 0`);
      const tag = f.reg();
      f.ins(`  ${tag} = load i64, ptr ${tagAddr}`);
      const endB = f.block('tos.end');
      const incoming = [];
      info.variants.forEach((variant, k) => {
        const c = f.reg();
        f.ins(`  ${c} = icmp eq i64 ${tag}, ${k}`);
        const thisB = f.block('tos.variant'), nextB = f.block('tos.next');
        f.ins(`  br i1 ${c}, label %${thisB}, label %${nextB}`);
        f.terminated = true;
        f.startBlock(thisB);
        // The interpreter prints every Result<T> as plain 'Result'; other generic enums keep their type arguments.
        const shown = String(info.name).startsWith('Result<') ? 'Result' : info.name;
        const parts = [`@lit:${shown}::${variant.name}`];
        if (variant.types.length) {
          parts.push('@lit:(');
          variant.types.forEach((pt, i) => {
            parts.push(this.tosSlot(f, '%v', 1 + i, pt));
            parts.push(`@lit:${i === variant.types.length - 1 ? ')' : ', '}`);
          });
        }
        const out = this.concatChain(f, parts);
        const fromB = f.curLabel;
        f.br(endB);
        incoming.push(`[ ${out}, %${fromB} ]`);
        f.startBlock(nextB);
      });
      // A tag outside the declared variants is a broken value, not a printable one.
      f.ins(`  call void @ruu_rt_trap(ptr ${this.stringGlobal('')}, i32 0, i32 0, ptr ${this.stringGlobal('internal')}, ptr ${this.stringGlobal(`invalid tag in ${info.name}`)})`);
      f.ins('  unreachable');
      f.terminated = true;
      f.startBlock(endB);
      const r = f.reg();
      f.ins(`  ${r} = phi ptr ${incoming.join(', ')}`);
      f.ins(`  ret ptr ${r}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
      return;
    }
    if (ty.k === 'tuple') {
      const parts = ['@lit:('];
      ty.elems.forEach((el, i) => {
        parts.push(this.tosSlot(f, '%v', i, el));
        parts.push(`@lit:${i === ty.elems.length - 1 ? ')' : ', '}`);
      });
      const out = this.concatChain(f, parts);
      f.ins(`  ret ptr ${out}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
      return;
    }
    if (ty.k === 'array') {
      const len = Number(ty.len);
      const parts = ['@lit:['];
      for (let i = 0; i < len; i++) {
        parts.push(this.tosSlot(f, '%v', i, ty.elem));
        parts.push(`@lit:${i === len - 1 ? ']' : ', '}`);
      }
      const out = this.concatChain(f, parts);
      f.ins(`  ret ptr ${out}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
      return;
    }
    throw new UnsupportedByBackend('llvm', null, `to_string for ${describeType(ty)} is not in the llvm backend yet`);
  }

  // The element type of a Vec<T> instance, from the checker's instance table.
  vecElemOf(ty) {
    if (!ty || ty.k !== 'named' || !isVecTy(ty)) return null;
    const info = this.env?.instanceInfo?.get?.(ty.name);
    return info && info.base === 'Vec' ? info.args[0] : null;
  }

  // to_string for one 8-byte slot holding a value of type elem: load and format.
  slotTosName(elem) {
    return this.helper(`tos_slot_${typeKey(elem)}`, (fname) => {
      const f = new LLFn(this);
      const lty = llvmType(elem);
      const val = f.reg();
      f.ins(`  ${val} = load ${lty}, ptr %slot`);
      const out = this.tosValue(f, val, lty, elem);
      f.ins(`  ret ptr ${out}`);
      this.helpers.push(f.done(`define ptr @${fname}(ptr %slot)`));
    });
  }

  // Equality of two slots holding values of type elem.
  slotEqName(elem) {
    return this.helper(`eq_slot_${typeKey(elem)}`, (fname) => {
      const f = new LLFn(this);
      const r = this.eqSlot(f, '%a', '%b', 0, elem);
      // The C runtime calls this through int32_t (*)(...): an i1 return would leave the high
      // bits of eax undefined, so it comes back as a full i32.
      const w = f.reg();
      f.ins(`  ${w} = zext i1 ${r} to i32`);
      f.ins(`  ret i32 ${w}`);
      this.helpers.push(f.done(`define i32 @${fname}(ptr %a, ptr %b)`));
    });
  }

  // One slot compared for equality, as i1.
  eqSlot(f, a, b, offset, ty) {
    if (ty && (ty.k === 'dyn' || (ty.k === 'opt' && containsBareDyn(ty.inner)))) throw new UnsupportedByBackend('llvm', null, 'comparing trait objects is not in the llvm backend yet');
    if (ty && ty.k === 'never') {
      // Two never payloads cannot exist, so they are equal; this block is unreachable anyway.
      const r = f.reg();
      f.ins(`  ${r} = icmp eq i64 0, 0`);
      return r;
    }
    const lty = llvmType(ty);
    const [va, vb] = [f.reg(), f.reg()];
    const addrA = slotAddr(f, a, offset, ty);
    const addrB = slotAddr(f, b, offset, ty);
    f.ins(`  ${va} = load ${lty}, ptr ${addrA}`);
    f.ins(`  ${vb} = load ${lty}, ptr ${addrB}`);
    if (lty === 'double') {
      const r = f.reg();
      f.ins(`  ${r} = fcmp oeq double ${va}, ${vb}`);
      return r;
    }
    return this.eqValue(f, va, vb, lty, ty);
  }

  eqValue(f, va, vb, lty, ty) {
    if (isStdBlockTy(ty)) {
      const c = f.reg();
      f.ins(`  ${c} = call i32 @ruu_std_blk_eq(ptr ${va}, ptr ${vb}, i64 ${blkKind(ty)})`);
      const r = f.reg();
      f.ins(`  ${r} = icmp ne i32 ${c}, 0`);
      return r;
    }
    if (lty === 'i64' || lty === 'i1' || lty === 'i128') {
      const r = f.reg();
      f.ins(`  ${r} = icmp eq ${lty} ${va}, ${vb}`);
      return r;
    }
    if (BYTES_LIKE.has(typeName(ty))) {
      const c = f.reg();
      f.ins(`  ${c} = call i32 @ruu_std_bytes_eq(ptr ${va}, ptr ${vb})`);
      const r = f.reg();
      f.ins(`  ${r} = icmp ne i32 ${c}, 0`);
      return r;
    }
    if (typeName(ty) === 'secret') throw new UnsupportedByBackend('llvm', null, 'equality on a secret is not in the llvm backend (use crypto::secret_eq)');
    if (typeName(ty) === 'string' || typeName(ty) === 'secure_id') {
      const c = f.reg();
      f.ins(`  ${c} = call i32 @ruu_rt_streq(ptr ${va}, ptr ${vb})`);
      const r = f.reg();
      f.ins(`  ${r} = icmp ne i32 ${c}, 0`);
      return r;
    }
    if (isDecType(ty)) {
      const c = f.reg();
      f.ins(`  ${c} = call i32 @ruu_rt_dec_cmp(ptr ${va}, ptr ${vb})`);
      const r = f.reg();
      f.ins(`  ${r} = icmp eq i32 ${c}, 0`);
      return r;
    }
    const r = f.reg();
    f.ins(`  ${r} = call i1 @${this.eqName(ty)}(ptr ${va}, ptr ${vb})`);
    return r;
  }

  makeEq(fname, ty) {
    const f = new LLFn(this);
    if (isVecTy(ty)) {
      const elem = this.vecElemOf(ty);
      if (!elem) throw new UnsupportedByBackend('llvm', null, `equality for ${describeType(ty)} is not in the llvm backend yet`);
      const c = f.reg();
      f.ins(`  ${c} = call i32 @ruu_rt_vec_eq(ptr %a, ptr %b, ptr @${this.slotEqName(elem)})`);
      const r = f.reg();
      f.ins(`  ${r} = icmp ne i32 ${c}, 0`);
      f.ins(`  ret i1 ${r}`);
      this.helpers.push(f.done(`define i1 @${fname}(ptr %a, ptr %b)`));
      return;
    }
    if (ty.k === 'opt') {
      // none equals none; a value equals a value when what they hold is equal. An optional is
      // null or a one-word box holding the payload.
      if (containsBareDyn(ty.inner)) throw new UnsupportedByBackend('llvm', null, 'comparing trait objects is not in the llvm backend yet');
      const inner = llvmType(ty.inner);
      const [na, nb, both, either] = [f.reg(), f.reg(), f.reg(), f.reg()];
      f.ins(`  ${na} = icmp eq ptr %a, null`);
      f.ins(`  ${nb} = icmp eq ptr %b, null`);
      f.ins(`  ${both} = and i1 ${na}, ${nb}`);
      f.ins(`  ${either} = or i1 ${na}, ${nb}`);
      const noneB = f.block('eq.none'), valB = f.block('eq.val');
      f.ins(`  br i1 ${either}, label %${noneB}, label %${valB}`);
      f.terminated = true;
      f.startBlock(noneB);
      f.ins(`  ret i1 ${both}`);
      f.terminated = true;
      f.startBlock(valB);
      const [xa, xb] = [f.reg(), f.reg()];
      f.ins(`  ${xa} = load ${inner}, ptr %a`);
      f.ins(`  ${xb} = load ${inner}, ptr %b`);
      let res;
      if (inner === 'double') { res = f.reg(); f.ins(`  ${res} = fcmp oeq double ${xa}, ${xb}`); }
      else res = this.eqValue(f, xa, xb, inner, ty.inner);
      f.ins(`  ret i1 ${res}`);
      this.helpers.push(f.done(`define i1 @${fname}(ptr %a, ptr %b)`));
      return;
    }
    const andChain = (cmps) => {
      let acc = null;
      for (const c of cmps) {
        if (acc === null) { acc = c; continue; }
        const r = f.reg();
        f.ins(`  ${r} = and i1 ${acc}, ${c}`);
        acc = r;
      }
      return acc ?? '1';
    };
    if (ty.k === 'named' && ty.kind === 'struct') {
      const info = this.structInfo(ty.name);
      const out = andChain(info.fields.map((field, i) => this.eqSlot(f, '%a', '%b', i, field.ty)));
      f.ins(`  ret i1 ${out}`);
      this.helpers.push(f.done(`define i1 @${fname}(ptr %a, ptr %b)`));
      return;
    }
    if (ty.k === 'named' && ty.kind === 'enum') {
      const info = this.enumInfo(ty.name);
      const [ta, tb, va, vb] = [f.reg(), f.reg(), f.reg(), f.reg()];
      f.ins(`  ${ta} = getelementptr i8, ptr %a, i64 0`);
      f.ins(`  ${tb} = getelementptr i8, ptr %b, i64 0`);
      f.ins(`  ${va} = load i64, ptr ${ta}`);
      f.ins(`  ${vb} = load i64, ptr ${tb}`);
      const same = f.reg();
      f.ins(`  ${same} = icmp eq i64 ${va}, ${vb}`);
      const dispatchB = f.block('eq.dispatch'), falseB = f.block('eq.false'), endB = f.block('eq.end');
      f.ins(`  br i1 ${same}, label %${dispatchB}, label %${falseB}`);
      f.terminated = true;
      f.startBlock(dispatchB);
      const incoming = [];
      info.variants.forEach((variant, k) => {
        const c = f.reg();
        f.ins(`  ${c} = icmp eq i64 ${va}, ${k}`);
        const thisB = f.block('eq.variant'), nextB = f.block('eq.next');
        f.ins(`  br i1 ${c}, label %${thisB}, label %${nextB}`);
        f.terminated = true;
        f.startBlock(thisB);
        const out = andChain(variant.types.map((pt, i) => this.eqSlot(f, '%a', '%b', 1 + i, pt)));
        const fromB = f.curLabel;
        f.br(endB);
        incoming.push(`[ ${out}, %${fromB} ]`);
        f.startBlock(nextB);
      });
      f.br(falseB);
      f.startBlock(falseB);
      f.br(endB);
      f.startBlock(endB);
      const r = f.reg();
      f.ins(`  ${r} = phi i1 ${incoming.join(', ')}${incoming.length ? ', ' : ''}[ 0, %${falseB} ]`);
      f.ins(`  ret i1 ${r}`);
      this.helpers.push(f.done(`define i1 @${fname}(ptr %a, ptr %b)`));
      return;
    }
    if (ty.k === 'tuple' || ty.k === 'array') {
      const elems = ty.k === 'tuple' ? ty.elems : Array(Number(ty.len)).fill(ty.elem);
      const out = andChain(elems.map((el, i) => this.eqSlot(f, '%a', '%b', i, el)));
      f.ins(`  ret i1 ${out}`);
      this.helpers.push(f.done(`define i1 @${fname}(ptr %a, ptr %b)`));
      return;
    }
    throw new UnsupportedByBackend('llvm', null, `equality for ${describeType(ty)} is not in the llvm backend yet`);
  }

  // A deep copy, matching the interpreter's clone: aggregate slots are copied
  // recursively, word slots by value.
  makeClone(fname, ty, deep = false) {
    const f = new LLFn(this);
    const copies = (t) => isAggType(t) && (deep || !isVecTy(t));
    if (deep && isVecTy(ty)) {
      const elem = this.vecElemOf(ty);
      if (elem && elem.k === 'opt' && (isAggType(elem.inner) || isVecTy(elem.inner))) throw new UnsupportedByBackend('llvm', null, 'clone of a Vec of optionals holding aggregates is not in the llvm backend yet');
      if (elem && elem.k === 'opt' && containsBareDyn(elem.inner)) throw new UnsupportedByBackend('llvm', null, 'clone of a Vec of optionals holding trait objects is not in the llvm backend yet');
      const elemClone = elem && isAggType(elem) ? `@${this.cloneName(elem, true)}` : elem && elem.k === 'dyn' ? `@${this.dynCloneName(elem.name)}` : 'null';
      f.ins(`  %out = call ptr @ruu_rt_vec_clone(ptr %v, ptr ${elemClone})`);
      f.ins('  ret ptr %out');
      this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
      return;
    }
    const slots = (t) => {
      if (t.k === 'tuple') return t.elems;
      if (t.k === 'array') return Array(Number(t.len)).fill(t.elem);
      return null;
    };
    const cloneSlot = (offset, slotTy) => {
      const lty = slotTy && slotTy.k === 'never' ? 'i64' : llvmType(slotTy); // a never slot holds the zero placeholder
      if (isWideTy(slotTy)) {
        const src = slotAddr(f, '%v', offset, slotTy);
        const wv = f.reg();
        f.ins(`  ${wv} = load i128, ptr ${src}`);
        const cell = f.reg();
        f.ins(`  ${cell} = call ptr @ruu_rt_alloc(i64 16)`);
        f.ins(`  store i128 ${wv}, ptr ${cell}`);
        const oa = f.reg();
        f.ins(`  ${oa} = getelementptr i8, ptr %out, i64 ${offset * 8}`);
        f.ins(`  store ptr ${cell}, ptr ${oa}`);
        return;
      }
      const addr = f.reg();
      f.ins(`  ${addr} = getelementptr i8, ptr %v, i64 ${offset * 8}`);
      const val = f.reg();
      f.ins(`  ${val} = load ${lty}, ptr ${addr}`);
      if (deep && slotTy.k === 'opt' && (isAggType(slotTy.inner) || isVecTy(slotTy.inner))) throw new UnsupportedByBackend('llvm', null, 'clone of an optional holding an aggregate is not in the llvm backend yet');
      if (deep && slotTy.k === 'opt' && containsBareDyn(slotTy.inner)) throw new UnsupportedByBackend('llvm', null, 'clone of an optional holding a trait object is not in the llvm backend yet');
      const dynSlot = slotTy.k === 'dyn';
      const copied = copies(slotTy) || dynSlot ? f.reg() : val;
      if (copies(slotTy)) f.ins(`  ${copied} = call ptr @${this.cloneName(slotTy, deep)}(ptr ${val})`);
      if (dynSlot) f.ins(`  ${copied} = call ptr @${this.dynCloneName(slotTy.name)}(ptr ${val})`);
      const outAddr = f.reg();
      f.ins(`  ${outAddr} = getelementptr i8, ptr %out, i64 ${offset * 8}`);
      f.ins(`  store ${lty} ${copied}, ptr ${outAddr}`);
    };
    let nslots;
    if (ty.k === 'named' && ty.kind === 'struct') {
      const info = this.structInfo(ty.name);
      nslots = Math.max(1, info.fields.length);
      f.ins(`  %out = call ptr @ruu_rt_alloc(i64 ${nslots * 8})`);
      info.fields.forEach((field, i) => cloneSlot(i, field.ty));
    } else if (ty.k === 'named' && ty.kind === 'enum') {
      const info = this.enumInfo(ty.name);
      nslots = 1 + info.maxArity;
      f.ins(`  %out = call ptr @ruu_rt_alloc(i64 ${nslots * 8})`);
      // Shallow-copy every slot first, then deep-copy the live variant's aggregate
      // payloads. Slots past the variant's arity hold whatever the constructor left;
      // copying them shallowly keeps them unreachable, as they were.
      for (let i = 0; i < nslots; i++) {
        const addr = f.reg();
        f.ins(`  ${addr} = getelementptr i8, ptr %v, i64 ${i * 8}`);
        const val = f.reg();
        f.ins(`  ${val} = load i64, ptr ${addr}`);
        const outAddr = f.reg();
        f.ins(`  ${outAddr} = getelementptr i8, ptr %out, i64 ${i * 8}`);
        f.ins(`  store i64 ${val}, ptr ${outAddr}`);
      }
      const tagAddr = f.reg();
      f.ins(`  ${tagAddr} = getelementptr i8, ptr %v, i64 0`);
      const tag = f.reg();
      f.ins(`  ${tag} = load i64, ptr ${tagAddr}`);
      const endB = f.block('clone.end');
      info.variants.forEach((variant, k) => {
        if (!variant.types.some((t) => isAggType(t) || isWideTy(t) || (deep && t.k === 'opt'))) return;
        const c = f.reg();
        f.ins(`  ${c} = icmp eq i64 ${tag}, ${k}`);
        const thisB = f.block('clone.variant'), nextB = f.block('clone.next');
        f.ins(`  br i1 ${c}, label %${thisB}, label %${nextB}`);
        f.terminated = true;
        f.startBlock(thisB);
        variant.types.forEach((pt, i) => { if (copies(pt) || isWideTy(pt) || (deep && pt.k === 'opt')) cloneSlot(1 + i, pt); });
        f.br(endB);
        f.startBlock(nextB);
      });
      if (!f.terminated) f.br(endB);
      f.startBlock(endB);
    } else if (slots(ty)) {
      const elems = slots(ty);
      nslots = Math.max(1, elems.length);
      f.ins(`  %out = call ptr @ruu_rt_alloc(i64 ${nslots * 8})`);
      elems.forEach((el, i) => cloneSlot(i, el));
    } else {
      throw new UnsupportedByBackend('llvm', null, `clone for ${describeType(ty)} is not in the llvm backend yet`);
    }
    f.ins('  ret ptr %out');
    this.helpers.push(f.done(`define ptr @${fname}(ptr %v)`));
  }

  // The invariant check of a struct: each field is bound by name, the invariant
  // expressions are evaluated, and all of them must hold.
  makeInv(fname, structName) {
    const info = this.structInfo(structName);
    const inner = new FnGen(this);
    const text = inner.runCustom(`define i1 @${fname}(ptr %self)`, 'i1', (fg) => {
      info.fields.forEach((field, i) => {
        const addr = slotAddr(fg, '%self', i, field.ty);
        fg.scope.set(field.name, { ptr: addr, lty: llvmType(field.ty), ruuTy: typeName(field.ty), ty: field.ty });
      });
      let acc = null;
      for (const inv of info.invariants) {
        const c = fg.expr(inv);
        if (c.lty !== 'i1') throw new UnsupportedByBackend('llvm', inv, `an invariant of '${structName}' is not a bool`);
        if (acc === null) { acc = c.text; continue; }
        const r = fg.reg();
        fg.ins(`  ${r} = and i1 ${acc}, ${c.text}`);
        acc = r;
      }
      fg.ins(`  ret i1 ${acc ?? '1'}`);
      fg.terminated = true;
    });
    this.helpers.push(text);
  }
}

// Does this type store a trait object by value anywhere inside it?
function containsBareDyn(ty) {
  if (!ty) return false;
  if (ty.k === 'dyn') return true;
  if (ty.k === 'opt') return containsBareDyn(ty.inner);
  if (ty.k === 'tuple') return ty.elems.some(containsBareDyn);
  if (ty.k === 'array') return containsBareDyn(ty.elem);
  return false;
}

// Collect the Old nodes inside contract expressions (same walk as the interpreter's).
function walkOldNodes(n, out) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { n.forEach((x) => walkOldNodes(x, out)); return; }
  if (n.type === 'Old') out.push(n);
  for (const [k, v] of Object.entries(n)) if (k !== 'ty') walkOldNodes(v, out);
}

// A canonical string for a type, used to memoize generated helpers.
function typeKey(ty) {
  if (!ty) return 'unit';
  if (ty.k === 'prim') return ty.name;
  if (ty.k === 'named') return `${ty.kind}:${ty.name}`;
  if (ty.k === 'tuple') return `(${ty.elems.map(typeKey).join(',')})`;
  if (ty.k === 'array') return `[${typeKey(ty.elem)};${ty.len}]`;
  if (ty.k === 'dyn') return `dyn ${ty.name}`;
  if (ty.k === 'fn') return `fn(${ty.params.map(typeKey).join(',')})->${typeKey(ty.ret)}`;
  return ty.k ?? 'unknown';
}

// ---- one function body ----
//
// Instructions accumulate in `cur`; startBlock closes the open block. Locals are
// allocas, so no SSA construction is needed for variables. this.curStmt tracks the
// statement being compiled: every trap the emitted code can raise names that statement's
// position, which is what the interpreter and the js backend report.
class FnGen {
  constructor(gen) {
    this.g = gen;
    this.blocks = [];
    this.cur = [];
    this.curLabel = 'entry';
    this.terminated = false;
    this.scope = new Map(); // name -> {ptr, lty, ruuTy, ty}
    this.loops = []; // {breakTo, continueTo}
    this.shields = []; // per compile-time scope: [name] of shield-let bindings to wipe at scope exit; run() seeds the base scope
    this.file = 'main.ruu';
    this.curStmt = null;
    this.sig = null;
  }

  // A call into a C library (extern "C"). Ruu integers are i64 in the IR, so each is cut to
  // its C width here (with the sign or zero extension attribute the C ABI expects for the
  // narrow ones) and widened again on return. A string goes as (pointer, byte length) with
  // no NUL needed; a bool is one byte and must come back 0 or 1.
  cCall(sig, e) {
    const cw = (n) => (n === 'bool' ? 8 : /^u?int(\d+)$/.exec(n)?.[1] ? Number(/^u?int(\d+)$/.exec(n)[1]) : 0);
    const parts = [];
    sig.cabi.params.forEach((pn, i) => {
      if (pn.startsWith('callback:')) {
        // A callback crosses as a plain C function pointer: a static thunk that converts the C
        // arguments and calls the Ruu fn (no closure capture, so the pointer stays valid for
        // the C side's whole lifetime). An extern "C" fn passes as-is; closures and methods
        // cannot cross because there is no captured environment slot in a C call.
        const a = e.args[i];
        if (!a || a.type !== 'Path' || (a.segments ?? []).length !== 1) throw new UnsupportedByBackend('llvm', a, 'an extern "C" callback argument must be a top-level fn name (closures and method values cannot cross the C ABI)');
        const name = a.segments[0];
        if (this.scope.has(name)) throw new UnsupportedByBackend('llvm', a, `extern "C" callback '${name}' is a local variable here (closures cannot cross the C ABI; pass a top-level fn)`);
        const fsig = this.g.fnTypes.get(name);
        if (!fsig) throw new UnsupportedByBackend('llvm', a, `extern "C" callback '${name}' is not a top-level fn`);
        if (fsig.cabi) { parts.push({ t: 'ptr', v: `@${this.g.cSym(name)}` }); return; }
        if (this.g.externList?.some((x) => x.name === name)) throw new UnsupportedByBackend('llvm', a, `extern "js" fn '${name}' cannot be a C callback (there is no JS host on the native backend)`);
        parts.push({ t: 'ptr', v: `@${this.g.cThunk(name, fsig, pn.slice(9), this.loc(a))}` });
        return;
      }
      if (pn.startsWith('struct:')) {
        // A record crosses BY VALUE in C layout: load each field out of its 8-byte slot,
        // narrow or convert it to the C field type, and build the identified struct value.
        const st = pn.slice(7);
        const sdef = this.g.cStructTypes.get(st.replace(/[^A-Za-z0-9_]/g, '_'));
        const v = this.expr(e.args[i]);
        let cur = `%struct.ruu.${st.replace(/[^A-Za-z0-9_]/g, '_')} undef`;
        sdef.fields.forEach((f, i) => {
          const addr = this.reg();
          const lt = f.n === 'bool' ? 'i1' : f.n.startsWith('float') ? 'double' : 'i64';
          this.ins(`  ${addr} = getelementptr i8, ptr ${v.text}, i64 ${i * 8}`);
          const lv = this.reg();
          this.ins(`  ${lv} = load ${lt}, ptr ${addr}`);
          let cv = lv;
          if (f.n === 'bool') { cv = this.reg(); this.ins(`  ${cv} = zext i1 ${lv} to i8`); }
          else if (f.n === 'float32') { cv = this.reg(); this.ins(`  ${cv} = fptrunc double ${lv} to float`); }
          else if (!f.n.startsWith('float')) { const w = Number(f.n.replace(/\D/g, '')); if (w < 64) { cv = this.reg(); this.ins(`  ${cv} = trunc i64 ${lv} to i${w}`); } }
          const nxt = this.reg();
          this.ins(`  ${nxt} = insertvalue ${cur}, ${f.ct} ${cv}, ${i}`);
          cur = `%struct.ruu.${st.replace(/[^A-Za-z0-9_]/g, '_')} ${nxt}`;
        });
        if (sdef.size > 16) {
          // Memory class: the callee expects a pointer to a copy, so store the fields into a
          // fresh alloca in C layout and pass it byval.
          const addr = this.reg();
          this.ins(`  ${addr} = alloca %struct.ruu.${st.replace(/[^A-Za-z0-9_]/g, '_')}, align ${sdef.align}`);
          this.ins(`  store ${cur}, ptr ${addr}`);
          parts.push({ t: 'ptr', v: addr, attr: `byval(%struct.ruu.${st.replace(/[^A-Za-z0-9_]/g, '_')}) align ${sdef.align}` });
          return;
        }
        parts.push({ t: `%struct.ruu.${st.replace(/[^A-Za-z0-9_]/g, '_')}`, v: cur.replace(/^%struct.ruu.\S+ /, '') });
        return;
      }
      const v = this.expr(e.args[i]);
      if (pn === 'string') {
        const len = this.reg();
        this.ins(`  ${len} = call i64 @ruu_rt_c_strlen(ptr ${v.text})`);
        let lenT = 'i64', lenV = len;
        if (this.g.ptr32) { lenV = this.reg(); this.ins(`  ${lenV} = trunc i64 ${len} to i32`); lenT = 'i32'; }
        parts.push({ t: 'ptr', v: v.text }, { t: lenT, v: lenV });
      } else if (pn === 'bool') {
        const z = this.reg();
        this.ins(`  ${z} = zext i1 ${v.text} to i8`);
        parts.push({ t: 'i8', v: z, attr: 'zeroext' });
      } else if (pn === 'float32') {
        const f = this.reg();
        this.ins(`  ${f} = fptrunc double ${v.text} to float`);
        parts.push({ t: 'float', v: f });
      } else if (pn === 'float64') {
        parts.push({ t: 'double', v: v.text });
      } else {
        const w = cw(pn);
        if (w === 64) parts.push({ t: 'i64', v: v.text });
        else {
          const t = this.reg();
          this.ins(`  ${t} = trunc i64 ${v.text} to i${w}`);
          parts.push({ t: `i${w}`, v: t, attr: w < 32 ? (pn.startsWith('u') ? 'zeroext' : 'signext') : '' });
        }
      }
    });
    const rn = sig.cabi.ret;
    const args = parts.map((a) => `${a.t}${a.attr ? ' ' + a.attr : ''} ${a.v}`).join(', ');
    if (rn === 'unit') { this.ins(`  call void @${this.g.cSym(sig.name)}(${args})`); return new V('void', 'void', 'unit', e.ty); }
    const r = this.reg();
    if (rn === 'bool') {
      this.ins(`  ${r} = call zeroext i8 @${this.g.cSym(sig.name)}(${args})`);
      const z = this.reg(), b = this.reg();
      this.ins(`  ${z} = zext i8 ${r} to i64`);
      this.ins(`  ${b} = call i1 @ruu_rt_c_bool(i64 ${z}, ptr ${this.loc(e.callee)})`);
      return new V('i1', b, 'bool', e.ty);
    }
    if (rn === 'float32') {
      this.ins(`  ${r} = call float @${this.g.cSym(sig.name)}(${args})`);
      const d = this.reg();
      this.ins(`  ${d} = fpext float ${r} to double`);
      return new V('double', d, 'float32', e.ty);
    }
    if (rn === 'float64') { this.ins(`  ${r} = call double @${this.g.cSym(sig.name)}(${args})`); return new V('double', r, 'float64', e.ty); }
    if (rn === 'string') {
      // Ownership moves to Ruu: the pointer is adopted as the string (no copy), and the scope-end
      // free machinery treats it like a fresh concat result. A null is a located trap.
      this.ins(`  ${r} = call ptr @${this.g.cSym(sig.name)}(${args})`);
      const t = this.reg();
      this.ins(`  ${t} = call ptr @ruu_rt_c_str(ptr ${r}, ptr ${this.loc(e.callee)})`);
      return fresh(new V('ptr', t, 'string', e.ty));
    }
    if (rn.startsWith('struct:')) {
      // A record result arrives in C layout: by value in the register class, through an sret
      // pointer beyond 16 bytes. Every field widens into its 8-byte slot of a fresh Ruu
      // struct block, exactly as a struct literal would build it.
      const st = rn.slice(7);
      const key = st.replace(/[^A-Za-z0-9_]/g, '_');
      const sdef = this.g.cStructTypes.get(key);
      const ty = { k: 'named', kind: 'struct', name: st };
      let agg = null, sretAddr = null;
      if (sdef.size > 16) {
        sretAddr = this.reg();
        this.ins(`  ${sretAddr} = alloca %struct.ruu.${key}, align ${sdef.align}`);
        this.ins(`  call void @${this.g.cSym(sig.name)}(ptr sret(%struct.ruu.${key}) align ${sdef.align} ${sretAddr}${args ? ', ' + args : ''})`);
      } else {
        this.ins(`  ${r} = call %struct.ruu.${key} @${this.g.cSym(sig.name)}(${args})`);
        agg = r;
      }
      const ptr = this.reg();
      this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${Math.max(1, sdef.fields.length) * 8})`);
      sdef.fields.forEach((f, i) => {
        const fv = this.reg();
        if (agg) this.ins(`  ${fv} = extractvalue %struct.ruu.${key} ${agg}, ${i}`);
        else { const fa = this.reg(); this.ins(`  ${fa} = getelementptr %struct.ruu.${key}, ptr ${sretAddr}, i32 0, i32 ${i}`); this.ins(`  ${fv} = load ${f.ct}, ptr ${fa}`); }
        let rv = fv, rl;
        if (f.n === 'bool') {
          // A C struct field that claims to be a bool must be 0 or 1, like a bool result.
          const bz = this.reg();
          this.ins(`  ${bz} = zext i8 ${fv} to i64`);
          rv = this.reg(); rl = 'i1';
          this.ins(`  ${rv} = call i1 @ruu_rt_c_bool_field(i64 ${bz}, ptr ${this.loc(e.callee)})`);
        }
        else if (f.n === 'float32') { rv = this.reg(); rl = 'double'; this.ins(`  ${rv} = fpext float ${fv} to double`); }
        else if (f.n === 'float64') { rl = 'double'; }
        else { const w = Number(f.n.replace(/\D/g, '')); rl = 'i64'; if (w < 64) { rv = this.reg(); this.ins(`  ${rv} = ${f.n.startsWith('u') ? 'zext' : 'sext'} i${w} ${fv} to i64`); } }
        const addr = this.reg();
        this.ins(`  ${addr} = getelementptr i8, ptr ${ptr}, i64 ${i * 8}`);
        this.ins(`  store ${rl} ${rv}, ptr ${addr}`);
      });
      return new V('ptr', ptr, st, ty);
    }
    const w = cw(rn);
    if (w === 64) { this.ins(`  ${r} = call i64 @${this.g.cSym(sig.name)}(${args})`); return new V('i64', r, rn, e.ty); }
    this.ins(`  ${r} = call ${w < 32 ? (rn.startsWith('u') ? 'zeroext ' : 'signext ') : ''}i${w} @${this.g.cSym(sig.name)}(${args})`);
    const x = this.reg();
    this.ins(`  ${x} = ${rn.startsWith('u') ? 'zext' : 'sext'} i${w} ${r} to i64`);
    return new V('i64', x, rn, e.ty);
  }

  ins(s) {
    if (this.terminated) return;
    if (this.depthGuard && /^\s*ret /.test(s)) {
      // leave: the depth counter is a runtime global, decremented inline
      const d = this.reg(), d1 = this.reg();
      this.cur.push(`  ${d} = load i32, ptr @ruu_call_depth`, `  ${d1} = sub i32 ${d}, 1`, `  store i32 ${d1}, ptr @ruu_call_depth`);
    }
    this.cur.push(s);
  }
  enterCall(node) {
    this.depthGuard = true;
    // The depth and machine-stack checks run inline (one load, two compares, one store on the fast path);
    // only the trap itself is a runtime call, so a call no longer costs two out-of-line calls.
    const d = this.reg(), d1 = this.reg(), c1 = this.reg(), fa = this.reg(), lim = this.reg(), nz = this.reg(), lt = this.reg(), c2 = this.reg(), bad = this.reg();
    const trap = this.block('stk.trap'), ok = this.block('stk.ok');
    this.ins(`  ${d} = load i32, ptr @ruu_call_depth`);
    this.ins(`  ${c1} = icmp sge i32 ${d}, 10000`);
    this.ins(`  ${fa} = call ptr @llvm.frameaddress.p0(i32 0)`);
    this.ins(`  ${lim} = load ptr, ptr @ruu_stack_limit`);
    this.ins(`  ${nz} = icmp ne ptr ${lim}, null`);
    this.ins(`  ${lt} = icmp ult ptr ${fa}, ${lim}`);
    this.ins(`  ${c2} = and i1 ${nz}, ${lt}`);
    this.ins(`  ${bad} = or i1 ${c1}, ${c2}`);
    this.ins(`  br i1 ${bad}, label %${trap}, label %${ok}`);
    this.terminated = true; this.startBlock(trap);
    this.ins(`  call void @ruu_rt_stack_trap(ptr ${this.loc(node)})`);
    this.ins('  unreachable');
    this.terminated = true; this.startBlock(ok);
    this.ins(`  ${d1} = add i32 ${d}, 1`);
    this.ins(`  store i32 ${d1}, ptr @ruu_call_depth`);
  }
  reg() { return this.g.reg(); }
  block(p) { return this.g.block(p); }

  startBlock(label) {
    this.blocks.push(`${this.curLabel}:`);
    this.blocks.push(...this.cur);
    this.cur = [];
    this.curLabel = label;
    this.terminated = false;
  }

  br(label) {
    this.ins(`  br label %${label}`);
    this.terminated = true;
  }

  // Source position for a trap: the node's own. Every trap site passes the same IR
  // node the interpreter traps on (the Binary for arithmetic, the Assign for a write,
  // the StructLit for a build-time invariant), so positions match `ruu run` by
  // construction rather than by convention.
  loc(node) {
    const n = node ?? this.curStmt;
    const source = n?.file ?? this.file;
    const file = source ? relative(this.g.sourceRoot ?? process.cwd(), resolvePath(source)).replace(/\\/g, '/') : '';
    return `${this.g.stringGlobal(file)}, i32 ${n?.line ?? 0}, i32 ${n?.col ?? 0}`;
  }

  run(f, sigOverride = null) {
    this.file = f.file ?? 'main.ruu';
    this.curFn = f;
    this.g._ctx = [f.name];
    this.enterCall(f);
    this.sig = sigOverride ?? this.g.fnTypes.get(f.kind === 'method' ? `${f.owner}::${f.name}` : f.name);
    this.subst = this.g.fnSubstFor(f);
    this.promote = new Set();
    this.shields = [[]]; // function-body base scope
    if (f.body) collectCaptured(f.body, this.promote);
    // References can outlive a read of the binding. Keep their strings immutable.
    this.localAppend = true;
    this.borrowedLocals = new Set();
    const pending = [f.body];
    while (pending.length) {
      const n = pending.pop();
      if (!n || typeof n !== 'object') continue;
      if (n.type === 'Borrow') {
        let root = n.operand;
        while (root && ['Paren', 'Field', 'Index'].includes(root.type)) root = root.expr ?? root.object;
        if (root?.type === 'Path' && root.segments.length === 1) this.borrowedLocals.add(root.segments[0]);
        else this.localAppend = false;
      }
      for (const [k, v] of Object.entries(n)) if (k !== 'ty') pending.push(v);
    }
    const params = f.params.map((p, i) => `${this.sig.params[i].lty} %p_${p.name}`).join(', ');
    f.params.forEach((p, i) => {
      const { lty, ty } = this.sig.params[i];
      const ptr = this.reg();
      // A capture cell is 8 bytes, or 16 for a 128-bit value (malloc's alignment covers it).
      if (this.promote.has(p.name)) this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${lty === 'i128' ? 16 : 8})`);
      else this.ins(`  ${ptr} = alloca ${lty}`);
      this.ins(`  store ${lty} %p_${p.name}, ptr ${ptr}`);
      this.scope.set(p.name, { ptr, lty, ruuTy: typeName(ty), ty });
    });
    // S1b: the parameters this function owns and frees on every exit (the caller passes an owned Vec).
    for (const i of this.sig.dropParams ?? []) this.frees().push({ name: f.params[i].name, vec: true });
    for (const i of this.sig.dropStructParams ?? []) this.frees().push({ name: f.params[i].name, structFields: [] });
    // Contracts, as the interpreter's callFn does them: requires at entry (a failure
    // traps `precondition failed in '<name>'` at the condition's position), then the
    // old() snapshots used by the ensures, captured before the body can mutate state.
    this.contractFn = (f.requires ?? []).length || (f.ensures ?? []).length ? f : null;
    this.oldSlots = null;
    (f.requires ?? []).forEach((r) => this.contractCheck(this.expr(r), r, `precondition failed in '${f.name}'`));
    const oldNodes = [];
    walkOldNodes(f.ensures ?? [], oldNodes);
    if (oldNodes.length) {
      this.oldSlots = new Map();
      oldNodes.forEach((o) => {
        const v = this.maybeClone(this.expr(o.expr));
        const ptr = this.reg();
        this.ins(`  ${ptr} = alloca ${v.lty}`);
        this.ins(`  store ${v.lty} ${v.text}, ptr ${ptr}`);
        this.oldSlots.set(o, { ptr, lty: v.lty, ruuTy: v.ruuTy, ty: v.ty });
      });
    }
    if (f.body) this.body(f.body);
    if (!this.terminated) {
      // Falling off the end of a contracted void function still runs the ensures.
      if (this.sig.ret.lty === 'void') this.retValue(null, null);
      else this.ins(`  ret ${this.sig.ret.lty} ${this.sig.ret.lty === 'i1' ? '0' : this.sig.ret.lty === 'ptr' ? 'null' : '0'}`);
    }
    this.blocks.push(`${this.curLabel}:`);
    this.blocks.push(...this.cur);
    return `define ${this.sig.ret.lty} @${this.sig.name}(${params}) {\n${this.blocks.join('\n')}\n}`;
  }

  // A generated helper body (invariant checks) that is not an IR function.
  runCustom(header, retLty, setup) {
    this.sig = { ret: { lty: retLty, ty: null }, params: [{ lty: 'ptr', ty: null }], name: 'custom' };
    setup(this);
    if (!this.terminated) {
      if (retLty === 'void') this.ins('  ret void');
      else this.ins(`  ret ${retLty} ${retLty === 'i1' ? '0' : retLty === 'ptr' ? 'null' : '0'}`);
    }
    this.blocks.push(`${this.curLabel}:`);
    this.blocks.push(...this.cur);
    return `${header} {\n${this.blocks.join('\n')}\n}`;
  }

  body(block) {
    if (block.type !== 'Block') {
      const v = this.expr(block);
      this.retValue(v, block);
      return;
    }
    this.markFreeLets(block.stmts, block.tail, true); // function level: Vec drops only, strings stay as before
    for (const s of block.stmts) {
      if (this.terminated) return; // dead code the optimizer left behind
      this.stmt(s);
    }
    if (block.tail && !this.terminated) {
      // A trailing if/match in a void function is control flow, not a value. A
      // trailing if without an else is control flow anywhere: the checker types it
      // unit or never, so there is no value to return; this is what a loop body that
      // ends in an if produces.
      const tailIfNoElse = block.tail.type === 'If' && !block.tail.otherwise;
      if (this.sig.ret.lty === 'void' || tailIfNoElse) this.stmt({ type: 'ExprStmt', expr: block.tail });
      else {
        this.curStmt = block.tail;
        const v = this.expr(block.tail);
        // A divergent tail (a match typed never) already ended the block.
        if (!this.terminated) this.retValue(v, block.tail);
      }
    }
  }

  // A loop body's trailing if/match is a statement, never the function's return value.
  loopBody(block) {
    if (block.type !== 'Block') { this.expr(block); return; }
    const mark = this.frees().length;
    this.markFreeLets(block.stmts, block.tail);
    for (const st of block.stmts) {
      if (this.terminated) { this.frees().length = mark; return; }
      this.stmt(st);
    }
    if (block.tail && !this.terminated) this.stmt({ type: 'ExprStmt', expr: block.tail });
    this.flushFrees(mark);
  }

  // Names of marked fresh-string lets awaiting the free at their block's end. Created on first
  // use because closure bodies run in a FnGen that skips the constructor.
  frees() { return (this._endFrees ??= []); }

  // Marks the `let s = <expr>` statements of one block whose string may be freed when the
  // block falls through: the rest of the block reads s only in ways that keep no pointer.
  markFreeLets(stmts, tail, vecOnly = false) {
    for (let i = 0; i < stmts.length; i++) {
      const st = stmts[i];
      if (st.type !== 'Let' || st.pattern || !st.init || st.shield || typeof st.name !== 'string') continue;
      const rest = stmts.slice(i + 1);
      st.freeAtEnd = !vecOnly && onlyPlainReads(st.name, tail ? [rest, tail] : rest);
      st.ownedVecLet = ((vecOfScalar(st.ty) && isFreshVecInit(st.init)) || this.isScalarVecAliasRead(st.init)) && !assignsName(st.name, tail ? [rest, tail] : rest);
      if ((vecOfScalar(st.ty) && isFreshVecInit(st.init)) || this.isScalarVecAliasRead(st.init)) st.freeVecAtEnd = onlyVecSafe(st.name, tail ? [rest, tail] : rest, false, this.g);
      // A let bound to a call whose callee hands back a Vec it built: the caller owns that buffer,
      // so it is freed at the block's end under the same reads-only rule as a fresh local.
      if (st.init?.type === 'Call' && st.init.callee?.type === 'Path' && Array.isArray(st.init.callee.segments)) {
        const pv = freshVecReturn(this.g, this.g.fnByName?.get(st.init.callee.segments.join('::')));
        // The callee's return type is the proof's, not the let's: a let bound to a call has no
        // resolved type at this point (st.ty is null), which is why the gate is the proof alone.
        if (pv && pv.startsWith('elems:')) st.freeVecElemsAtEnd = !assignsName(st.name, tail ? [rest, tail] : rest) && onlyStructVecSafe(this.g, st.name, tail ? [rest, tail] : rest, false, null);
        else if (pv) st.freeVecAtEnd = onlyVecSafe(st.name, tail ? [rest, tail] : rest, false, this.g);
        // A let bound to a call that builds a bytes block: the block is this frame's, so it is freed
        // at the end of the block unless the binding lets it out.
        if (!pv && freshBytesReturn(this.g, this.g.fnByName?.get(qkey(this.g, st.init.callee.segments)), 0, st.init.callee.segments)
          && !assignsName(st.name, tail ? [rest, tail] : rest)
          && onlyBytesReads(this.g, st.name, tail ? [rest, tail] : rest)) st.freeBytesAtEnd = true;
      }
      // A Vec<Vec<scalar>> local that owns every inner block: its own push, len and is_empty only,
      // and every pushed Vec a fresh local of this block that nothing else moves or keeps.
      if (vecOfVecScalar(st.ty) && isFreshVecNewInit(st.init) && !assignsName(st.name, tail ? [rest, tail] : rest)) {
        const d = onlyVecDeepSafe(st.name, tail ? [rest, tail] : rest);
        let owned = d.ok;
        for (const nm of d.pushed) {
          const lat = stmts.findIndex((x, j) => j !== i && x.type === 'Let' && !x.pattern && x.name === nm && x.init);
          if (lat < 0) { owned = false; break; }
          const el = stmts[lat];
          if (!vecOfScalar(el.ty) || !isFreshVecInit(el.init)) { owned = false; break; }
          if (this.promote?.has(nm) || this.borrowedLocals?.has(nm)) { owned = false; break; }
          if (assignsName(nm, stmts)) { owned = false; break; }
          let bad = false;
          for (const s2 of stmts) {
            if (s2 === el || isPushOfOuter(s2, nm, st.name)) continue;
            if (mentionsName(nm, s2) && !onlyVecSafe(nm, [s2])) { bad = true; break; }
          }
          if (bad) { owned = false; break; }
        }
        st.freeVecDeepAtEnd = owned;
      }
      // A closure that is only ever called cannot outlive the block, so its environment block and
      // the cells of the locals it captures can be freed at the block's end. The captures are
      // restricted to fresh Vecs bound earlier in the same block that the closure only reads
      // through the Vec whitelist, so freeing the value cannot pull memory out from under anyone.
      // A struct local built by its literal owns a fresh block; free it when only its fields are read.
      if (st.init.type === 'StructLit' && !movedFieldLocal(this.g, this.curFn, st.name) && onlyFieldReadsOrDroppedArg(this.g, st.name, tail ? [rest, tail] : rest)) {
        st.freeStructAtEnd = true;
        // The block alone is not the whole value: a field that holds a Vec owns a block and a
        // buffer of its own, and freeing only the struct leaked both on every pass.
        const scope = tail ? [rest, tail] : rest;
        st.freeStructFields = ownedStructFieldFrees(this.g, st.init.ty?.name, st.init.fields, st.name, scope);
      }
      // The narrow Result rule: a local bound directly to Result::Ok(...) or Result::Err(...) owns
      // the 16-byte block the constructor allocated, and frees it at the end of the block when
      // nothing can carry it out. No fields: the block is the whole value.
      if (isResultCtorCall(st.init) && onlyResultReads(st.name, tail ? [rest, tail] : rest)) {
        st.freeStructAtEnd = true;
        st.freeStructFields = [];
      }
      // Site 2: the same free when the value arrives as a call result, behind the callee proof.
      // The fields come from the callee's literal, because that is where the blocks are allocated.
      if (st.init.type === 'Call' && st.init.callee?.type === 'Path' && Array.isArray(st.init.callee.segments)) {
        const proof = freshStructReturn(this.g, this.g.fnByName?.get(st.init.callee.segments.join('::')));
        const scope2 = tail ? [rest, tail] : rest;
        // The same guard as the StructLit site two rules above: a fresh block is freeable when
        // only its fields are read, it is passed by value to a callee that drops that parameter,
        // or it is borrowed by a callee that provably keeps nothing.
        const bc2 = (cn, i) => borrowClearedAt(this.g, cn, i);
        if (proof && !movedFieldLocal(this.g, this.curFn, st.name) && onlyFieldReadsOrDroppedArg(this.g, st.name, scope2, bc2)) {
          st.freeStructAtEnd = true;
          // The proof's literal fields when every return was a literal; otherwise the struct
          // definition's, which the returned-local proof has already shown are all owned.
          // Always from the type: freshStructReturn has proved every aggregate field of every
          // returned literal is owned (a Vec::new() in the literal, or a local Vec bound once to
          // Vec::new() and used by no other field), so the caller owns each Vec field's header and
          // buffer too. Reading the fields off the literal instead skipped a field bound from a
          // local, and freed only the struct's own 16-byte block.
          st.freeStructFields = ownedStructFieldFreesFromType(this.g, proof.tyName, st.name, scope2, bc2);
          // Every borrow of this local was just proven non-retaining, so the exit-free emitters'
          // borrowedLocals skip no longer applies to it.
          this.borrowedLocals?.delete(st.name);
        }
      }
      if (st.init.type === 'Closure' && onlyCalled(st.name, tail ? [rest, tail] : rest)) {
        const caps = [];
        for (const c of st.init.captures ?? []) {
          const at = stmts.findIndex((x, j) => j < i && x.type === 'Let' && !x.pattern && x.name === c.name && x.init);
          if (at < 0) continue;
          const cap = stmts[at];
          if (assignsName(cap.name, tail ? [rest, tail] : rest)) continue;
          if (this.borrowedLocals && this.borrowedLocals.has(cap.name)) continue;
          if (!this.promote || !this.promote.has(cap.name)) continue;
          // A Vec capture is freed with its value only when the closure reads it through the Vec
          // whitelist; any other capture is freed as the cell alone, which is always private.
          if (vecOfScalar(cap.ty) && isFreshVecInit(cap.init) && onlyVecSafe(cap.name, [st.init.body])) caps.push({ name: cap.name, vec: true });
          else caps.push({ name: cap.name, vec: false });
        }
        st.closureFree = { caps };
      }
    }
  }

  // `let w = vv[0]` / `s.items` / `*r` of a Vec<scalar>: since the S0 fix the let binds a private deep
  // copy of the element, which nobody else can reach, so it is as freeable as a fresh Vec::new().
  isScalarVecAliasRead(init) {
    if (!init || (!['Index', 'Field'].includes(init.type) && !(init.type === 'Unary' && init.op === '*'))) return false;
    const t = init.ty;
    if (!isVecTy(t)) return false;
    const el = this.g.vecElemOf(t);
    return !!el && VEC_ELEM_SCALARS.has(typeName(el));
  }

  // The cells (and, for a Vec capture, the copied Vec) a `move` closure's environment owns.
  emitMoveEnvFrees(env, f) {
    (f.moveCaps ?? []).forEach((c, i) => {
      const a = this.reg(); const cell = this.reg();
      this.ins(`  ${a} = getelementptr i8, ptr ${env}, i64 ${(1 + i) * 8}`);
      this.ins(`  ${cell} = load ptr, ptr ${a}`);
      if (c.vec) {
        const v = this.reg();
        this.ins(`  ${v} = load ptr, ptr ${cell}`);
        this.ins(`  call void @ruu_rt_vec_free(ptr ${v})`);
      }
      this.ins(`  call void @ruu_rt_free(ptr ${cell})`);
    });
  }

  // Frees the heap a struct value owns through its fields, before the struct block itself: a Vec
  // field's block and buffer, a nested struct field's own block (recursed, fields first). Only the
  // fields markFreeLets proved this block owns are in the list.
  // The one place a nullable temporary is released: free if the slot still holds a block, then null
  // it. Both the join path and the exit-frees path call this, so neither can drift from the other,
  // and a temporary freed on one path cannot be freed again on the other.
  emitNullableFree(slot, r) {
    const isn = this.reg();
    this.ins(`  ${isn} = icmp eq ptr ${r}, null`);
    const skipB = this.block('tmpfree.skip'), doB = this.block('tmpfree.do');
    this.ins(`  br i1 ${isn}, label %${skipB}, label %${doB}`);
    this.startBlock(doB);
    this.ins(`  call void @ruu_rt_free(ptr ${r})`);
    this.ins(`  store ptr null, ptr ${slot.ptr}`);
    this.ins(`  br label %${skipB}`);
    this.startBlock(skipB);
  }

  emitStructFieldFrees(blockReg, fields) {
    for (const f of fields) {
      const a = this.reg();
      this.ins(`  ${a} = getelementptr i8, ptr ${blockReg}, i64 ${f.index * 8}`);
      const p = this.reg();
      this.ins(`  ${p} = load ptr, ptr ${a}`);
      if (f.kind === 'struct') {
        if (f.sub && f.sub.length) this.emitStructFieldFrees(p, f.sub);
        this.ins(`  call void @ruu_rt_free(ptr ${p})`);
      } else {
        this.ins(`  call void @${f.kind === 'deep' ? 'ruu_rt_vec_free_deep' : 'ruu_rt_vec_free'}(ptr ${p})`);
      }
    }
  }

  // The drop stack is also flushed, without popping, on an early exit: every free that a path
  // out of the function (return) or out of a loop body (break, continue, down to the loop's
  // mark) would otherwise skip.
  emitExitFrees(downTo) {
    const st = this.frees();
    for (let i = st.length - 1; i >= downTo; i--) {
      const f = st[i];
      const slot = this.scope.get(f.name);
      if (f.closure || f.promoted) {
        if (!slot) continue;
        if (f.closure) {
          const r0 = this.reg();
          this.ins(`  ${r0} = load ptr, ptr ${slot.ptr}`);
          this.emitMoveEnvFrees(r0, f);
          this.ins(`  call void @ruu_rt_free(ptr ${r0})`);
        } else if (f.cellOnly) {
          this.ins(`  call void @ruu_rt_free(ptr ${slot.ptr})`);
        } else {
          const v0 = this.reg();
          this.ins(`  ${v0} = load ${slot.lty}, ptr ${slot.ptr}`);
          this.ins(`  call void @${f.elems ? 'ruu_rt_vec_free_elems' : f.deep ? 'ruu_rt_vec_free_deep' : f.vec ? 'ruu_rt_vec_free' : f.bytes ? 'ruu_rt_bytes_free' : 'ruu_rt_free'}(ptr ${v0})`);
          this.ins(`  call void @ruu_rt_free(ptr ${slot.ptr})`);
        }
        continue;
      }
      if (!slot || slot.lty !== 'ptr' || this.promote?.has(f.name) || !this.borrowedLocals || (this.borrowedLocals.has(f.name) && !f.borrowCleared)) continue;
      const r = this.reg();
      this.ins(`  ${r} = load ptr, ptr ${slot.ptr}`);
      if (f.nullable) { this.emitNullableFree(slot, r); continue; }
      if (f.structFields && f.structFields.length) this.emitStructFieldFrees(r, f.structFields);
      this.ins(`  call void @${f.elems ? 'ruu_rt_vec_free_elems' : f.deep ? 'ruu_rt_vec_free_deep' : f.vec ? 'ruu_rt_vec_free' : f.bytes ? 'ruu_rt_bytes_free' : 'ruu_rt_free'}(ptr ${r})`);
    }
  }

  // Frees, in reverse order, the marked lets this block bound; a path that left early
  // (terminated) never gets here and simply leaks, as before.
  flushFrees(mark) {
    if (this.terminated) { this.frees().length = mark; return; }
    while (this.frees().length > mark) {
      const f = this.frees().pop();
      const name = f.name;
      const slot = this.scope.get(name);
      if (f.closure || f.promoted) {
        if (!slot) continue;
        if (f.closure) {
          const r = this.reg();
          this.ins(`  ${r} = load ptr, ptr ${slot.ptr}`);
          this.emitMoveEnvFrees(r, f);
          this.ins(`  call void @ruu_rt_free(ptr ${r})`);
        } else if (f.cellOnly) {
          // A captured scalar: the cell is private to the block, the value inside is not a pointer.
          this.ins(`  call void @ruu_rt_free(ptr ${slot.ptr})`);
        } else {
          // The cell is the local's storage: free the value it holds, then the cell.
          const val = this.reg();
          this.ins(`  ${val} = load ${slot.lty}, ptr ${slot.ptr}`);
          this.ins(`  call void @${f.elems ? 'ruu_rt_vec_free_elems' : f.deep ? 'ruu_rt_vec_free_deep' : f.vec ? 'ruu_rt_vec_free' : f.bytes ? 'ruu_rt_bytes_free' : 'ruu_rt_free'}(ptr ${val})`);
          this.ins(`  call void @ruu_rt_free(ptr ${slot.ptr})`);
        }
        continue;
      }
      if (!slot || slot.lty !== 'ptr' || this.promote?.has(name) || !this.borrowedLocals || (this.borrowedLocals.has(name) && !f.borrowCleared)) continue;
      const r = this.reg();
      this.ins(`  ${r} = load ptr, ptr ${slot.ptr}`);
      if (f.nullable) { this.emitNullableFree(slot, r); continue; }
      if (f.structFields && f.structFields.length) this.emitStructFieldFrees(r, f.structFields);
      this.ins(`  call void @${f.elems ? 'ruu_rt_vec_free_elems' : f.deep ? 'ruu_rt_vec_free_deep' : f.vec ? 'ruu_rt_vec_free' : f.bytes ? 'ruu_rt_bytes_free' : 'ruu_rt_free'}(ptr ${r})`);
    }
  }

  retValue(v, node) {
    const hasEnsures = this.contractFn && (this.contractFn.ensures ?? []).length;
    if (this.sig.ret.lty === 'void' || !v || v.lty === 'void') {
      // Shielded secrets wipe before ensures; nothing leaves, so none is kept.
      this.wipeShieldsFrom(0, null);
      if (hasEnsures) this.ensureChecks(null);
      this.emitExitFrees(0);
      this.ins('  ret void');
    } else {
      // `return x` in a ?T function wraps x as some; `return none` is already null.
      if (this.sig.ret.ty && this.sig.ret.ty.k === 'dyn') v = this.maybeClone(v);
      if (v.aliased && v.ty && isAggType(v.ty)) v = this.maybeClone(v); // returning vv[0] hands out a copy
      if (this.sig.ret.ty) v = this.coerceForTarget(v, this.sig.ret.ty, node);
      // Shielded secrets wipe before ensures, keeping the value that leaves
      // (ptr identity matches the interpreter's b.v === result move-out rule).
      this.wipeShieldsFrom(0, v.lty === 'ptr' ? v.text : null);
      // The ensures see the value exactly as the caller will receive it.
      if (hasEnsures) this.ensureChecks(v);
      this.emitExitFrees(0);
      this.ins(`  ret ${this.sig.ret.lty} ${v.text}`);
    }
    this.terminated = true;
  }

  // The postconditions of the current function, checked in a scope where `result` is
  // the outgoing value (unbound for a void function, as the interpreter leaves it).
  ensureChecks(v) {
    const f = this.contractFn;
    const saved = this.scope;
    this.scope = new Map(saved);
    if (v && v.lty !== 'void') this.bindLocal('result', v);
    f.ensures.forEach((c) => this.contractCheck(this.expr(c), c, `postcondition failed in '${f.name}'`));
    this.scope = saved;
  }

  // One contract condition: true continues, false traps [contract] at its position.
  contractCheck(c, node, msg) {
    const okB = this.block('contract.ok'), badB = this.block('contract.bad');
    this.ins(`  br i1 ${this.asBool(c, node)}, label %${okB}, label %${badB}`);
    this.terminated = true;
    this.startBlock(badB);
    this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(node)}, ptr ${this.g.stringGlobal('contract')}, ptr ${this.g.stringGlobal(msg)})`);
    this.ins('  unreachable');
    this.terminated = true;
    this.startBlock(okB);
  }

  // A nested scope: bindings made inside must not leak into sibling code, but writes
  // through an outer variable's slot must keep working, so the map is copied, not reset.
  scoped(fn) {
    const saved = this.scope;
    this.scope = new Map(saved);
    this.shields.push([]);
    try { fn(); } finally {
      const wipe = this.shields.pop();
      // A scope that falls through wipes its shielded secrets here; one that
      // exits by return/break/continue was already wiped on that edge.
      if (!this.terminated) for (let i = wipe.length - 1; i >= 0; i--) this.wipeShield(wipe[i], null);
      this.scope = saved;
    }
  }

  wipeShield(name, keepText) {
    const b = this.scope.get(name);
    if (!b || b.lty !== 'ptr') throw new UnsupportedByBackend('llvm', null, `shield binding '${name}' is not a secret this backend can wipe`);
    const cur = this.reg();
    this.ins(`  ${cur} = load ptr, ptr ${b.ptr}`);
    if (keepText) {
      // The value leaving the scope keeps its bytes (it moved out by value
      // identity); every other shielded binding's buffer is zeroed.
      const same = this.reg(), skip = this.block(), dow = this.block();
      this.ins(`  ${same} = icmp eq ptr ${cur}, ${keepText}`);
      this.ins(`  br i1 ${same}, label %${skip}, label %${dow}`);
      this.startBlock(dow);
      this.ins(`  call void @ruu_rt_wipe_secret(ptr ${cur})`);
      this.br(skip);
      this.startBlock(skip);
    } else {
      this.ins(`  call void @ruu_rt_wipe_secret(ptr ${cur})`);
    }
  }

  wipeShieldsFrom(depth, keepText) {
    for (let d = this.shields.length - 1; d >= depth; d--)
      for (let i = this.shields[d].length - 1; i >= 0; i--) this.wipeShield(this.shields[d][i], keepText);
  }

  // A 128-bit integer crosses to the C runtime as two i64 halves, and a result comes
  // back through an out pointer: wasm32 has no i128 value type, so this is the one
  // shape the IR and the C agree on everywhere.
  split128(text) {
    const lo = this.reg();
    this.ins(`  ${lo} = trunc i128 ${text} to i64`);
    const shifted = this.reg();
    this.ins(`  ${shifted} = lshr i128 ${text}, 64`);
    const hi = this.reg();
    this.ins(`  ${hi} = trunc i128 ${shifted} to i64`);
    return [lo, hi];
  }

  call128(cname, argsText) {
    const outp = this.reg();
    this.ins(`  ${outp} = alloca i128`);
    this.ins(`  call void @${cname}(ptr ${outp}${argsText})`);
    const r = this.reg();
    this.ins(`  ${r} = load i128, ptr ${outp}`);
    return r;
  }

  bindLocal(name, v) {
    const ptr = this.reg();
    // A local a closure captures is heap-promoted, so a closure that outlives the
    // frame still points at a live cell. Access goes through the pointer either way.
    if (this.promote && this.promote.has(name)) this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${v.lty === 'i128' ? 16 : 8})`);
    else this.ins(`  ${ptr} = alloca ${v.lty}`);
    this.ins(`  store ${v.lty} ${v.text}, ptr ${ptr}`);
    let append = null;
    if (this.localAppend && !this.borrowedLocals.has(name) && v.ruuTy === 'string' && !this.promote?.has(name)) {
      append = this.reg();
      this.ins(`  ${append} = alloca [4 x i64], align 8`); // the state cell lives in the frame (hoisted to entry): no heap block per let
      this.ins(`  store ptr null, ptr ${append}`);
    }
    this.scope.set(name, { ptr, lty: v.lty, ruuTy: v.ruuTy, ty: v.ty, append });
  }

  stmt(s) {
    if (this.terminated) return;
    this.curStmt = s;
    switch (s.type) {
      case 'Let': {
        if (s.shield && s.pattern) throw new UnsupportedByBackend('llvm', s, 'shield let with a destructuring pattern');
        if (s.pattern) return this.destructure(s);
        let v;
        if (s.init) {
          const v0 = this.expr(s.init);
          // A call that provably hands back a wholly fresh struct has already allocated the block
          // the binding owns, so the binding takes it: copying it orphans the callee's block, which
          // is the per-call leak the clone class named. Nothing else holds that block.
          // A call that provably hands back a wholly fresh struct has already allocated the block the
          // binding owns, so the binding takes it: copying it orphans the callee's block, which is the
          // per-call leak the clone class named. isFreshResultCall is the Result-specific rule, so the
          // proof here is freshStructReturn, the same one the struct-literal free uses.
          const freshStructCall = s.init.type === 'Call' && s.init.callee?.type === 'Path'
            && s.init.callee.segments?.length === 1
            && !!freshStructReturn(this.g, this.g.fnByName?.get(s.init.callee.segments[0]));
          // The same is true of a struct literal: it has just allocated the block this binding owns,
          // so copying it orphans that block. A literal is never a place, so nothing else can see it.
          const freshStructLit = s.init.type === 'StructLit' && !!s.init.ty && s.init.ty.k === 'named'
            && v0.lty === 'ptr' && !!v0.ty && isAggType(v0.ty);
          v = (freshStructCall || freshStructLit) ? v0 : this.maybeClone(v0);
          // A plain value stored into an optional binding wraps as some, like a return.
          const declTy = s.ty ? this.g.resolveSyntax(s.ty, this.subst) : null;
          if (declTy) v = this.coerceForTarget(v, declTy, s.init);
          // the very pointer the initializer allocated, untouched by clone or coercion
          v.freshLet = !!v0.fresh && v.text === v0.text && v.lty === 'ptr';
          v.freshVecLet = (v.text === v0.text || (!!v0.aliased && isVecTy(v0.ty) && v.text !== v0.text)) && v.lty === 'ptr';
        } else {
          const ty = this.g.resolveSyntax(s.ty, this.subst);
          const lty = this.g.ltyChecked(ty, s, `the declaration of '${s.name}'`);
          v = new V(lty, lty === 'i1' ? '0' : lty === 'ptr' ? 'null' : '0', typeName(ty), ty);
        }
        this.bindLocal(s.name, v);
        if (s.init && s.init.type === 'Closure') {
          const cent = this.scope.get(s.name);
          if (cent && this.lastClosureDrop) cent.closureDrop = this.lastClosureDrop;
          this.lastClosureDrop = null;
        }
        if (s.closureFree && s.init && v.lty === 'ptr' && !s.shield) {
          // Captures first, then the closure: the stack is popped in reverse, so the environment
          // block goes before the cells it points at.
          for (const cap of s.closureFree.caps) this.frees().push({ name: cap.name, promoted: true, vec: cap.vec, cellOnly: !cap.vec });
          const mv = s.init.isMove && this.lastClosureEnv ? this.lastClosureEnv.map((n) => { const c = s.closureFree.caps.find((x) => x.name === n); return { vec: !!(c && c.vec) }; }) : null;
          this.frees().push({ name: s.name, closure: true, moveCaps: mv });
        }
        if (s.freeStructAtEnd && s.init && v.lty === 'ptr' && !s.shield && !(this.promote && this.promote.has(s.name))) this.frees().push({ name: s.name, structFields: s.freeStructFields ?? [] });
        if (s.freeAtEnd && s.init && v.freshLet && typeName(v.ty) === 'string' && !s.shield) this.frees().push({ name: s.name });
        else if (s.freeVecAtEnd && s.init && v.freshVecLet && !s.shield) this.frees().push({ name: s.name, vec: true, borrowCleared: true });
        else if (s.freeBytesAtEnd && s.init && v.lty === 'ptr' && !s.shield) this.frees().push({ name: s.name, bytes: true, borrowCleared: true });
        else if (s.freeVecDeepAtEnd && s.init && v.freshVecLet && !s.shield) this.frees().push({ name: s.name, vec: true, deep: true });
        else if (s.freeVecElemsAtEnd && s.init && v.freshVecLet && !s.shield) this.frees().push({ name: s.name, vec: true, elems: true, borrowCleared: true });
        if (s.ownedVecLet && s.init && v.freshVecLet && !s.shield) {
          const ent = this.scope.get(s.name);
          if (ent) { ent.ownedVec = true; ent.loopDepth = this.loops.length; }
        }
        if (s.shield) this.shields[this.shields.length - 1].push(s.name);
        return;
      }
      case 'Assign': this.assign(s.target, s.op, s.value, s); return;
      case 'ExprStmt': {
        if (s.expr.type === 'Assign') { this.assign(s.expr.target, s.expr.op, s.expr.value, s.expr); return; }
        if (s.expr.type === 'If') { this.ifStmt(s.expr); return; }
        if (s.expr.type === 'Match') { this.matchGen(s.expr, null); return; }
        const dv = this.expr(s.expr); // value discarded
        // `v.pop();` as a statement: the Option box of a plain scalar element is a fresh temporary
        // nobody holds (the element itself stays in the Vec's buffer), so it is released here.
        // The element type decides this, not the result type: a Vec of optionals returns the
        // popped slot itself, which is a box the Vec's element or some other holder still owns,
        // so freeing it would be a use after free (h19). A user method named pop owns whatever
        // it returns, and a receiver that is not a Vec is not this lowering.
        const ce = s.expr;
        const pel = ce.type === 'Call' && ce.callee?.type === 'Field' && ce.callee.name === 'pop'
          && isVecTy(ce.callee.object?.ty) ? this.g.vecElemOf(ce.callee.object.ty) : null;
        if (dv && dv.lty === 'ptr' && pel && pel.k === 'prim' && VEC_ELEM_SCALARS.has(typeName(pel))
          && (ce.args ?? []).length === 0 && dv.ty?.k === 'opt') {
          this.ins(`  call void @ruu_rt_free(ptr ${dv.text})`);
        }
        return;
      }
      case 'Return': {
        if (s.value) {
          let rv = this.expr(s.value);
          // `return s.f` of a proven-fresh field: the block moves out, the copy is skipped.
          if (rv && rv.ty && this.curFn && s.value.type === 'Field' && s.value.object?.type === 'Path'
            && s.value.object.segments?.length === 1
            && movedFieldProof(this.g, this.curFn, s.value.object.segments[0], s.value.name)) {
            const c = new V(rv.lty, rv.text, rv.ruuTy, rv.ty);
            Object.assign(c, rv);
            c.aliased = false; c.owned = true;
            rv = c;
          }
          this.retValue(rv, s.value);
        } else this.retValue(null, null);
        return;
      }
      case 'Break': {
        if (!this.loops.length) throw new UnsupportedByBackend('llvm', s, 'break outside a loop');
        this.wipeShieldsFrom(this.loops[this.loops.length - 1].shieldDepth, null);
        this.emitExitFrees(this.loops[this.loops.length - 1].freeMark);
        this.br(this.loops[this.loops.length - 1].breakTo);
        return;
      }
      case 'Continue': {
        if (!this.loops.length) throw new UnsupportedByBackend('llvm', s, 'continue outside a loop');
        this.wipeShieldsFrom(this.loops[this.loops.length - 1].shieldDepth, null);
        this.emitExitFrees(this.loops[this.loops.length - 1].freeMark);
        this.br(this.loops[this.loops.length - 1].continueTo);
        return;
      }
      case 'While': {
        const condB = this.block('while.cond'), bodyB = this.block('while.body'), endB = this.block('while.end');
        this.br(condB);
        this.startBlock(condB);
        const c = this.expr(s.cond);
        this.ins(`  br i1 ${this.asBool(c, s.cond)}, label %${bodyB}, label %${endB}`);
        this.terminated = true;
        this.startBlock(bodyB);
        this.loops.push({ freeMark: this.frees().length, breakTo: endB, continueTo: condB, shieldDepth: this.shields.length });
        this.scoped(() => this.loopBody(s.body));
        this.loops.pop();
        if (!this.terminated) this.br(condB);
        this.startBlock(endB);
        return;
      }
      case 'Loop': {
        const bodyB = this.block('loop.body'), endB = this.block('loop.end');
        this.br(bodyB);
        this.startBlock(bodyB);
        this.loops.push({ freeMark: this.frees().length, breakTo: endB, continueTo: bodyB, shieldDepth: this.shields.length });
        this.scoped(() => this.loopBody(s.body));
        this.loops.pop();
        if (!this.terminated) this.br(bodyB);
        this.startBlock(endB);
        return;
      }
      case 'For': return this.forStmt(s);
      case 'Assert': case 'Verify': {
        const c = this.expr(s.cond);
        const okB = this.block('assert.ok'), badB = this.block('assert.bad');
        this.ins(`  br i1 ${this.asBool(c, s.cond)}, label %${okB}, label %${badB}`);
        this.terminated = true;
        this.startBlock(badB);
        const kind = this.g.stringGlobal('contract');
        // The interpreter's message is `<kind> failed: <msg>`, with a default msg.
        const head = `${s.type.toLowerCase()} failed: `;
        let msgText;
        if (s.message) {
          const m = this.expr(s.message);
          if (m.lty !== 'ptr' || typeName(m.ty) !== 'string') throw new UnsupportedByBackend('llvm', s.message, 'an assert message that is not a string is not in the llvm backend yet');
          msgText = this.reg();
          this.ins(`  ${msgText} = call ptr @ruu_rt_concat(ptr ${this.g.stringGlobal(head)}, ptr ${m.text})`);
        } else {
          msgText = this.g.stringGlobal(`${head}condition is false`);
        }
        this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(s)}, ptr ${kind}, ptr ${msgText})`);
        this.ins('  unreachable');
        this.terminated = true;
        this.startBlock(okB);
        return;
      }
      default: throw new UnsupportedByBackend('llvm', s, 'statement not handled by the llvm backend');
    }
  }

  // `let (a, b) = pair;` — each element becomes its own local.
  destructure(s) {
    if (s.pattern.type !== 'TuplePattern') throw new UnsupportedByBackend('llvm', s.pattern, 'only tuple destructuring is in the llvm backend yet');
    const v = this.expr(s.init);
    if (!v.ty || v.ty.k !== 'tuple') throw new UnsupportedByBackend('llvm', s, 'destructuring a non-tuple is not in the llvm backend yet');
    s.pattern.elems.forEach((el, i) => {
      if (el.type === 'WildcardPattern') return;
      if (el.type !== 'BindingPattern') throw new UnsupportedByBackend('llvm', el, 'this pattern element is not in the llvm backend yet');
      const elTy = v.ty.elems[i];
      const lty = this.g.ltyChecked(elTy, s, `element ${i} of the destructured tuple`);
      const addr = slotAddr(this, v.text, i, elTy);
      const val = this.reg();
      this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
      this.bindLocal(el.name, this.maybeClone(placeRead(new V(lty, val, typeName(elTy), elTy)))); // the tuple may be a live place
    });
  }

  // `for i in lo..hi` mirrors the interpreter: an unchecked +1 step, so reaching the
  // type's maximum in an inclusive range does not trap here either. `for x in array`
  // binds each element in turn.
  forStmt(s) {
    if (s.iterKind === 'range' && s.iter && s.iter.type === 'Range') {
      const lo = this.expr(s.iter.lo);
      const hi = this.expr(s.iter.hi);
      if (lo.lty !== 'i64' || hi.lty !== 'i64') {
        throw new UnsupportedByBackend('llvm', s.iter, 'a range over non-integers is not in the llvm backend yet');
      }
      const ruuTy = lo.ruuTy ?? 'int32';
      const unsigned = ruuTy.startsWith('u');
      const cmp = s.iter.inclusive ? (unsigned ? 'ule' : 'sle') : (unsigned ? 'ult' : 'slt');
      const condB = this.block('for.cond'), bodyB = this.block('for.body'), stepB = this.block('for.step'), endB = this.block('for.end');
      const saved = this.scope;
      this.scope = new Map(saved);
      const captured = this.promote && this.promote.has(s.name);
      const iv = this.reg();
      this.ins(`  ${iv} = alloca i64`);
      this.ins(`  store i64 ${lo.text}, ptr ${iv}`);
      if (!captured) this.scope.set(s.name, { ptr: iv, lty: 'i64', ruuTy, ty: s.iter.lo.ty });
      this.br(condB);
      this.startBlock(condB);
      const cur = this.reg();
      this.ins(`  ${cur} = load i64, ptr ${iv}`);
      const c = this.reg();
      this.ins(`  ${c} = icmp ${cmp} i64 ${cur}, ${hi.text}`);
      this.ins(`  br i1 ${c}, label %${bodyB}, label %${endB}`);
      this.terminated = true;
      this.startBlock(bodyB);
      if (captured) {
        // The interpreter rebinds the loop variable each iteration, so a closure that
        // captures it sees that iteration's value: hand each iteration its own cell.
        const cur0 = this.reg();
        this.ins(`  ${cur0} = load i64, ptr ${iv}`);
        const cell = this.reg();
        this.ins(`  ${cell} = call ptr @ruu_rt_alloc(i64 8)`);
        this.ins(`  store i64 ${cur0}, ptr ${cell}`);
        this.scope.set(s.name, { ptr: cell, lty: 'i64', ruuTy, ty: s.iter.lo.ty });
      }
      this.loops.push({ freeMark: this.frees().length, breakTo: endB, continueTo: stepB, shieldDepth: this.shields.length });
      this.scoped(() => this.loopBody(s.body));
      this.loops.pop();
      if (!this.terminated) this.br(stepB);
      this.startBlock(stepB);
      const cur2 = this.reg();
      this.ins(`  ${cur2} = load i64, ptr ${iv}`);
      const nxt = this.reg();
      this.ins(`  ${nxt} = add i64 ${cur2}, 1`);
      this.ins(`  store i64 ${nxt}, ptr ${iv}`);
      this.br(condB);
      this.startBlock(endB);
      this.scope = saved;
      return;
    }
    if (s.iterKind === 'array') {
      let arr = this.expr(s.iter);
      if (!arr.ty || arr.ty.k !== 'array') throw new UnsupportedByBackend('llvm', s.iter, 'for over this value is not in the llvm backend yet');
      const elTy = arr.ty.elem;
      const lty = this.g.ltyChecked(elTy, s, 'the array element');
      const len = Number(arr.ty.len);
      // Same rule as the Vec loop below: a body that can write to the array walks a copy.
      let snappedArr = false;
      if (!(s.iter.type === 'Path' && s.iter.segments.length === 1 && !mentionsName(s.iter.segments[0], s.body) && this.iterIsPrivateLocal(s.iter.segments[0]))) {
        const snap = this.reg();
        this.ins(`  ${snap} = call ptr @ruu_rt_arr_snapshot(ptr ${arr.text}, i64 ${len})`);
        arr = new V(arr.lty, snap, arr.ruuTy, arr.ty);
        snappedArr = snap;
      }
      const condB = this.block('for.cond'), bodyB = this.block('for.body'), stepB = this.block('for.step'), endB = this.block('for.end');
      const saved = this.scope;
      this.scope = new Map(saved);
      const iv = this.reg();
      if (this.promote && this.promote.has(s.name)) this.ins(`  ${iv} = call ptr @ruu_rt_alloc(i64 8)`);
      else this.ins(`  ${iv} = alloca i64`);
      this.ins(`  store i64 0, ptr ${iv}`);
      this.br(condB);
      this.startBlock(condB);
      const cur = this.reg();
      this.ins(`  ${cur} = load i64, ptr ${iv}`);
      const c = this.reg();
      this.ins(`  ${c} = icmp ult i64 ${cur}, ${len}`);
      this.ins(`  br i1 ${c}, label %${bodyB}, label %${endB}`);
      this.terminated = true;
      this.startBlock(bodyB);
      const off = this.reg();
      this.ins(`  ${off} = mul i64 ${cur}, 8`);
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${arr.text}, i64 ${off}`);
      const val = this.reg();
      this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
      this.bindLocal(s.name, this.maybeClone(new V(lty, val, typeName(elTy), elTy)));
      this.loops.push({ freeMark: this.frees().length, breakTo: endB, continueTo: stepB, shieldDepth: this.shields.length });
      this.scoped(() => this.loopBody(s.body));
      this.loops.pop();
      if (!this.terminated) this.br(stepB);
      this.startBlock(stepB);
      const cur2 = this.reg();
      this.ins(`  ${cur2} = load i64, ptr ${iv}`);
      const nxt = this.reg();
      this.ins(`  ${nxt} = add i64 ${cur2}, 1`);
      this.ins(`  store i64 ${nxt}, ptr ${iv}`);
      this.br(condB);
      this.startBlock(endB);
      if (snappedArr) this.ins(`  call void @ruu_rt_free(ptr ${snappedArr})`);
      this.scope = saved;
      return;
    }
    if (s.iterKind === 'vec') {
      let v = this.expr(s.iter);
      let vecTy = s.iter.ty;
      if (vecTy && vecTy.k === 'ref') { v = this.derefV(v, s.iter); vecTy = vecTy.inner; }
      if (!isVecTy(vecTy)) throw new UnsupportedByBackend('llvm', s.iter, 'for over this value is not in the llvm backend yet');
      const elTy = this.g.vecElemOf(vecTy);
      if (!elTy) throw new UnsupportedByBackend('llvm', s.iter, 'for over this Vec is not in the llvm backend yet');
      const lty = this.g.ltyChecked(elTy, s, 'the Vec element');
      // The interpreter and the js backend walk a copy of the Vec, so a push or a write in
      // the body does not change what the loop sees. Read the live Vec only when the body
      // cannot touch it (the iterated value is a plain local the body never names).
      const liveOk = s.iter.type === 'Path' && s.iter.segments.length === 1 && !mentionsName(s.iter.segments[0], s.body) && this.iterIsPrivateLocal(s.iter.segments[0]);
      let snapped = false;
      if (!liveOk) {
        const snap = this.reg();
        this.ins(`  ${snap} = call ptr @ruu_rt_vec_snapshot(ptr ${v.text})`);
        v = new V(v.lty, snap, v.ruuTy, v.ty);
        snapped = v.text;
      }
      const condB = this.block('for.cond'), bodyB = this.block('for.body'), stepB = this.block('for.step'), endB = this.block('for.end');
      const saved = this.scope;
      this.scope = new Map(saved);
      const iv = this.reg();
      this.ins(`  ${iv} = alloca i64`);
      this.ins(`  store i64 0, ptr ${iv}`);
      this.br(condB);
      this.startBlock(condB);
      const cur = this.reg();
      this.ins(`  ${cur} = load i64, ptr ${iv}`);
      const lenAddr = this.reg();
      this.ins(`  ${lenAddr} = getelementptr i8, ptr ${v.text}, i64 0`);
      const len = this.reg();
      this.ins(`  ${len} = load i64, ptr ${lenAddr}`);
      const c = this.reg();
      this.ins(`  ${c} = icmp ult i64 ${cur}, ${len}`);
      this.ins(`  br i1 ${c}, label %${bodyB}, label %${endB}`);
      this.terminated = true;
      this.startBlock(bodyB);
      const dataAddr = this.reg();
      this.ins(`  ${dataAddr} = getelementptr i8, ptr ${v.text}, i64 16`);
      const data = this.reg();
      this.ins(`  ${data} = load ptr, ptr ${dataAddr}`);
      const off = this.reg();
      this.ins(`  ${off} = mul i64 ${cur}, 8`);
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${data}, i64 ${off}`);
      const val = this.reg();
      this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
      this.bindLocal(s.name, this.maybeClone(new V(lty, val, typeName(elTy), elTy)));
      this.loops.push({ freeMark: this.frees().length, breakTo: endB, continueTo: stepB, shieldDepth: this.shields.length });
      this.scoped(() => this.loopBody(s.body));
      this.loops.pop();
      if (!this.terminated) this.br(stepB);
      this.startBlock(stepB);
      const cur2 = this.reg();
      this.ins(`  ${cur2} = load i64, ptr ${iv}`);
      const nxt = this.reg();
      this.ins(`  ${nxt} = add i64 ${cur2}, 1`);
      this.ins(`  store i64 ${nxt}, ptr ${iv}`);
      this.br(condB);
      this.startBlock(endB);
      if (snapped) this.ins(`  call void @ruu_rt_vec_free(ptr ${snapped})`);
      this.scope = saved;
      return;
    }
    throw new UnsupportedByBackend('llvm', s, 'only `for x in a..b` and `for x in [array]` are in the llvm backend yet');
  }

  // True when `name` is a plain local of this function that no closure captured and that is not a
  // module variable: only then can the loop body not change it through a call it does not name.
  iterIsPrivateLocal(name) {
    const ent = this.scope.get(name);
    return !!ent && !ent.captured && !(this.promote && this.promote.has(name)) && !this.g.globalVars.has(name);
  }

  // The left side of an assignment: a local, a struct field, or an array index.
  // Returns the slot address plus, for a struct field, the struct it belongs to so the
  // caller can re-check invariants after the write, as the interpreter does.
  place(t) {
    if (t.type === 'Path' && t.segments.length === 1) {
      const slot = this.scope.get(t.segments[0])??this.g.globalVars.get(t.segments[0]);
      if (!slot) throw new UnsupportedByBackend('llvm', t, `'${t.segments[0]}' is not a local here`);
      return { addr: slot.ptr, lty: slot.lty, ty: slot.ty, struct: null };
    }
    if (t.type === 'Unary' && t.op === '*') {
      const v = this.expr(t.operand);
      if (!v.ty || v.ty.k !== 'ref') throw new UnsupportedByBackend('llvm', t, 'cannot assign through a non-reference');
      return { addr: v.text, lty: this.g.ltyChecked(v.ty.inner, t, 'dereference'), ty: v.ty.inner, struct: null };
    }
    if (t.type === 'Field') {
      let obj = this.expr(t.object);
      let objectTy = t.object.ty;
      if (objectTy && objectTy.k === 'ref') { obj = this.derefV(obj, t.object); objectTy = objectTy.inner; }
      const { index, fieldTy, structName } = this.fieldSlot({ ...t.object, ty: objectTy }, t.name, obj);
      const addr = slotAddr(this, obj.text, index, fieldTy);
      return { addr, lty: llvmType(fieldTy), ty: fieldTy, struct: structName ? { name: structName, ptr: obj.text } : null };
    }
    if (t.type === 'Index') {
      let obj = this.expr(t.object);
      if (obj.ty && obj.ty.k === 'ref') obj = this.derefV(obj, t.object);
      if (isVecTy(obj.ty)) {
        const elem = this.g.vecElemOf(obj.ty);
        if (!elem) throw new UnsupportedByBackend('llvm', t, 'indexed assignment on this Vec is not in the llvm backend yet');
        const addr = this.vecSlotAddr(t, obj);
        return { addr, lty: llvmType(elem), ty: elem, struct: null };
      }
      if (!obj.ty || obj.ty.k !== 'array') throw new UnsupportedByBackend('llvm', t, 'indexed assignment is only supported for fixed arrays by the llvm backend yet');
      const idx = this.checkedIndex(t, obj);
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${obj.text}, i64 ${idx}`);
      return { addr, lty: llvmType(obj.ty.elem), ty: obj.ty.elem, struct: null };
    }
    throw new UnsupportedByBackend('llvm', t, 'cannot assign to this kind of place in the llvm backend yet');
  }

  // A bounds-checked array offset in bytes, trapping exactly where the interpreter does.
  checkedIndex(node, arrV) {
    const idxV = this.expr(node.index);
    if (idxV.lty !== 'i64') throw new UnsupportedByBackend('llvm', node.index, 'an array index that is not an integer');
    const r = this.reg();
    this.ins(`  ${r} = call i64 @ruu_rt_check_index(i64 ${idxV.text}, i64 ${Number(arrV.ty.len)}, ptr ${this.loc(node)})`);
    const off = this.reg();
    this.ins(`  ${off} = mul i64 ${r}, 8`);
    return off;
  }

  // The address of a Vec element, bounds-checked against the live length, trapping
  // exactly where the interpreter does.
  vecSlotAddr(node, vecV) {
    const idxV = this.expr(node.index);
    if (idxV.lty !== 'i64') throw new UnsupportedByBackend('llvm', node.index, 'a Vec index that is not an integer');
    const lenAddr = this.reg();
    this.ins(`  ${lenAddr} = getelementptr i8, ptr ${vecV.text}, i64 0`);
    const len = this.reg();
    this.ins(`  ${len} = load i64, ptr ${lenAddr}`);
    const idx = this.reg();
    this.ins(`  ${idx} = call i64 @ruu_rt_check_index(i64 ${idxV.text}, i64 ${len}, ptr ${this.loc(node)})`);
    const dataAddr = this.reg();
    this.ins(`  ${dataAddr} = getelementptr i8, ptr ${vecV.text}, i64 16`);
    const data = this.reg();
    this.ins(`  ${data} = load ptr, ptr ${dataAddr}`);
    const off = this.reg();
    this.ins(`  ${off} = mul i64 ${idx}, 8`);
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${data}, i64 ${off}`);
    return addr;
  }

  // Which slot a field lives in. Tuples use numeric fields; structs use the layout.
  fieldSlot(objectExpr, name, objV) {
    const ty = objectExpr.ty;
    if (ty && ty.k === 'tuple') {
      const index = Number(name);
      const fieldTy = ty.elems[index];
      if (!fieldTy) throw new UnsupportedByBackend('llvm', objectExpr, `tuple has no field ${name}`);
      return { index, fieldTy, structName: null };
    }
    if (ty && ty.k === 'named' && ty.kind === 'struct') {
      const info = this.g.structInfo(ty.name);
      const index = info.fields.findIndex((f) => f.name === name);
      if (index < 0) throw new UnsupportedByBackend('llvm', objectExpr, `'${ty.name}' has no field '${name}'`);
      return { index, fieldTy: info.fields[index].ty, structName: ty.name };
    }
    throw new UnsupportedByBackend('llvm', objectExpr, `field access on ${describeType(ty)} is not in the llvm backend yet`);
  }

  // The operands of a `+` chain whose leftmost leaf is this local, in evaluation order, or
  // null when the value is not such a chain. `s + a + b` parses as `(s + a) + b`, so the
  // operands come back [a, b].
  selfAppendOperands(target, value) {
    const parts = [];
    let v = value;
    while (v.type === 'Binary' && v.op === '+') { parts.push(v.right); v = v.left; }
    if (v.type !== 'Path' || v.segments.length !== 1 || v.segments[0] !== target.segments[0]) return null;
    return parts.reverse();
  }

  assign(target, op, value, node) {
    this.curStmt = node;
    // The interpreter evaluates the right side before it resolves the target. Only a plain
    // local is resolved first (nothing in it can move); an index, field or deref target is
    // resolved after the right side, because a push in the right side can reallocate the
    // Vec the target points into, and a trap in either side must come out in the same order.
    const localTarget = target.type === 'Path' && target.segments.length === 1;
    let p = localTarget ? this.place(target) : null;
    const slot = target.type === 'Path' && target.segments.length === 1 ? this.scope.get(target.segments[0]) : null;
    // `s = s + a + b + ...`: the whole chain folds into one amortised append per operand.
    // Matching only `s = s + oneOperand` meant the natural way to build a string in a loop
    // (a chain with the separator, a prefix, a to_string) fell back to a fresh malloc and a
    // full copy per iteration, which is quadratic: a report generator that works on a small
    // input gets killed on a real one.
    const appendChain = (op === '=' && slot?.append) ? this.selfAppendOperands(target, value) : null;
    const selfAppend = slot?.append && (op === '+=' || (op === '=' && value.type === 'Binary' && value.op === '+' && value.left.type === 'Path' && value.left.segments.length === 1 && value.left.segments[0] === target.segments[0]));
    if (appendChain && appendChain.length) {
      const before = this.reg();
      this.ins(`  ${before} = load ptr, ptr ${p.addr}`);
      let acc = before;
      for (const operand of appendChain) {
        const rhs = this.expr(operand);
        const result = this.reg();
        this.ins(`  ${result} = call ptr @ruu_rt_append_local(ptr ${slot.append}, ptr ${acc}, ptr ${rhs.text})`);
        acc = result;
      }
      this.ins(`  store ptr ${acc}, ptr ${p.addr}`);
      return;
    }
    if (selfAppend) {
      const before = this.reg();
      this.ins(`  ${before} = load ptr, ptr ${p.addr}`);
      const rhs = this.expr(op === '+=' ? value : value.right);
      const result = this.reg();
      this.ins(`  ${result} = call ptr @ruu_rt_append_local(ptr ${slot.append}, ptr ${before}, ptr ${rhs.text})`);
      this.ins(`  store ptr ${result}, ptr ${p.addr}`);
      return;
    }
    let v = this.expr(value);
    if (!p) p = this.place(target);
    if (op !== '=') {
      const cur = this.reg();
      this.ins(`  ${cur} = load ${p.lty}, ptr ${p.addr}`);
      v = this.binary({ op: op.slice(0, -1), right: { ...value, type: 'Pre', v }, line: node.line, col: node.col, file: node.file }, new V(p.lty, cur, typeName(p.ty), p.ty));
    }
    if (op === '=') {
      v = this.maybeClone(v);
      // A plain value assigned to an optional place wraps as some; a concrete value
      // assigned to a trait-typed place becomes a fat block.
      v = this.coerceForTarget(v, p.ty, value);
    }
    this.ins(`  store ${p.lty} ${v.text}, ptr ${p.addr}`);
    if (p.struct) {
      const info = this.g.structInfo(p.struct.name);
      if (info.invariants.length) this.invariantCheck(p.struct.name, p.struct.ptr, node);
    }
  }

  // Build-time and write-time invariant enforcement, as the interpreter does it.
  invariantCheck(structName, ptrText, node) {
    const ok = this.reg();
    this.ins(`  ${ok} = call i1 @${this.g.invName(structName)}(ptr ${ptrText})`);
    const okB = this.block('inv.ok'), badB = this.block('inv.bad');
    this.ins(`  br i1 ${ok}, label %${okB}, label %${badB}`);
    this.terminated = true;
    this.startBlock(badB);
    this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(node)}, ptr ${this.g.stringGlobal('contract')}, ptr ${this.g.stringGlobal(`invariant of '${structName}' violated`)})`);
    this.ins('  unreachable');
    this.terminated = true;
    this.startBlock(okB);
  }

  asBool(v, node) {
    if (v.lty !== 'i1') throw new UnsupportedByBackend('llvm', node, 'this condition is not a bool');
    return v.text;
  }

  ifStmt(e) {
    const c = this.expr(e.cond);
    const thenB = this.block('if.then'), endB = this.block('if.end');
    const elseB = e.otherwise ? this.block('if.else') : endB;
    this.ins(`  br i1 ${this.asBool(c, e.cond)}, label %${thenB}, label %${elseB}`);
    this.terminated = true;
    this.startBlock(thenB);
    this.scoped(() => this.branch(e.then));
    if (!this.terminated) this.br(endB);
    if (e.otherwise) {
      this.startBlock(elseB);
      this.scoped(() => this.branch(e.otherwise));
      if (!this.terminated) this.br(endB);
    }
    this.startBlock(endB);
  }

  branch(b) {
    if (b.type === 'If') { this.ifStmt(b); return; }
    if (b.type === 'Match') { this.matchGen(b, null); return; }
    if (b.type === 'Block') {
      // A branch block is a scope like any other: a let it declares is dropped at its end, and a
      // path that leaves it early (return, break, continue) frees through the drop stack. Without
      // this the lets of an if/else or match arm were never marked, so a fresh Vec declared in a
      // branch was cloned at every by-value call and the original block was never freed.
      const mark = this.frees().length;
      if (!b.tail) this.markFreeLets(b.stmts, null);
      this.scoped(() => {
        for (const s of b.stmts) {
          if (this.terminated) break;
          this.stmt(s);
        }
        // A branch block can end in a unit-typed tail (a nested block, an unsafe or atomic
        // block): it has no value anyone reads, but its effects still have to run.
        if (b.tail && !this.terminated) this.expr(b.tail);
        if (!b.tail) this.flushFrees(mark);
      });
      this.frees().length = mark;
      return;
    }
    this.expr(b); // a value nobody reads
  }

  // An if that produces a value: each branch computes one, joined by a phi. A branch
  // that ends in `return` contributes no incoming edge. A unit-valued if lowers to
  // plain control flow.
  ifExpr(e) {
    // A unit-valued if (a branch that only runs effects, such as a nested if/else chain as
    // the tail of a branch) lowers to plain control flow.
    // A never-valued if has only divergent branches (return/break/panic/forever loop): it
    // carries no value, so it lowers to control flow whose join is unreachable below.
    const lty = e.ty && e.ty.k === 'unit' ? 'void' : e.ty && e.ty.k === 'never' ? 'i64' : this.g.ltyChecked(e.ty, e, 'the if result');
    if (lty === 'void') { this.ifStmt(e); return new V('void', 'void', 'unit', e.ty); }
    if (!e.otherwise) throw new UnsupportedByBackend('llvm', e, 'an if used as a value needs an else branch');
    const c = this.expr(e.cond);
    const thenB = this.block('if.then'), elseB = this.block('if.else'), endB = this.block('if.end');
    this.ins(`  br i1 ${this.asBool(c, e.cond)}, label %${thenB}, label %${elseB}`);
    this.terminated = true;
    this.startBlock(thenB);
    let tv;
    this.scoped(() => { tv = this.branchValue(e.then); });
    // Same conversion as a match arm: an if whose type is optional and whose branch yields a bare
    // value has to box it here, in this branch, or the join carries a string where a box is
    // expected and every reader of the result faults on the string's first eight bytes.
    if (!this.terminated && e.ty && e.ty.k === 'opt' && tv && !(tv.ty && tv.ty.k === 'opt')) tv = this.coerceForTarget(tv, e.ty, e.then);
    const fromT = this.curLabel;
    const tFell = !this.terminated;
    if (tFell) this.br(endB);
    this.startBlock(elseB);
    let ev;
    this.scoped(() => { ev = this.branchValue(e.otherwise); });
    if (!this.terminated && e.ty && e.ty.k === 'opt' && ev && !(ev.ty && ev.ty.k === 'opt')) ev = this.coerceForTarget(ev, e.ty, e.otherwise);
    const fromE = this.curLabel;
    const eFell = !this.terminated;
    if (eFell) this.br(endB);
    this.startBlock(endB);
    if (!tFell && !eFell) {
      this.ins('  unreachable');
      this.terminated = true;
      return new V(lty, lty === 'i1' ? '0' : lty === 'ptr' ? 'null' : '0', typeName(e.ty), e.ty);
    }
    if (!tFell) tv = ev;
    if (!eFell) ev = tv;
    if (tv.lty !== ev.lty) throw new UnsupportedByBackend('llvm', e, 'the branches of this if have different types');
    const incoming = [];
    if (tFell) incoming.push(`[ ${tv.text}, %${fromT} ]`);
    if (eFell) incoming.push(`[ ${ev.text}, %${fromE} ]`);
    const r = this.reg();
    this.ins(`  ${r} = phi ${lty} ${incoming.join(', ')}`);
    return new V(lty, r, typeName(e.ty), e.ty);
  }

  branchValue(b) {
    if (b.type === 'Block') {
      for (const s of b.stmts) {
        if (this.terminated) break;
        this.stmt(s);
      }
      if (this.terminated) {
        // The branch ends in a return; park the rest in a dead block so the enclosing
        // join's predecessor story stays well-formed.
        this.startBlock(this.block('dead'));
        this.ins('  unreachable');
        this.terminated = true;
        return new V('void', 'void', null, null);
      }
      if (!b.tail) return new V('void', 'void', null, null); // a block of statements only: a unit arm
      this.curStmt = b.tail;
      return this.expr(b.tail);
    }
    if (b.type === 'If') return this.ifExpr(b);
    if (b.type === 'Match') return this.matchGen(b, true);
    return this.expr(b);
  }

  // Match, as a statement (asValue null) or as a value (asValue true: an alloca of the
  // match's type receives each arm's result). Returns the loaded value in the latter
  // case. Arms are tried in order; a failed pattern or guard falls to the next arm.
  matchGen(m, asValue) {
    // A Result temporary: built by a call, matched on here, held by nobody else. The block is
    // freed at the join. This is the shape the Arabic redraw page is made of - `match
    // binary::get(b, i)` per glyph byte, ~394k per frame, none of them freed before this.
    const freeScrut = isFreshResultCall(this.g, m.scrutinee);
    let scrut = this.expr(m.scrutinee);
    // A Result block nobody else holds: park it in a slot and register it for the block's frees, so
    // a return from inside an arm releases it (emitExitFrees) and a fall-through releases it at the
    // join. Without the slot the free would only ever exist in an unreachable join block.
    let tmpName = null, tmpMark = null;
    if (freeScrut && scrut && scrut.lty === 'ptr') {
      tmpName = `$result_tmp${this.n++}`;
      const slot = this.reg();
      this.ins(`  ${slot} = alloca ptr`);
      this.ins(`  store ptr ${scrut.text}, ptr ${slot}`);
      this.scope.set(tmpName, { lty: 'ptr', ptr: slot, ty: scrut.ty, ruuTy: scrut.ruuTy });
      this.frees().push({ name: tmpName, nullable: true });
      tmpMark = this.frees().length - 1;
    }
    // Constant propagation can replace an optional local with its raw literal while
    // keeping the ?T annotation. Restore the optional box before testing its pointer.
    if (m.scrutinee.ty?.k === 'opt') scrut = this.wrapOpt(scrut, m.scrutinee, m.scrutinee.ty);
    const ty = scrut.ty;
    let enumI = null;
    if (ty && ty.k === 'named' && ty.kind === 'enum') enumI = this.g.enumInfo(ty.name);
    else if (!(scrut.lty === 'i64' || scrut.lty === 'i1' || (scrut.lty === 'ptr' && (typeName(ty) === 'string' || (ty && (ty.k === 'tuple' || ty.k === 'opt')))))) {
      throw new UnsupportedByBackend('llvm', m, `match on ${describeType(ty)} is not in the llvm backend yet`);
    }
    let tag = null;
    if (enumI) {
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${scrut.text}, i64 0`);
      tag = this.reg();
      this.ins(`  ${tag} = load i64, ptr ${addr}`);
    }
    const endB = this.block('match.end');
    let resultLty = null, resultRuuTy = null;
    let slot = null;
    // A match typed never has only divergent arms: there is no result to join, the
    // arms lower as plain control flow, and the match itself terminates the block.
    const neverResult = !!(asValue && m.ty && m.ty.k === 'never');
    if (neverResult) asValue = false;
    if (asValue) {
      // A unit-typed match (an arm block that ends in another match or if) has no value to carry.
      resultLty = m.ty && (m.ty.k === 'unit' || typeName(m.ty) === 'unit') ? 'void' : this.g.ltyChecked(m.ty, m, 'the match result');
      resultRuuTy = typeName(m.ty);
      if (resultLty !== 'void') {
        slot = this.reg();
        this.ins(`  ${slot} = alloca ${resultLty}`);
      }
    }
    let hasCatchAll = false;
    for (const arm of m.arms) {
      const p = arm.pattern;
      if (p.type === 'WildcardPattern' || p.type === 'BindingPattern') {
        // A guarded catch-all is not a catch-all: bind first, evaluate the guard, and
        // fall to the next arm when it is false, as the interpreter does. Only an
        // unguarded arm ends the match.
        const guarded = !!arm.guard;
        if (!guarded) hasCatchAll = true;
        const headB = this.block('match.any');
        const bodyB = this.block('match.arm');
        const nextB = guarded ? this.block('match.next') : null;
        this.br(headB);
        this.startBlock(headB);
        const saved = this.scope;
        this.scope = new Map(saved);
        if (p.type === 'BindingPattern') this.bindLocal(p.name, this.maybeClone(scrut));
        if (guarded) {
          const g = this.expr(arm.guard);
          this.ins(`  br i1 ${this.asBool(g, arm.guard)}, label %${bodyB}, label %${nextB}`);
          this.terminated = true;
          this.startBlock(bodyB);
        }
        this.armBody(arm, slot, resultLty, asValue, m.ty);
        this.scope = saved;
        if (!this.terminated) this.br(endB);
        if (!guarded) break;
        this.startBlock(nextB);
        continue;
      }
      // Pattern: tests run in order and each failure jumps to the next arm; when the code
      // falls out of patMatch every test passed and recs holds what the pattern binds.
      const bodyB = this.block('match.arm');
      const nextB = this.block('match.next');
      const recs = [];
      this.patMatch(p, scrut, nextB, recs);
      const saved = this.scope;
      this.scope = new Map(saved);
      for (const r of recs) { if (scrut.owned) r.v.owned = true; this.bindLocal(r.name, this.maybeClone(r.v)); }
      if (arm.guard) {
        const g = this.expr(arm.guard);
        this.ins(`  br i1 ${this.asBool(g, arm.guard)}, label %${bodyB}, label %${nextB}`);
        this.terminated = true;
      } else {
        this.br(bodyB);
      }
      this.startBlock(bodyB);
      this.armBody(arm, slot, resultLty, asValue, m.ty);
      this.scope = saved;
      if (!this.terminated) this.br(endB);
      this.startBlock(nextB);
    }
    if (!hasCatchAll) {
      const fallB = this.block('match.fallthrough');
      this.br(fallB);
      this.startBlock(fallB);
      this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(m)}, ptr ${this.g.stringGlobal('internal')}, ptr ${this.g.stringGlobal('no match arm matched')})`);
      this.ins('  unreachable');
      this.terminated = true;
    }
    if (neverResult) {
      // No arm falls through and a non-exhaustive match traps, so nothing reaches the
      // join block; leave it unstarted and mark the current block done.
      this.terminated = true;
      return new V('void', 'void', null, null);
    }
    this.startBlock(endB);
    // The temporary is freed here when an arm falls through, and by the exit frees when an arm
    // returns: most hot matches return from every arm, so a free only at the join would never run.
    if (tmpName && !this.terminated) {
      const tslot = this.scope.get(tmpName);
      if (tslot) {
        const tr = this.reg();
        this.ins(`  ${tr} = load ptr, ptr ${tslot.ptr}`);
        this.emitNullableFree(tslot, tr);
      }
      this.frees().length = tmpMark;
      this.scope.delete(tmpName);
    }
    if (!asValue) return null;
    if (!slot) return new V('void', 'void', resultRuuTy, m.ty);
    const r = this.reg();
    this.ins(`  ${r} = load ${resultLty}, ptr ${slot}`);
    return new V(resultLty, r, resultRuuTy, m.ty);
  }

  armBody(arm, slot, resultLty, asValue, matchTy = null) {
    if (!asValue) { this.branch(arm.body); return; }
    let v = this.branchValue(arm.body);
    // The match's result type is the slot's type, so an arm whose value is not already in that
    // representation has to be converted on the way in, exactly as a return or an argument is:
    // `match ... { Ok(x) => { x } Err(e) => { none } }` returned as ?string stores a bare string
    // pointer into an optional slot otherwise, and every reader of the result then treats the
    // string as a box (?? loads its first eight bytes as the payload pointer and faults).
    if (slot && v.lty !== 'void' && matchTy && matchTy.k === 'opt' && !(v.ty && v.ty.k === 'opt')) {
      v = this.coerceForTarget(v, matchTy, arm.body);
    }
    if (slot && v.lty !== 'void') this.ins(`  store ${resultLty} ${v.text}, ptr ${slot}`);
  }
}

// ---- expressions (FnGen prototype methods) ----

// The value of a read the IR marked `$owned` is carried as owned, so every copy site
// (maybeClone) can hand it over instead of copying it.
FnGen.prototype.expr = function (e) {
  const v = this.exprInner(e);
  if (!e || !e.$owned || !v || !v.ty || v.aliased) return v;
  const c = new V(v.lty, v.text, v.ruuTy, v.ty);
  Object.assign(c, v);
  c.owned = true;
  return c;
};

// A Vec read from a place that stays alive (an element, a field, a dereference) is marked, so the
// consumers that copy values (maybeClone, return) copy it instead of sharing the block.
function placeRead(v) {
  if (!v.ty || !isAggType(v.ty)) return v;
  const c = new V(v.lty, v.text, v.ruuTy, v.ty);
  c.aliased = true;
  return c;
}

// The interpreter copies aggregate values at well-defined points (let/var init,
// assignment, call arguments, literal elements, pattern and loop bindings). Decimals it
// shares, because they are immutable. maybeClone applies exactly that rule.
FnGen.prototype.maybeClone = function (v) {
  // A read the IR marked `$owned` is the last use of its local, so this consumer may take
  // the value itself: nothing can read or write it through the source again
  // (compiler/ir/takes.js).
  if (v.owned) return v;
  if (isVecTy(v.ty)) {
    // A Vec read out of an element, a field or a dereference leaves its source alive, and the
    // checker does not call that a move, so the value must be copied here, as the interpreter
    // does. Every other Vec (a moved local, a constructor, a call result) is already private.
    if (!v.aliased) return v;
    const r = this.reg();
    this.ins(`  ${r} = call ptr @${this.g.cloneName(v.ty, true)}(ptr ${v.text})`);
    return new V('ptr', r, v.ruuTy, v.ty);
  }
  if (v.ty && v.ty.k === 'dyn') return this.dynClone(v); // a trait object copies its payload through the vtable
  if (v.ty && isAggType(v.ty)) {
    // Read from a live place: copy all the way down, Vec fields included, as the interpreter does.
    const r = this.reg();
    this.ins(`  ${r} = call ptr @${this.g.cloneName(v.ty, !!v.aliased)}(ptr ${v.text})`);
    return new V('ptr', r, v.ruuTy, v.ty);
  }
  return v;
};

// The optional repr is null for none, a one-slot box for some. Wrapping a plain value
// (a returned value or an argument where the target type is ?T) boxes it.
FnGen.prototype.boxOpt = function (v, optTy) {
  const box = this.reg();
  this.ins(`  ${box} = call ptr @ruu_rt_alloc(i64 ${v.lty === 'i128' ? 16 : 8})`);
  this.ins(`  store ${v.lty} ${v.text}, ptr ${box}`);
  return new V('ptr', box, typeName(optTy), optTy);
};

// A value headed for an optional slot (a return, an argument, an aggregate field, a
// binding) wraps as some unless it already is the optional repr. Constant propagation
// leaves a folded literal annotated with its binding's ?T type while it still holds
// the raw value, so a literal source always boxes; none is already the empty repr.
FnGen.prototype.wrapOpt = function (v, node, optTy) {
  if (node && node.type === 'NoneLit') return v;
  const rawLit = node && (node.type === 'IntLit' || node.type === 'BoolLit' || node.type === 'FloatLit' || node.type === 'StringLit' || node.type === 'DecimalLit');
  if (!rawLit && v.ty && v.ty.k === 'opt') return v;
  return this.boxOpt(v, optTy);
};

// Store a value into slot `index` of an aggregate block.
FnGen.prototype.storeSlot = function (ptrText, index, v, node) {
  if (v.lty === 'i128') { // the slot holds a pointer to a fresh 16-byte cell (see slotAddr)
    const cell = this.reg();
    this.ins(`  ${cell} = call ptr @ruu_rt_alloc(i64 16)`);
    this.ins(`  store i128 ${v.text}, ptr ${cell}`);
    v = new V('ptr', cell, null, null);
  }
  const addr = this.reg();
  this.ins(`  ${addr} = getelementptr i8, ptr ${ptrText}, i64 ${index * 8}`);
  this.ins(`  store ${v.lty} ${v.text}, ptr ${addr}`);
};

FnGen.prototype.exprInner = function (e) {
  switch (e.type) {
    case 'IntLit': {
      const ty = typeName(e.ty) ?? 'int32';
      if (WIDE_INTS.has(ty)) return new V('i128', BigInt.asIntN(128, BigInt(e.value)).toString(), ty, e.ty);
      if (!INT_TYPES.has(ty) && ty !== 'timestamp') throw new UnsupportedByBackend('llvm', e, `integer type ${ty} is not in the llvm backend yet`);
      return new V('i64', bigintBits(e.value), ty, e.ty);
    }
    case 'BoolLit': return new V('i1', e.value ? '1' : '0', 'bool', e.ty);
    case 'StringLit':
      if (e.value.includes('\0')) throw new UnsupportedByBackend('llvm', e, 'a string literal holds a NUL byte, which a string cannot hold in the llvm and wasm backends');
      return new V('ptr', this.g.stringGlobal(e.value), 'string', e.ty);
    case 'Interp': {
      // "a={x}": text parts become string globals; expr parts render through the same
      // to_string lowering print() uses, then concat left to right.
      let acc = null, accFresh = false;
      for (const p of e.parts) {
        let operand, operandFresh = false;
        if (p.kind === 'text') {
          if (p.value === '') continue;
          operand = this.g.stringGlobal(p.value);
        } else {
          const sv = this.toStringOf(this.expr(p.expr), p.expr);
          operand = sv.text; operandFresh = !!sv.fresh;
        }
        if (acc === null) { acc = operand; accFresh = operandFresh; continue; }
        const r = this.reg();
        this.ins(`  ${r} = call ptr @ruu_rt_concat(ptr ${acc}, ptr ${operand})`);
        // concat copies both inputs, so a fresh temporary is dead right here
        if (accFresh) this.ins(`  call void @ruu_rt_free(ptr ${acc})`);
        if (operandFresh) this.ins(`  call void @ruu_rt_free(ptr ${operand})`);
        acc = r; accFresh = true;
      }
      if (acc === null) acc = this.g.stringGlobal('');
      const iv = new V('ptr', acc, 'string', e.ty ?? { k: 'prim', name: 'string' });
      if (accFresh) iv.fresh = true;
      return iv;
    }
    case 'DecimalLit': {
      const ty = typeName(e.ty) ?? 'decimal';
      if (!DEC_TYPES.has(ty)) throw new UnsupportedByBackend('llvm', e, `decimal literal of type ${ty}`);
      const neg = e.value.startsWith('-');
      const body = neg ? e.value.slice(1) : e.value;
      const dot = body.indexOf('.');
      const ipart = dot < 0 ? body : body.slice(0, dot);
      const fpart = dot < 0 ? '' : body.slice(dot + 1);
      const unscaled = BigInt((neg ? '-' : '') + (ipart + fpart));
      const r = this.reg();
      if (unscaled > (1n << 127n) - 1n || unscaled < -(1n << 127n)) {
        // Wider than 128 bits: the runtime reads the digits.
        this.ins(`  ${r} = call ptr @ruu_rt_dec_lit_str(ptr ${this.g.stringGlobal(unscaled.toString())}, i64 ${fpart.length}, i64 ${ty === 'money' ? 1 : 0})`);
      } else
      this.ins(`  ${r} = call ptr @ruu_rt_dec_lit(i128 ${unscaled}, i64 ${fpart.length}, i64 ${ty === 'money' ? 1 : 0})`);
      return new V('ptr', r, ty, e.ty);
    }
    case 'Path': {
      if (e.kind === 'variant' || (e.segments.length === 2 && e.ty && e.ty.k === 'named' && e.ty.kind === 'enum')) {
        if (e.segments.length !== 2) throw new UnsupportedByBackend('llvm', e, 'this variant path is not in the llvm backend yet');
        return this.enumConstruct(e.ty.name, e.segments[1], [], e);
      }
      if (e.segments.length !== 1) throw new UnsupportedByBackend('llvm', e, 'path expressions with more than one segment are not in the llvm backend yet');
      const name = e.segments[0];
      const localSlot = this.scope.get(name);
      const slot = localSlot ?? this.g.globalVars.get(name);
      // A captured name or a module variable outlives the read (a closure runs again, a global stays),
      // so an aggregate read from one is a live-place read like an element or a field.
      const liveName = !!slot && (!localSlot || localSlot.captured);
      if (slot) {
        if(slot.ready){const ready=this.reg(),ok=this.block(),bad=this.block();this.ins(`  ${ready} = load i1, ptr ${slot.ready}`);this.ins(`  br i1 ${ready}, label %${ok}, label %${bad}`);this.terminated=true;this.startBlock(bad);this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(e)}, ptr ${this.g.stringGlobal('init')}, ptr ${this.g.stringGlobal(`module var '${name}' read before initialization`)})`);this.ins('  unreachable');this.terminated=true;this.startBlock(ok);}
        if (slot.append) this.ins(`  call void @ruu_rt_share_local(ptr ${slot.append})`);
        const r = this.reg();
        this.ins(`  ${r} = load ${slot.lty}, ptr ${slot.ptr}`);
        const pv = new V(slot.lty, r, slot.ruuTy, slot.ty);
        return liveName ? placeRead(pv) : pv;
      }
      if (this.g.consts.has(name)) return this.g.consts.get(name);
      // A top-level fn used as a value: a static closure block [wrapper] whose wrapper
      // drops the env argument and forwards to the fn.
      if (e.ty && e.ty.k === 'fn' && this.g.fnTypes.has(name)) return this.fnValue(name, this.g.fnTypes.get(name), e);
      throw new UnsupportedByBackend('llvm', e, `'${name}' is not a local or a const here (function values are not in the llvm backend)`);
    }
    case 'StructLit': return this.structLit(e);
    case 'Closure': return this.closureLit(e);
    case 'TupleLit': {
      if (!e.elems.length) return new V('void', 'void', 'unit', e.ty);
      const ty = e.ty;
      if (!ty || ty.k !== 'tuple') throw new UnsupportedByBackend('llvm', e, 'this tuple has no resolved type here');
      const ptr = this.reg();
      this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${ty.elems.length * 8})`);
      e.elems.forEach((el, i) => {
        let v = this.expr(el);
        if (ty.elems[i] && ty.elems[i].k === 'opt') v = this.wrapOpt(v, el, ty.elems[i]);
        v = this.maybeClone(v);
        this.storeSlot(ptr, i, v, el);
      });
      return new V('ptr', ptr, null, ty);
    }
    case 'ArrayLit': {
      const ty = e.ty;
      if (!ty || ty.k !== 'array') throw new UnsupportedByBackend('llvm', e, 'this array has no resolved type here');
      const len = Number(ty.len);
      if (len !== e.elems.length) throw new UnsupportedByBackend('llvm', e, `array literal has ${e.elems.length} elements but type wants ${len}`);
      if (isWideTy(ty.elem)) throw new UnsupportedByBackend('llvm', e, 'an array of 128-bit integers is not in the llvm backend yet');
      const ptr = this.reg();
      this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${Math.max(1, len) * 8})`);
      e.elems.forEach((el, i) => {
        let v = this.expr(el);
        if (ty.elem && ty.elem.k === 'opt') v = this.wrapOpt(v, el, ty.elem);
        v = this.maybeClone(v);
        this.storeSlot(ptr, i, v, el);
      });
      return new V('ptr', ptr, null, ty);
    }
    case 'Field': {
      let obj = this.expr(e.object);
      let objectTy = e.object.ty;
      if (objectTy && objectTy.k === 'ref') { obj = this.derefV(obj, e.object); objectTy = objectTy.inner; }
      const { index, fieldTy } = this.fieldSlot({ ...e.object, ty: objectTy }, e.name, obj);
      const lty = llvmType(fieldTy);
      const addr = slotAddr(this, obj.text, index, fieldTy);
      const r = this.reg();
      this.ins(`  ${r} = load ${lty}, ptr ${addr}`);
      return placeRead(new V(lty, r, typeName(fieldTy), fieldTy));
    }
    case 'Index': {
      let obj = this.expr(e.object);
      if (obj.ty && obj.ty.k === 'ref') obj = this.derefV(obj, e.object);
      if (isVecTy(obj.ty)) {
        const elem = this.g.vecElemOf(obj.ty);
        if (!elem) throw new UnsupportedByBackend('llvm', e, 'indexing this Vec is not in the llvm backend yet');
        const addr = this.vecSlotAddr(e, obj);
        const lty = llvmType(elem);
        const r = this.reg();
        this.ins(`  ${r} = load ${lty}, ptr ${addr}`);
        return placeRead(new V(lty, r, typeName(elem), elem));
      }
      if (!obj.ty || obj.ty.k !== 'array') throw new UnsupportedByBackend('llvm', e, 'indexing is only supported for fixed arrays by the llvm backend yet');
      const off = this.checkedIndex(e, obj);
      const lty = llvmType(obj.ty.elem);
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${obj.text}, i64 ${off}`);
      const r = this.reg();
      this.ins(`  ${r} = load ${lty}, ptr ${addr}`);
      return placeRead(new V(lty, r, typeName(obj.ty.elem), obj.ty.elem));
    }
    case 'Pre': return e.v; // a value already computed (the right side of a compound assignment)
    case 'Binary': return this.binary(e, null);
    case 'Unary': {
      if (e.op === '*') {
        const v = this.expr(e.operand);
        if (!v.ty || v.ty.k !== 'ref') throw new UnsupportedByBackend('llvm', e, "dereferencing a non-reference is not in the llvm backend");
        return placeRead(this.derefV(v, e));
      }
      if (e.op === '!') {
        const v = this.expr(e.operand);
        if (v.lty !== 'i1') throw new UnsupportedByBackend('llvm', e, "'!' on a non-bool is not in the llvm backend");
        const r = this.reg();
        this.ins(`  ${r} = xor i1 ${v.text}, 1`);
        return new V('i1', r, 'bool', e.ty);
      }
      if (e.op === '-' && e.operand.type === 'IntLit' && WIDE_INTS.has(typeName(e.operand.ty) ?? '')) {
        // `-170141183460469231731687303715884105728` is a legal int128: the positive
        // literal does not fit the type, so negate the mathematical value directly,
        // as the interpreter's fast path does. When the negation itself does not fit,
        // fall through to the runtime negation, which traps with the interpreter's
        // message at this node's position.
        const tyN = typeName(e.operand.ty);
        const neg = -BigInt(e.operand.value);
        const [lo, hi] = tyN === 'int128' ? [-(2n ** 127n), 2n ** 127n - 1n] : [0n, 2n ** 128n - 1n];
        if (neg >= lo && neg <= hi) return new V('i128', BigInt.asIntN(128, neg).toString(), tyN, e.operand.ty);
      }
      if (e.op === '-') {
        const v = this.expr(e.operand);
        if (v.lty === 'i64') {
          const r = this.reg();
          this.ins(`  ${r} = call i64 @ruu_rt_neg(i64 ${v.text}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int64')}, ptr ${this.loc(e)})`);
          return new V('i64', r, v.ruuTy, v.ty);
        }
        if (v.lty === 'i128') {
          const [vLo, vHi] = this.split128(v.text);
          const r = this.call128('ruu_rt_neg128', `, i64 ${vLo}, i64 ${vHi}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int128')}, ptr ${this.loc(e)}`);
          return new V('i128', r, v.ruuTy, v.ty);
        }
        if (isDecType(v.ty)) {
          const r = this.reg();
          this.ins(`  ${r} = call ptr @ruu_rt_dec_neg(ptr ${v.text})`);
          return new V('ptr', r, v.ruuTy, v.ty);
        }
        if (v.lty === 'double') {
          const r = this.reg();
          this.ins(`  ${r} = fneg double ${v.text}`);
          return new V('double', r, v.ruuTy, v.ty);
        }
        throw new UnsupportedByBackend('llvm', e, "unary '-' on this type is not in the llvm backend");
      }
      throw new UnsupportedByBackend('llvm', e, `unary ${e.op} is not in the llvm backend yet`);
    }
    case 'Cast': return this.castExpr(e);
    case 'Call': return this.call(e);
    case 'If': return this.ifExpr(e);
    case 'Match': return this.matchGen(e, true);
    case 'Await': {
      // A lazy task, run here on the calling thread. The C helper calls the thunk the task
      // block starts with, then releases the block: no thread, no scheduler, no cancellation.
      const v = this.expr(e.operand);
      const r = this.reg();
      this.ins(`  ${r} = call i64 @ruu_rt_task_await(ptr ${v.text}, ptr ${this.loc(e)})`);
      return new V('i64', r, 'int64', e.ty);
    }
    case 'UnsafeBlock': return this.expr(e.body); // the interpreter runs it as a plain block
    // The interpreter journals the block's writes and replays the undos only when a Trap
    // leaves the block; every other exit (fall-through, return, break, `?`) commits. No ruu
    // construct catches a trap (`?` maps none/Err to an early return) and a compiled trap
    // prints and exits the process, so the undo replay can only mutate memory nobody reads
    // again: it is unobservable, and the block compiles as its body.
    case 'AtomicBlock': return this.expr(e.body);
    case 'Block': {
      let out = new V('void', 'void', null, null);
      const mark = this.frees().length;
      if (!e.tail) this.markFreeLets(e.stmts, null);
      this.scoped(() => {
        for (const s of e.stmts) {
          if (this.terminated) break;
          this.stmt(s);
        }
        if (e.tail && !this.terminated) out = this.expr(e.tail);
        if (!e.tail) this.flushFrees(mark);
      });
      this.frees().length = mark;
      return out;
    }
    case 'Range': throw new UnsupportedByBackend('llvm', e, 'a range is only supported directly in a for loop');
    case 'FloatLit': {
      const v = literalOf(e);
      if (!v) throw new UnsupportedByBackend('llvm', e, 'this float literal is not in the llvm backend yet');
      return v;
    }
    case 'NoneLit': return new V('ptr', 'null', typeName(e.ty) ?? 'none', e.ty ?? null);
    case 'OptRecv': {
      // The receiver of a `?.` call, evaluated only after the none check passed. The
      // box of the optional is the slot holding the inner value, so a reference
      // receiver is the box itself; a by-value receiver loads the value out of it.
      const o = e.saved ?? this.expr(e.origin);
      if (o.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, 'this optional receiver is not in the llvm backend yet');
      // A dyn receiver: the box holds the fat block pointer, which is the reference.
      if (e.ty && e.ty.k === 'ref' && e.ty.inner && e.ty.inner.k === 'dyn') {
        const r0 = this.reg();
        this.ins(`  ${r0} = load ptr, ptr ${o.text}`);
        return new V('ptr', r0, null, e.ty);
      }
      if (e.ty && e.ty.k === 'ref') return new V('ptr', o.text, typeName(e.ty), e.ty);
      const innerLty = this.g.ltyChecked(e.inner, e, 'the value inside an optional receiver');
      const r = this.reg();
      this.ins(`  ${r} = load ${innerLty}, ptr ${o.text}`);
      return new V(innerLty, r, typeName(e.inner), e.inner);
    }
    case 'Try': {
      const v = this.expr(e.operand);
      if (v.ty && v.ty.k === 'named' && v.ty.kind === 'enum' && v.lty === 'ptr') {
        // `?` on a Result: an Err leaves the function as-is (the interpreter's ReturnSig
        // carries the whole value), an Ok unwraps its payload. Neither is cloned there.
        if (parseInstanceName(v.ty.name).base !== 'Result') throw new UnsupportedByBackend('llvm', e, '? on this value is not in the llvm backend yet');
        // Any Result return type works: an Err block is the same two words whatever the Ok type is.
        if (!isResultTy(this.sig.ret.ty) || this.sig.ret.lty !== 'ptr') {
          throw new UnsupportedByBackend('llvm', e, '? on a Result needs the function to return a Result');
        }
        const enumI = this.g.enumInfo(v.ty.name);
        const okIdx = enumI.variants.findIndex((x) => x.name === 'Ok');
        const errIdx = enumI.variants.findIndex((x) => x.name === 'Err');
        if (okIdx < 0 || errIdx < 0 || enumI.variants[okIdx].types.length !== 1) {
          throw new UnsupportedByBackend('llvm', e, 'this Result shape is not in the llvm backend yet');
        }
        const tag = this.reg();
        this.ins(`  ${tag} = load i64, ptr ${v.text}`);
        const isOk = this.reg();
        this.ins(`  ${isOk} = icmp eq i64 ${tag}, ${okIdx}`);
        const okB = this.block('try.ok'), errB = this.block('try.err'), joinB = this.block('try.join');
        this.ins(`  br i1 ${isOk}, label %${okB}, label %${errB}`);
        this.terminated = true;
        this.startBlock(errB);
        // An Err leaves as-is, but still through the one exit path that runs the
        // postconditions, shield wipes and exit frees - a bare `ret` skipped all three.
        this.retValue(v, e);
        this.startBlock(okB);
        const pt = enumI.variants[okIdx].types[0];
        if (pt && pt.k === 'unit') {
          // Result<()>: Ok carries nothing to read.
          this.br(joinB);
          this.startBlock(joinB);
          return new V('void', 'void', 'unit', pt);
        }
        const lty = this.g.ltyChecked(pt, e, 'the value under ?');
        const addr = this.reg();
        this.ins(`  ${addr} = getelementptr i8, ptr ${v.text}, i64 8`);
        const r = this.reg();
        this.ins(`  ${r} = load ${lty}, ptr ${addr}`);
        this.br(joinB);
        this.startBlock(joinB);
        return new V(lty, r, typeName(pt), pt);
      }
      if (!v.ty || v.ty.k !== 'opt' || v.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, '? on this value is not in the llvm backend yet');
      if (!e.trap && (!this.sig.ret.ty || this.sig.ret.ty.k !== 'opt' || this.sig.ret.lty !== 'ptr')) {
        throw new UnsupportedByBackend('llvm', e, '? on an optional needs the function to return an optional');
      }
      const innerLty = this.g.ltyChecked(v.ty.inner, e, 'the value under ?');
      const isSome = this.reg();
      this.ins(`  ${isSome} = icmp ne ptr ${v.text}, null`);
      const someB = this.block('try.some'), noneB = this.block('try.none'), joinB = this.block('try.join');
      this.ins(`  br i1 ${isSome}, label %${someB}, label %${noneB}`);
      this.terminated = true;
      this.startBlock(noneB);
      if (e.trap) {
        this.ins(`  call void @ruu_rt_trap(ptr ${this.loc(e)}, ptr ${this.g.stringGlobal('unwrap')}, ptr ${this.g.stringGlobal('core::unwrap on none')})`);
        this.ins('  unreachable');
      } else {
        // none propagates as the function's none - through the same exit path that runs
        // the postconditions, shield wipes and exit frees.
        this.retValue(new V('ptr', 'null', typeName(this.sig.ret.ty) ?? 'none', this.sig.ret.ty), e);
      }
      this.terminated = true;
      this.startBlock(someB);
      const r = this.reg();
      this.ins(`  ${r} = load ${innerLty}, ptr ${v.text}`);
      this.br(joinB);
      this.startBlock(joinB);
      return new V(innerLty, r, typeName(v.ty.inner), v.ty.inner);
    }
    case 'OptionalField': {
      const o = this.expr(e.object);
      if (!o.ty || o.ty.k !== 'opt' || o.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, '?. on this value is not in the llvm backend yet');
      const inner = o.ty.inner;
      const objLty = this.g.ltyChecked(inner, e, 'the value under ?.');
      const resTy = e.ty && e.ty.k === 'opt' ? e.ty : null;
      if (!resTy) throw new UnsupportedByBackend('llvm', e, '?. here does not produce an optional');
      const isSome = this.reg();
      this.ins(`  ${isSome} = icmp ne ptr ${o.text}, null`);
      const someB = this.block('optf.some'), noneB = this.block('optf.none'), joinB = this.block('optf.join');
      this.ins(`  br i1 ${isSome}, label %${someB}, label %${noneB}`);
      this.terminated = true;
      this.startBlock(someB);
      const obj = this.reg();
      this.ins(`  ${obj} = load ${objLty}, ptr ${o.text}`);
      const objV = new V(objLty, obj, typeName(inner), inner);
      const { index, fieldTy } = this.fieldSlot({ ...e.object, ty: inner }, e.name, objV);
      const flty = llvmType(fieldTy);
      if (!flty) throw new UnsupportedByBackend('llvm', e, `field '${e.name}' has a type this backend cannot represent`);
      const addr = slotAddr(this, obj, index, fieldTy);
      const fv = this.reg();
      this.ins(`  ${fv} = load ${flty}, ptr ${addr}`);
      // A field that is itself optional passes through; a plain field re-boxes as some.
      let someOut = fv;
      if (!fieldTy || fieldTy.k !== 'opt') {
        someOut = this.reg();
        this.ins(`  ${someOut} = call ptr @ruu_rt_alloc(i64 ${flty === 'i128' ? 16 : 8})`);
        this.ins(`  store ${flty} ${fv}, ptr ${someOut}`);
      }
      const fromSome = this.curLabel;
      this.br(joinB);
      this.startBlock(noneB);
      this.br(joinB);
      this.startBlock(joinB);
      const r = this.reg();
      this.ins(`  ${r} = phi ptr [ ${someOut}, %${fromSome} ], [ null, %${noneB} ]`);
      return new V('ptr', r, typeName(resTy), resTy);
    }
    case 'Old': {
      const s = this.oldSlots && this.oldSlots.get(e);
      if (!s) throw new UnsupportedByBackend('llvm', e, 'old() outside a contract is not in the llvm backend yet');
      const r = this.reg();
      this.ins(`  ${r} = load ${s.lty}, ptr ${s.ptr}`);
      return new V(s.lty, r, s.ruuTy, s.ty);
    }
    case 'Borrow': {
      // `&x` / `&mut x` where x is already a trait object: the fat block is the
      // reference, so the borrow reuses it (mutations through &mut dyn still land on
      // the same payload).
      if (e.ty && e.ty.k === 'ref' && e.ty.inner && e.ty.inner.k === 'dyn' && e.operand.ty && e.operand.ty.k === 'dyn') {
        const v = this.expr(e.operand);
        return new V('ptr', v.text, null, e.ty);
      }
      const b = this.borrowAddr(e);
      return new V('ptr', b.addr, typeName(e.ty), e.ty);
    }
    default: throw new UnsupportedByBackend('llvm', e, `${e.type} is not in the llvm backend yet`);
  }
};

FnGen.prototype.binary = function (e, leftV) {
  const op = e.op;
  if (op === '&&' || op === '||') return this.logic(e);
  if (op === '??') {
    const l = leftV ?? this.expr(e.left);
    if (!l.ty || l.ty.k !== 'opt' || l.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, '?? on this value is not in the llvm backend yet ');
    // A `??` whose right side is also optional stays optional (a ?? b); otherwise it
    // unwraps: some is the one-slot box, none falls to the right side.
    const rhsOpt = e.right.ty && e.right.ty.k === 'opt';
    const innerLty = rhsOpt ? 'ptr' : this.g.ltyChecked(l.ty.inner, e, 'the value under ??');
    const isSome = this.reg();
    this.ins(`  ${isSome} = icmp ne ptr ${l.text}, null`);
    const someB = this.block('coalesce.some'), rhsB = this.block('coalesce.rhs'), joinB = this.block('coalesce.join');
    this.ins(`  br i1 ${isSome}, label %${someB}, label %${rhsB}`);
    this.terminated = true;
    this.startBlock(someB);
    let someVal = l.text;
    if (!rhsOpt) {
      someVal = this.reg();
      this.ins(`  ${someVal} = load ${innerLty}, ptr ${l.text}`);
    }
    const fromSome = this.curLabel;
    this.br(joinB);
    this.startBlock(rhsB);
    const r = this.expr(e.right);
    if (r.lty !== innerLty) throw new UnsupportedByBackend('llvm', e.right, 'the two sides of ?? do not line up here');
    const fromRhs = this.curLabel;
    const fellThrough = !this.terminated;
    if (fellThrough) this.br(joinB);
    this.startBlock(joinB);
    const out = this.reg();
    if (fellThrough) this.ins(`  ${out} = phi ${innerLty} [ ${someVal}, %${fromSome} ], [ ${r.text}, %${fromRhs} ]`);
    else this.ins(`  ${out} = phi ${innerLty} [ ${someVal}, %${fromSome} ]`);
    const outTy = rhsOpt ? (r.ty ?? l.ty) : (r.ty ?? l.ty.inner);
    return new V(innerLty, out, typeName(outTy), outTy);
  }
  const l = leftV ?? this.expr(e.left);
  const r = this.expr(e.right);
  if (op === '==' || op === '!=') {
    let eq;
    if ((l.ty && l.ty.k === 'opt') || (r.ty && r.ty.k === 'opt')) {
      if (e.left.type !== 'NoneLit' && e.right.type !== 'NoneLit') {
        throw new UnsupportedByBackend('llvm', e, 'comparing two optional values is not in the llvm backend yet');
      }
      if (l.lty !== 'ptr' || r.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, 'cannot compare an optional with a non-optional here');
      eq = this.reg();
      this.ins(`  ${eq} = icmp eq ptr ${l.text}, ${r.text}`);
      if (op === '!=') {
        const r2 = this.reg();
        this.ins(`  ${r2} = xor i1 ${eq}, 1`);
        return new V('i1', r2, 'bool', { k: 'prim', name: 'bool' });
      }
      return new V('i1', eq, 'bool', { k: 'prim', name: 'bool' });
    }
    if (l.ty && isAggType(l.ty)) {
      eq = this.reg();
      this.ins(`  ${eq} = call i1 @${this.g.eqName(l.ty)}(ptr ${l.text}, ptr ${r.text})`);
    } else if (isDecType(l.ty)) {
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_rt_dec_cmp(ptr ${l.text}, ptr ${r.text})`);
      eq = this.reg();
      this.ins(`  ${eq} = icmp eq i32 ${c}, 0`);
    } else if (isStdBlockTy(l.ty) || isStdBlockTy(r.ty)) {
      eq = this.reg();
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_std_blk_eq(ptr ${l.text}, ptr ${r.text}, i64 ${blkKind(isStdBlockTy(l.ty) ? l.ty : r.ty)})`);
      this.ins(`  ${eq} = icmp ne i32 ${c}, 0`);
    } else if (l.lty === 'ptr' && (typeName(l.ty) === 'secret' || typeName(r.ty) === 'secret')) {
      throw new UnsupportedByBackend('llvm', e, 'equality on a secret is not in the llvm backend (use crypto::secret_eq)');
    } else if (l.lty === 'ptr' && BYTES_LIKE.has(typeName(l.ty))) {
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_std_bytes_eq(ptr ${l.text}, ptr ${r.text})`);
      eq = this.reg();
      this.ins(`  ${eq} = icmp ne i32 ${c}, 0`);
    } else if (l.lty === 'ptr') {
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_rt_streq(ptr ${l.text}, ptr ${r.text})`);
      eq = this.reg();
      this.ins(`  ${eq} = icmp ne i32 ${c}, 0`);
      // streq only reads; a fresh temporary is dead once it has answered
      if (l.fresh) this.ins(`  call void @ruu_rt_free(ptr ${l.text})`);
      if (r.fresh) this.ins(`  call void @ruu_rt_free(ptr ${r.text})`);
    } else if (l.lty === 'double') {
      eq = this.reg();
      this.ins(`  ${eq} = fcmp oeq double ${l.text}, ${r.text}`);
    } else {
      if (l.lty !== r.lty) throw new UnsupportedByBackend('llvm', e, `cannot compare ${l.lty} with ${r.lty} here`);
      eq = this.reg();
      this.ins(`  ${eq} = icmp eq ${l.lty} ${l.text}, ${r.text}`);
    }
    if (op === '!=') {
      const r2 = this.reg();
      this.ins(`  ${r2} = xor i1 ${eq}, 1`);
      return new V('i1', r2, 'bool', { k: 'prim', name: 'bool' });
    }
    return new V('i1', eq, 'bool', { k: 'prim', name: 'bool' });
  }
  if (['<', '>', '<=', '>='].includes(op)) {
    const PRED = { '<': 0, '>': 1, '<=': 2, '>=': 3 };
    if (isDecType(l.ty)) {
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_rt_dec_cmp(ptr ${l.text}, ptr ${r.text})`);
      const res = this.reg();
      const want = ['slt', 'sgt', 'sle', 'sge'][PRED[op]];
      this.ins(`  ${res} = icmp ${want} i32 ${c}, 0`);
      return new V('i1', res, 'bool', { k: 'prim', name: 'bool' });
    }
    if (l.lty === 'double') {
      const pred = { '<': 'olt', '>': 'ogt', '<=': 'ole', '>=': 'oge' }[op];
      const r1 = this.reg();
      this.ins(`  ${r1} = fcmp ${pred} double ${l.text}, ${r.text}`);
      return new V('i1', r1, 'bool', { k: 'prim', name: 'bool' });
    }
    if (l.lty === 'ptr' && typeName(l.ty) === 'string' && r.lty === 'ptr') {
      // UTF-16 code unit order, as the interpreter compares strings.
      const c = this.reg();
      this.ins(`  ${c} = call i64 @ruu_std_str_compare(ptr ${l.text}, ptr ${r.text})`);
      if (l.fresh) this.ins(`  call void @ruu_rt_free(ptr ${l.text})`);
      if (r.fresh) this.ins(`  call void @ruu_rt_free(ptr ${r.text})`);
      const res = this.reg();
      this.ins(`  ${res} = icmp ${['slt', 'sgt', 'sle', 'sge'][PRED[op]]} i64 ${c}, 0`);
      return new V('i1', res, 'bool', { k: 'prim', name: 'bool' });
    }
    if (l.lty !== 'i64' && l.lty !== 'i128') throw new UnsupportedByBackend('llvm', e, `operator ${op} on this type is not in the llvm backend yet`);
    if (l.lty !== r.lty) throw new UnsupportedByBackend('llvm', e, `cannot compare ${l.lty} with ${r.lty} here`);
    const unsigned = (l.ruuTy ?? '').startsWith('u');
    const pred = { '<': unsigned ? 'ult' : 'slt', '>': unsigned ? 'ugt' : 'sgt', '<=': unsigned ? 'ule' : 'sle', '>=': unsigned ? 'uge' : 'sge' }[op];
    const r1 = this.reg();
    this.ins(`  ${r1} = icmp ${pred} ${l.lty} ${l.text}, ${r.text}`);
    return new V('i1', r1, 'bool', { k: 'prim', name: 'bool' });
  }
  if (isDecType(l.ty) && ['+', '-', '*', '/'].includes(op)) {
    if (!isDecType(r.ty)) throw new UnsupportedByBackend('llvm', e, `operator ${op} between a decimal and a non-decimal is not in the llvm backend yet`);
    const OPC = { '+': 0, '-': 1, '*': 2, '/': 3 };
    const r1 = this.reg();
    this.ins(`  ${r1} = call ptr @ruu_rt_dec_op(i32 ${OPC[op]}, ptr ${l.text}, ptr ${r.text}, ptr ${this.loc(e)})`);
    return new V('ptr', r1, typeName(e.ty), e.ty);
  }
  if (l.lty === 'ptr' && op === '+' && typeName(l.ty) === 'string') {
    const r1 = this.reg();
    this.ins(`  ${r1} = call ptr @ruu_rt_concat(ptr ${l.text}, ptr ${r.text})`);
    if (l.fresh) this.ins(`  call void @ruu_rt_free(ptr ${l.text})`);
    if (r.fresh) this.ins(`  call void @ruu_rt_free(ptr ${r.text})`);
    return fresh(new V('ptr', r1, 'string', l.ty));
  }
  if (l.lty === 'double' && ['+', '-', '*', '/', '%'].includes(op)) {
    if (r.lty !== 'double') throw new UnsupportedByBackend('llvm', e, `operator ${op} between a float and a non-float is not in the llvm backend yet`);
    const fop = { '+': 'fadd', '-': 'fsub', '*': 'fmul', '/': 'fdiv', '%': 'frem' }[op];
    let r1 = this.reg();
    this.ins(`  ${r1} = ${fop} double ${l.text}, ${r.text}`);
    if (l.ruuTy === 'float32') r1 = this.fround32(r1);
    return new V('double', r1, l.ruuTy, l.ty);
  }
  if (l.lty === 'i64' && ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>'].includes(op)) {
    const OPC = { '+': 0, '-': 1, '*': 2, '/': 3, '%': 4, '&': 5, '|': 6, '^': 7, '<<': 8, '>>': 9 };
    if (['&','|','^'].includes(op)) {
      const result=this.reg();
      this.ins(`  ${result} = ${{'&':'and','|':'or','^':'xor'}[op]} i64 ${l.text}, ${r.text}`);
      return new V('i64',result,l.ruuTy,l.ty);
    }
    if (['+','-','*'].includes(op)) {
      // Widen first: no overflowing LLVM instruction and no speculative trap.
      // Only the cold failure edge calls the existing exact-message runtime.
      const name=l.ruuTy??'int64', bits=Number(name.match(/\d+/)[0]), unsigned=name.startsWith('u');
      const a=this.reg(),b=this.reg(),wide=this.reg(),low=this.reg(),high=this.reg(),bad=this.reg();
      this.ins(`  ${a} = ${unsigned?'zext':'sext'} i64 ${l.text} to i128`);
      this.ins(`  ${b} = ${unsigned?'zext':'sext'} i64 ${r.text} to i128`);
      this.ins(`  ${wide} = ${{'+':'add','-':'sub','*':'mul'}[op]} i128 ${a}, ${b}`);
      const min=unsigned?0n:-(1n<<BigInt(bits-1)),max=(1n<<BigInt(unsigned?bits:bits-1))-1n;
      this.ins(`  ${low} = icmp ${unsigned && op==='*'?'ult':'slt'} i128 ${wide}, ${min}`);
      this.ins(`  ${high} = icmp ${unsigned && op==='*'?'ugt':'sgt'} i128 ${wide}, ${max}`);
      this.ins(`  ${bad} = or i1 ${low}, ${high}`);
      const slow=this.block('int.slow'),fast=this.block('int.fast'),end=this.block('int.end');
      this.ins(`  br i1 ${bad}, label %${slow}, label %${fast}`);
      this.terminated=true;this.startBlock(slow);
      const checked=this.reg();
      this.ins(`  ${checked} = call i64 @ruu_rt_intop(i32 ${OPC[op]}, i64 ${l.text}, i64 ${r.text}, ptr ${this.g.stringGlobal(name)}, ptr ${this.loc(e)})`);
      this.br(end);this.startBlock(fast);
      const truncated=this.reg();this.ins(`  ${truncated} = trunc i128 ${wide} to i64`);
      this.br(end);this.startBlock(end);
      const result=this.reg();this.ins(`  ${result} = phi i64 [ ${checked}, %${slow} ], [ ${truncated}, %${fast} ]`);
      return new V('i64',result,l.ruuTy,l.ty);
    }
    if (op === '/' || op === '%') {
      // Inline the common case: a divisor that is neither zero nor (for signed types) -1 cannot trap or
      // overflow, so it is one hardware divide. Zero, -1, and every shift stay on the exact-message runtime call.
      const name2 = l.ruuTy ?? 'int64', uns = name2.startsWith('u');
      const bad = this.reg(), isz = this.reg();
      this.ins(`  ${isz} = icmp eq i64 ${r.text}, 0`);
      if (uns) this.ins(`  ${bad} = or i1 ${isz}, false`);
      else {
        const m1 = this.reg();
        this.ins(`  ${m1} = icmp eq i64 ${r.text}, -1`);
        this.ins(`  ${bad} = or i1 ${isz}, ${m1}`);
      }
      const slow = this.block('div.slow'), fast = this.block('div.fast'), end = this.block('div.end');
      this.ins(`  br i1 ${bad}, label %${slow}, label %${fast}`);
      this.terminated = true; this.startBlock(slow);
      const checked = this.reg();
      this.ins(`  ${checked} = call i64 @ruu_rt_intop(i32 ${OPC[op]}, i64 ${l.text}, i64 ${r.text}, ptr ${this.g.stringGlobal(name2)}, ptr ${this.loc(e)})`);
      this.br(end); this.startBlock(fast);
      const q = this.reg();
      this.ins(`  ${q} = ${uns ? (op === '/' ? 'udiv' : 'urem') : (op === '/' ? 'sdiv' : 'srem')} i64 ${l.text}, ${r.text}`);
      this.br(end); this.startBlock(end);
      const res = this.reg();
      this.ins(`  ${res} = phi i64 [ ${checked}, %${slow} ], [ ${q}, %${fast} ]`);
      return new V('i64', res, l.ruuTy, l.ty);
    }
    if ((op === '<<' || op === '>>') && /\d+/.test(l.ruuTy ?? 'int64')) {
      // Inline the in-range case (0 <= amount < width, one unsigned compare); an out of range
      // amount takes the same exact-message runtime call as before.
      const name3 = l.ruuTy ?? 'int64', bits3 = Number(name3.match(/\d+/)[0]), uns3 = name3.startsWith('u');
      const bad = this.reg();
      this.ins(`  ${bad} = icmp uge i64 ${r.text}, ${bits3}`);
      const slow = this.block('sh.slow'), fast = this.block('sh.fast'), end = this.block('sh.end');
      this.ins(`  br i1 ${bad}, label %${slow}, label %${fast}`);
      this.terminated = true; this.startBlock(slow);
      const checked = this.reg();
      this.ins(`  ${checked} = call i64 @ruu_rt_intop(i32 ${OPC[op]}, i64 ${l.text}, i64 ${r.text}, ptr ${this.g.stringGlobal(name3)}, ptr ${this.loc(e)})`);
      this.br(end); this.startBlock(fast);
      let q = this.reg();
      if (op === '>>') this.ins(`  ${q} = ${uns3 ? 'lshr' : 'ashr'} i64 ${l.text}, ${r.text}`);
      else {
        this.ins(`  ${q} = shl i64 ${l.text}, ${r.text}`);
        if (bits3 < 64) {
          const q2 = this.reg();
          if (uns3) this.ins(`  ${q2} = and i64 ${q}, ${(1n << BigInt(bits3)) - 1n}`);
          else {
            const t = this.reg();
            this.ins(`  ${t} = shl i64 ${q}, ${64 - bits3}`);
            this.ins(`  ${q2} = ashr i64 ${t}, ${64 - bits3}`);
          }
          q = q2;
        }
      }
      this.br(end); this.startBlock(end);
      const res = this.reg();
      this.ins(`  ${res} = phi i64 [ ${checked}, %${slow} ], [ ${q}, %${fast} ]`);
      return new V('i64', res, l.ruuTy, l.ty);
    }
    const r1 = this.reg();
    this.ins(`  ${r1} = call i64 @ruu_rt_intop(i32 ${OPC[op]}, i64 ${l.text}, i64 ${r.text}, ptr ${this.g.stringGlobal(l.ruuTy ?? 'int64')}, ptr ${this.loc(e)})`);
    return new V('i64', r1, l.ruuTy, l.ty);
  }
  if (l.lty === 'i128' && ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>'].includes(op)) {
    let rText = r.text;
    if (r.lty !== 'i128') {
      // A shift amount keeps its own (64-bit) type; widen it for the runtime call.
      if (r.lty !== 'i64' || (op !== '<<' && op !== '>>')) throw new UnsupportedByBackend('llvm', e, `operator ${op} between a 128-bit and a 64-bit integer is not in the llvm backend yet`);
      rText = this.reg();
      const ext = (r.ruuTy ?? '').startsWith('u') ? 'zext' : 'sext';
      this.ins(`  ${rText} = ${ext} i64 ${r.text} to i128`);
    }
    const OPC = { '+': 0, '-': 1, '*': 2, '/': 3, '%': 4, '&': 5, '|': 6, '^': 7, '<<': 8, '>>': 9 };
    const [lLo, lHi] = this.split128(l.text);
    const [rLo, rHi] = this.split128(rText);
    const r1 = this.call128('ruu_rt_intop128', `, i32 ${OPC[op]}, i64 ${lLo}, i64 ${lHi}, i64 ${rLo}, i64 ${rHi}, ptr ${this.g.stringGlobal(l.ruuTy ?? 'int128')}, ptr ${this.loc(e)}`);
    return new V('i128', r1, l.ruuTy, l.ty);
  }
  throw new UnsupportedByBackend('llvm', e, `operator ${op} on this type is not in the llvm backend yet`);
};

// && and || short-circuit, so they need real blocks and a phi.
FnGen.prototype.logic = function (e) {
  const l = this.expr(e.left);
  const lhs = this.asBool(l, e.left);
  const rhsB = this.block('logic.rhs'), endB = this.block('logic.end');
  const fromL = this.curLabel;
  if (e.op === '&&') this.ins(`  br i1 ${lhs}, label %${rhsB}, label %${endB}`);
  else this.ins(`  br i1 ${lhs}, label %${endB}, label %${rhsB}`);
  this.terminated = true;
  this.startBlock(rhsB);
  const rv = this.expr(e.right);
  const rhs = this.asBool(rv, e.right);
  const fromR = this.curLabel;
  const fellThrough = !this.terminated;
  if (fellThrough) this.br(endB);
  this.startBlock(endB);
  const r = this.reg();
  const short = e.op === '&&' ? '0' : '1';
  if (fellThrough) this.ins(`  ${r} = phi i1 [ ${short}, %${fromL} ], [ ${rhs}, %${fromR} ]`);
  else this.ins(`  ${r} = phi i1 [ ${short}, %${fromL} ]`);
  return new V('i1', r, 'bool', { k: 'prim', name: 'bool' });
};

FnGen.prototype.toStringOf = function (v, node) {
  if (v.ty && v.ty.k === 'never') return new V('ptr', this.g.stringGlobal('never'), 'string', { k: 'prim', name: 'string' }); // a never value cannot exist; this code is unreachable
  if (isStdBlockTy(v.ty)) {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_std_blk_tos(ptr ${v.text}, i64 ${blkKind(v.ty)})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (isVecTy(v.ty)) {
    const elem = this.g.vecElemOf(v.ty);
    if (!elem) throw new UnsupportedByBackend('llvm', node, `to_string for ${describeType(v.ty)} is not in the llvm backend yet`);
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_vec_tos(ptr ${v.text}, ptr @${this.g.slotTosName(elem)})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (v.ty && v.ty.k === 'opt') {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_opt_tos(ptr ${v.text}, ptr @${this.g.slotTosName(v.ty.inner)})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (v.ty && isAggType(v.ty) && !isVecTy(v.ty)) {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @${this.g.tosName(v.ty)}(ptr ${v.text})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (isDecType(v.ty)) {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_dec_to_string(ptr ${v.text})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (v.lty === 'double') {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_f64_to_string(double ${v.text})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (v.lty === 'ptr' && BYTES_LIKE.has(typeName(v.ty))) {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_std_crypto_to_hex(ptr ${v.text})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  if (v.lty === 'ptr' && typeName(v.ty) === 'secret') throw new UnsupportedByBackend('llvm', node, 'to_string for a secret is not in the llvm backend');
  if (v.lty === 'ptr' && typeName(v.ty) === 'secure_id') return new V('ptr', v.text, 'string', { k: 'prim', name: 'string' });
  if (v.lty === 'ptr') return v;
  if (v.lty === 'i1') {
    const w = this.reg();
    this.ins(`  ${w} = zext i1 ${v.text} to i32`);
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_bool_to_string(i32 ${w})`);
    return fresh(new V('ptr', r, 'string', { k: 'prim', name: 'string' }));
  }
  if (v.lty === 'i64') {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_i64_to_string(i64 ${v.text}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int64')})`);
    return fresh(new V('ptr', r, 'string', { k: 'prim', name: 'string' }));
  }
  if (v.lty === 'i128') {
    const [sLo, sHi] = this.split128(v.text);
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_to_string_i128(i64 ${sLo}, i64 ${sHi}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int128')})`);
    return new V('ptr', r, 'string', { k: 'prim', name: 'string' });
  }
  throw new UnsupportedByBackend('llvm', node, 'to_string on this value is not in the llvm backend yet');
};

FnGen.prototype.castExpr = function (e) {
  const to = e.ty;
  const toName = syntaxTypeName(to);
  const v = this.expr(e.expr);
  // int64 <-> timestamp: the same 64 bits, only the type changes (no range check, like the interpreter).
  if (toName === 'timestamp' && v.lty === 'i64' && v.ruuTy === 'int64') return new V('i64', v.text, 'timestamp', to);
  if (toName === 'int64' && v.lty === 'i64' && v.ruuTy === 'timestamp') return new V('i64', v.text, 'int64', to);
  if (toName && (INT_TYPES.has(toName) || WIDE_INTS.has(toName))) {
    if (v.lty === 'i128') {
      const [cLo, cHi] = this.split128(v.text);
      const r = this.call128('ruu_rt_cast_from_128', `, i64 ${cLo}, i64 ${cHi}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int128')}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)}`);
      if (WIDE_INTS.has(toName)) return new V('i128', r, toName, to);
      const t = this.reg();
      this.ins(`  ${t} = trunc i128 ${r} to i64`);
      return new V('i64', t, toName, to);
    }
    if (v.lty === 'i64' && WIDE_INTS.has(toName)) {
      const r = this.call128('ruu_rt_cast_to_128', `, i64 ${v.text}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int64')}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)}`);
      return new V('i128', r, toName, to);
    }
    if (v.lty === 'i64') {
      const r = this.reg();
      this.ins(`  ${r} = call i64 @ruu_rt_cast(i64 ${v.text}, ptr ${this.g.stringGlobal(v.ruuTy ?? 'int64')}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)})`);
      return new V('i64', r, toName, to);
    }
    if (v.lty === 'double' && WIDE_INTS.has(toName)) {
      const r = this.call128('ruu_rt_f64_to_int128', `, double ${v.text}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)}`);
      return new V('i128', r, toName, to);
    }
    if (isDecType(v.ty)) {
      const r = this.reg();
      this.ins(`  ${r} = call i64 @ruu_rt_dec_to_int(ptr ${v.text}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)})`);
      return new V('i64', r, toName, to);
    }
    if (v.lty === 'double') {
      const r = this.reg();
      this.ins(`  ${r} = call i64 @ruu_rt_f64_to_int(double ${v.text}, ptr ${this.g.stringGlobal(toName)}, ptr ${this.loc(e)})`);
      return new V('i64', r, toName, to);
    }
    throw new UnsupportedByBackend('llvm', e, `a cast from ${describeType(v.ty)} to ${toName} is not in the llvm backend yet`);
  }
  if (toName && FLOAT_TYPES.has(toName)) {
    let d;
    if (v.lty === 'double') d = v.text;
    else if (v.lty === 'i64' || v.lty === 'i128') {
      d = this.reg();
      const cvt = (v.ruuTy ?? '').startsWith('u') ? 'uitofp' : 'sitofp';
      this.ins(`  ${d} = ${cvt} ${v.lty} ${v.text} to double`);
    } else if (isDecType(v.ty)) {
      d = this.reg();
      this.ins(`  ${d} = call double @ruu_rt_dec_to_f64(ptr ${v.text})`);
    } else {
      throw new UnsupportedByBackend('llvm', e, `a cast from ${describeType(v.ty)} to ${toName} is not in the llvm backend yet`);
    }
    if (toName === 'float32') d = this.fround32(d);
    return new V('double', d, toName, to);
  }
  if (toName === 'string') return this.toStringOf(v, e);
  if (toName && DEC_TYPES.has(toName)) {
    const money = toName === 'money' ? 1 : 0;
    if (v.lty === 'i64') {
      const r = this.reg();
      this.ins(`  ${r} = call ptr @ruu_rt_dec_from_i64(i64 ${v.text}, ptr ${this.g.stringGlobal(toName)}, i64 ${money})`);
      return new V('ptr', r, toName, to);
    }
    if (isDecType(v.ty)) {
      const r = this.reg();
      this.ins(`  ${r} = call ptr @ruu_rt_dec_with_money(ptr ${v.text}, i64 ${money})`);
      return new V('ptr', r, toName, to);
    }
    throw new UnsupportedByBackend('llvm', e, `a cast from ${describeType(v.ty)} to ${toName} is not in the llvm backend yet`);
  }
  throw new UnsupportedByBackend('llvm', e, `a cast to ${describeType(to)} is not in the llvm backend yet`);
};

// A struct literal: fields in layout order, invariant checked after the build, exactly
// as the interpreter does.
FnGen.prototype.structLit = function (e) {
  const ty = e.ty;
  if (!ty || ty.k !== 'named' || ty.kind !== 'struct') throw new UnsupportedByBackend('llvm', e, 'this struct literal has no resolved struct type here');
  const info = this.g.structInfo(ty.name);
  const byName = new Map((e.fields ?? []).map((f) => [f.name, f.value]));
  const ptr = this.reg();
  this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${Math.max(1, info.fields.length) * 8})`);
  info.fields.forEach((field, i) => {
    const src = byName.get(field.name);
    if (!src) throw new UnsupportedByBackend('llvm', e, `struct literal is missing field '${field.name}'`);
    let v = this.expr(src);
    // A plain value assigned to an optional field wraps as some, as the interpreter
    // does; a concrete value in a trait-typed field becomes a fat block.
    v = this.coerceForTarget(v, field.ty, src);
    v = this.maybeClone(v);
    this.storeSlot(ptr, i, v, src);
  });
  if (info.invariants.length) this.invariantCheck(ty.name, ptr, e);
  return new V('ptr', ptr, ty.name, ty);
};

// An enum value: tag in slot 0, payloads from slot 1, unused slots zeroed so a clone's
// shallow copy never reads uninitialized memory.
FnGen.prototype.enumConstruct = function (enumName, variantName, args, node) {
  const info = this.g.enumInfo(enumName);
  const vidx = info.variants.findIndex((v) => v.name === variantName);
  if (vidx < 0) throw new UnsupportedByBackend('llvm', node, `'${enumName}' has no variant '${variantName}'`);
  const variant = info.variants[vidx];
  if (args.length !== variant.types.length) {
    throw new UnsupportedByBackend('llvm', node, `'${enumName}::${variantName}' takes ${variant.types.length} payload(s), got ${args.length}`);
  }
  const nslots = 1 + info.maxArity;
  const ptr = this.reg();
  this.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${nslots * 8})`);
  this.storeSlot(ptr, 0, new V('i64', String(vidx), 'int64', null));
  args.forEach((a, i) => {
    // A never payload cannot exist: the argument diverges before any store. Evaluate it for
    // its effects and leave the slot zeroed.
    if (variant.types[i] && variant.types[i].k === 'never') {
      this.expr(a);
      this.storeSlot(ptr, 1 + i, new V('i64', '0', 'int64', null), a);
      return;
    }
    let v = this.expr(a);
    v = this.coerceForTarget(v, variant.types[i], a);
    v = this.maybeClone(v);
    this.storeSlot(ptr, 1 + i, v, a);
  });
  for (let i = 1 + args.length; i < nslots; i++) {
    this.storeSlot(ptr, i, new V('i64', '0', 'int64', null));
  }
  return new V('ptr', ptr, enumName, { k: 'named', kind: 'enum', name: enumName });
};

// core:: functions that take any type. Each is lowered for the argument types it can
// handle exactly; any other argument type is refused with a located error.
const CORE_LOWERED = new Set(['core::is_none', 'core::is_ok', 'core::is_err', 'core::clone', 'core::error_code', 'core::error_message', 'core::unwrap_or', 'core::ok', 'core::err', 'core::type_name', 'core::equal', 'core::to_int', 'core::to_float', 'core::to_bool', 'core::or_else', 'reflect::variant_name', 'reflect::field_names']);
const isResultTy = (t) => !!t && t.k === 'named' && t.kind === 'enum' && String(t.name).startsWith('Result<');
// The interpreter's core::type_name, decided from the static type. An optional is "none" or
// the name of what it holds at run time, and a reference has its own name, so those are refused.
const coreTypeName = (ty) => {
  if (!ty) return null;
  const n = typeName(ty);
  if (INT_TYPES.has(n)) return 'int';
  if (FLOAT_TYPES.has(n)) return 'float';
  if (n === 'bool' || n === 'string' || n === 'secure_id' || n === 'proof' || n === 'verified' || n === 'bytes' || n === 'secret' || n === 'decimal' || n === 'money') return n;
  if (isVecTy(ty)) return 'vec';
  if (ty.k === 'tuple') return 'tuple';
  if (ty.k === 'array') return 'array';
  if (ty.k === 'named' && ty.kind === 'struct') return `struct:${ty.name}`;
  if (ty.k === 'named' && ty.kind === 'enum') return `enum:${isResultTy(ty) ? 'Result' : ty.name}`;
  return null;
};
FnGen.prototype.coreAny = function (e, name) {
  const refuse = (why) => { throw new UnsupportedByBackend('llvm', e, `'${name}' ${why}`); };
  const unBorrow = (a) => (a.type === 'Borrow' && !a.mut ? a.operand : a);
  if (name === 'core::or_else') {
    const l = unBorrow(e.args[0]);
    // `none` is absent by construction: the result is the fallback.
    if (l.type === 'NoneLit') return this.expr(e.args[1]);
    let lv = this.expr(l);
    // A reference to an optional reads through to the optional, the way the interpreter
    // dereferences every native argument: core::or_else(&z, d) reads z, not the reference.
    while (lv.ty && lv.ty.k === 'ref') lv = this.derefV(lv, l);
    if (!lv.ty || lv.ty.k !== 'opt') refuse('is only in the llvm backend for an optional value');
    // A pointer-shaped optional (?string and friends) that constant propagation folded to its
    // raw literal is not boxed: box it, or the coalesce below loads through the literal.
    if (lv.ty && lv.ty.k === 'opt' && lv.lty === 'ptr') lv = this.wrapOpt(lv, l, l.ty);
    // A value the checker already knows is present (`let s: ?int64 = 9`) is not boxed here.
    if (!lv.ty || lv.ty.k !== 'opt' || lv.lty !== 'ptr') { this.expr(e.args[1]); return new V(lv.lty, lv.text, lv.ruuTy, lv.ty && lv.ty.k === 'opt' ? lv.ty.inner : lv.ty); }
    return this.binary({ type: 'Binary', op: '??', left: l, right: e.args[1], ty: e.ty, line: e.line, col: e.col }, lv);
  }
  if (name === 'core::equal') {
    const l = unBorrow(e.args[0]), r = unBorrow(e.args[1]);
    const a = this.expr(l), b = this.expr(r);
    const ta = coreTypeName(a.ty), tb = coreTypeName(b.ty);
    if (ta === null || tb === null) refuse('is only in the llvm backend for values whose type is known here (not an optional or a reference)');
    if (ta !== tb) return new V('i1', '0', 'bool', e.ty); // different kinds are never equal
    if (ta === 'secret') return new V('i1', '0', 'bool', e.ty); // secrets compare false, by design
    if (ta === 'int' && (typeName(a.ty) === 'uint64') !== (typeName(b.ty) === 'uint64')) refuse('between uint64 and a signed integer is not in the llvm backend');
    return this.binary({ type: 'Binary', op: '==', left: l, right: r, ty: e.ty, line: e.line, col: e.col }, a);
  }
  const a = this.expr(unBorrow(e.args[0]));
  const tn = coreTypeName(a.ty);
  if (name === 'reflect::field_names') {
    if (!a.ty || a.ty.k !== 'named' || a.ty.kind !== 'struct' || a.lty !== 'ptr') refuse('is only in the llvm backend for a value whose static type is a struct');
    const item = this.g.items.structs.get(a.ty.name) ?? this.g.items.structs.get(parseInstanceName(a.ty.name).base);
    if (!item || !item.fields || isVecTy(a.ty)) refuse('is only in the llvm backend for a user struct');
    const names = item.fields.map((f) => f.name);
    const r = this.reg();
    if (names.length === 0) this.ins(`  ${r} = call ptr @ruu_std_str_lines(ptr ${this.g.stringGlobal('')})`);
    else this.ins(`  ${r} = call ptr @ruu_std_str_split(ptr ${this.g.stringGlobal(names.join(','))}, ptr ${this.g.stringGlobal(',')})`);
    return new V('ptr', r, typeName(e.ty), e.ty);
  }
  if (name === 'reflect::variant_name') {
    if (!a.ty || a.ty.k !== 'named' || a.ty.kind !== 'enum' || a.lty !== 'ptr') refuse('is only in the llvm backend for a value whose static type is an enum');
    const info = this.g.enumInfo(a.ty.name);
    const tag = this.reg();
    this.ins(`  ${tag} = load i64, ptr ${a.text}`);
    let cur = this.g.stringGlobal(info.variants[info.variants.length - 1].name);
    for (let k = info.variants.length - 2; k >= 0; k--) {
      const c = this.reg(), r = this.reg();
      this.ins(`  ${c} = icmp eq i64 ${tag}, ${k}`);
      this.ins(`  ${r} = select i1 ${c}, ptr ${this.g.stringGlobal(info.variants[k].name)}, ptr ${cur}`);
      cur = r;
    }
    return new V('ptr', cur, 'string', e.ty);
  }
  if (name === 'core::type_name') {
    if (tn === null) refuse('is only in the llvm backend for values whose type is known here (not an optional or a reference)');
    return new V('ptr', this.g.stringGlobal(tn), 'string', e.ty);
  }
  if (tn === null) refuse('is only in the llvm backend for values whose type is known here (not an optional or a reference)');
  const call = (fn, argTxt) => {
    const r = this.reg();
    this.ins(`  ${r} = call ptr @${fn}(${argTxt})`);
    return new V('ptr', r, typeName(e.ty), e.ty);
  };
  const want = name.slice(6);
  if (tn === 'decimal' || tn === 'money') refuse('of a decimal is not in the llvm backend yet');
  if (name === 'core::to_int') {
    if (a.lty === 'i64') return call(typeName(a.ty) === 'uint64' ? 'ruu_std_core_to_int_u' : 'ruu_std_core_ok_i64', `i64 ${a.text}`);
    if (a.lty === 'double') return call('ruu_std_core_to_int_f', `double ${a.text}`);
    if (a.lty === 'i1') { const w = this.reg(); this.ins(`  ${w} = zext i1 ${a.text} to i64`); return call('ruu_std_core_ok_i64', `i64 ${w}`); }
    if (tn === 'string') return call('ruu_std_core_bad_arg', `ptr ${this.g.stringGlobal('use string::parse_int to read an integer from text')}`);
    return call('ruu_std_core_bad_arg', `ptr ${this.g.stringGlobal(`${tn} cannot be converted to int64`)}`);
  }
  if (name === 'core::to_float') {
    if (a.lty === 'double') return call('ruu_std_core_ok_f', `double ${a.text}`);
    if (a.lty === 'i64') return call(typeName(a.ty) === 'uint64' ? 'ruu_std_core_ok_f_u' : 'ruu_std_core_ok_f_i', `i64 ${a.text}`);
    if (a.lty === 'i1') { const w = this.reg(); this.ins(`  ${w} = uitofp i1 ${a.text} to double`); return call('ruu_std_core_ok_f', `double ${w}`); }
    return call('ruu_std_core_bad_arg', `ptr ${this.g.stringGlobal(`${tn} cannot be converted to float64`)}`);
  }
  if (name === 'core::to_bool') {
    if (a.lty === 'i1') { const w = this.reg(); this.ins(`  ${w} = zext i1 ${a.text} to i64`); return call('ruu_std_core_ok_i64', `i64 ${w}`); }
    return call('ruu_std_core_bad_arg', `ptr ${this.g.stringGlobal(`${tn} cannot be converted to bool`)}`);
  }
  return refuse(`${want} is not in the llvm backend yet`);
};
// testing::eq over any statically typed value: the language's own == decides, and a failure
// shows both values the way the interpreter does (a string in quotes, bytes as 0x hex, a float as
// String(v), a decimal as text, anything else as to_string writes it).
FnGen.prototype.testingEq = function (e) {
  const refuse = (why) => { throw new UnsupportedByBackend('llvm', e, `'testing::eq' ${why}`); };
  if (e.args.length !== 3) refuse(`called with ${e.args.length} argument(s)`);
  const unBorrow = (a) => (a.type === 'Borrow' && !a.mut ? a.operand : a);
  const l = unBorrow(e.args[0]), r = unBorrow(e.args[1]);
  const a = this.expr(l), b = this.expr(r);
  const what = this.expr(e.args[2]);
  for (const v of [a, b]) {
    if (!v.ty || v.ty.k === 'opt') refuse('is not in the llvm backend for a top-level optional value (compare its contents, or put it in a struct)');
    if (v.ty.k === 'ref' || v.ty.k === 'fn' || v.ty.k === 'dyn') refuse(`is not in the llvm backend for ${describeType(v.ty)}`);
    if (coreTypeName(v.ty) === null) refuse('is only in the llvm backend for values whose type is known here');
  }
  const ta = coreTypeName(a.ty), tb = coreTypeName(b.ty);
  let eq;
  if ((ta === 'decimal' && tb === 'money') || (ta === 'money' && tb === 'decimal')) refuse('between a decimal and a money value is not in the llvm backend');
  if (ta !== tb || ta === 'secret') eq = '0'; // different kinds are never equal, and secrets compare false
  else if (ta === 'int' && (typeName(a.ty) === 'uint64') !== (typeName(b.ty) === 'uint64')) {
    // A uint64 and a signed integer are equal only when the signed one is not negative and the bits agree.
    if (a.lty !== 'i64' || b.lty !== 'i64') refuse('between uint64 and a 128-bit integer is not in the llvm backend');
    const signed = typeName(a.ty) === 'uint64' ? b : a;
    const nonNeg = this.reg(), same = this.reg(), both = this.reg();
    this.ins(`  ${nonNeg} = icmp sge i64 ${signed.text}, 0`);
    this.ins(`  ${same} = icmp eq i64 ${a.text}, ${b.text}`);
    this.ins(`  ${both} = and i1 ${nonNeg}, ${same}`);
    eq = both;
  } else eq = this.binary({ type: 'Binary', op: '==', left: l, right: r, ty: e.ty, line: e.line, col: e.col }, a).text;
  const call = (fn, args) => { const x = this.reg(); this.ins(`  ${x} = call ptr @${fn}(${args})`); return x; };
  const show = (v) => {
    if (v.lty === 'double') return call('ruu_std_testing_show_float', `double ${v.text}`);
    if (v.lty === 'ptr' && (typeName(v.ty) === 'string' || typeName(v.ty) === 'secure_id')) return call('ruu_std_testing_show_str', `ptr ${v.text}`);
    if (v.lty === 'ptr' && BYTES_LIKE.has(typeName(v.ty))) return call('ruu_std_testing_show_bytes', `ptr ${v.text}`);
    if (v.lty === 'ptr' && typeName(v.ty) === 'secret') return this.g.stringGlobal('secret');
    return this.toStringOf(v, e).text;
  };
  const okB = this.block('teq.ok'), badB = this.block('teq.bad'), endB = this.block('teq.end');
  this.ins(`  br i1 ${eq}, label %${okB}, label %${badB}`);
  this.terminated = true;
  this.startBlock(okB);
  const rOk = call('ruu_std_testing_ok', '');
  const fromOk = this.curLabel;
  this.br(endB);
  this.startBlock(badB);
  const sExp = show(b), sAct = show(a);
  const rBad = call('ruu_std_testing_fail3', `ptr ${what.text}, ptr ${sExp}, ptr ${sAct}`);
  const fromBad = this.curLabel;
  this.br(endB);
  this.startBlock(endB);
  const out = this.reg();
  this.ins(`  ${out} = phi ptr [ ${rOk}, %${fromOk} ], [ ${rBad}, %${fromBad} ]`);
  return new V('ptr', out, typeName(e.ty), e.ty);
};
FnGen.prototype.coreCall = function (e, name) {
  if (['reflect::variant_name', 'reflect::field_names', 'core::type_name', 'core::equal', 'core::to_int', 'core::to_float', 'core::to_bool', 'core::or_else'].includes(name)) return this.coreAny(e, name);
  const refuse = (why) => { throw new UnsupportedByBackend('llvm', e, `'${name}' ${why}`); };
  const bool = (r) => new V('i1', r, 'bool', e.ty);
  if (name === 'core::clone') {
    // Clone the referent whether the argument is a borrow expression or a bound ref.
    let v = this.expr(e.args[0]);
    while (v.ty?.k === 'ref') v = this.derefV(v, e.args[0]);
    if (v.ty && isAggType(v.ty)) {
      const r = this.reg();
      this.ins(`  ${r} = call ptr @${this.g.cloneName(v.ty, true)}(ptr ${v.text})`);
      return new V('ptr', r, v.ruuTy, v.ty);
    }
    if (v.ty && v.ty.k === 'opt') refuse('of an optional is not in the llvm backend yet');
    return v; // ints, floats, bool, string and decimal are immutable values
  }
  if (name === 'core::ok') {
    const a = this.expr(e.args[0]);
    const ty = isResultTy(e.ty) ? e.ty : { k: 'named', kind: 'enum', name: `Result<${typeName(a.ty)}>` };
    const blk = this.reg();
    this.ins(`  ${blk} = call ptr @ruu_rt_alloc(i64 16)`);
    this.ins(`  store i64 0, ptr ${blk}`);
    if (a.lty !== 'void') {
      const slot = this.reg();
      this.ins(`  ${slot} = getelementptr i8, ptr ${blk}, i64 8`);
      this.ins(`  store ${a.lty} ${a.text}, ptr ${slot}`);
    }
    return new V('ptr', blk, typeName(ty), ty);
  }
  if (name === 'core::err') {
    const code = this.expr(e.args[0]);
    const msg = this.expr(e.args[1]);
    const ty = isResultTy(e.ty) ? e.ty : { k: 'named', kind: 'enum', name: 'Result<()>' };
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_std_core_err(ptr ${code.text}, ptr ${msg.text})`);
    return new V('ptr', r, typeName(ty), ty);
  }
  // The read-only core natives below see through a reference, the way the interpreter
  // dereferences every native argument: core::is_none(&z) reads the optional z, not the ref.
  let a = this.expr(e.args[0]);
  while (a.ty && a.ty.k === 'ref') a = this.derefV(a, e.args[0]);
  if (name === 'core::is_none') {
    if (!a.ty || a.ty.k !== 'opt' || a.lty !== 'ptr') refuse('needs an optional value here');
    const r = this.reg();
    this.ins(`  ${r} = icmp eq ptr ${a.text}, null`);
    return bool(r);
  }
  if (name === 'core::is_ok' || name === 'core::is_err') {
    if (!isResultTy(a.ty)) refuse('is only in the llvm backend for a Result value');
    const tag = this.reg();
    this.ins(`  ${tag} = load i64, ptr ${a.text}`);
    const r = this.reg();
    this.ins(`  ${r} = icmp eq i64 ${tag}, ${name === 'core::is_ok' ? 0 : 1}`);
    return bool(r);
  }
  if (name === 'core::error_code' || name === 'core::error_message') {
    const field = name === 'core::error_code' ? 0 : 1;
    let kind;
    if (isResultTy(a.ty)) kind = 1;
    else if (a.ty && a.ty.k === 'named' && a.ty.kind === 'struct' && a.ty.name === 'StdError') kind = 0;
    else refuse('is only in the llvm backend for a Result or an error value');
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_std_error_field(ptr ${a.text}, i64 ${field}, i64 ${kind})`);
    return new V('ptr', r, 'string', e.ty);
  }
  if (name === 'core::unwrap_or') {
    if (!isResultTy(a.ty)) refuse('is only in the llvm backend for a Result value');
    const fb = this.expr(e.args[1]);
    if (isAggType(fb.ty) || (fb.ty && fb.ty.k === 'opt') || fb.lty === 'void') refuse('with an aggregate fallback is not in the llvm backend yet');
    const tag = this.reg();
    this.ins(`  ${tag} = load i64, ptr ${a.text}`);
    const ok = this.reg();
    this.ins(`  ${ok} = icmp eq i64 ${tag}, 0`);
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${a.text}, i64 8`);
    const pay = this.reg();
    this.ins(`  ${pay} = load ${fb.lty}, ptr ${addr}`);
    const r = this.reg();
    this.ins(`  ${r} = select i1 ${ok}, ${fb.lty} ${pay}, ${fb.lty} ${fb.text}`);
    return new V(fb.lty, r, fb.ruuTy, fb.ty);
  }
  return refuse('is not in the llvm backend yet');
};

// concurrent::spawn_int64(worker, n) and concurrent::join_int64(handle) on native threads. The worker is a
// static fn(int64) -> int64 run by a pthread trampoline; the handle is an opaque runtime pointer and join is
// pthread_join, so the result is ordered after the worker's writes. A worker trap or os::exit is recorded
// and re-raised as a located [concurrency] trap at the join (no unwinding crosses the thread boundary).
// Channel, atomic and mutex operations: opaque runtime handles, blocking operations in pthreads. 'h' is a
// handle argument (a leading & is dropped: the handle value is the pointer), 'i' an int64, 'f' a top-level
// fn(int64) -> int64. 'loc' operations can trap and take the call site; 'spawn' ones start a worker that
// takes the handle (and closes it when it ends).
const CONC_OPS = {
  channel_int64: { c: 'ruu_rt_chan_new', args: 'i', ret: 'tuple', loc: true },
  send_int64: { c: 'ruu_rt_chan_send', args: 'hi', ret: 'unit', loc: true },
  recv_int64: { c: 'ruu_rt_chan_recv', args: 'h', ret: 'i64', loc: true },
  try_send_int64: { c: 'ruu_rt_chan_try_send', args: 'hi', ret: 'bool', loc: true },
  try_recv_int64: { c: 'ruu_rt_chan_try_recv', args: 'h', ret: 'opt', loc: true },
  clone_sender: { c: 'ruu_rt_chan_clone_sender', args: 'h', ret: 'ptr', loc: true },
  close_sender: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 1' },
  close_receiver: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 2' },
  atomic_int64: { c: 'ruu_rt_cell_new', args: 'i', ret: 'ptr' },
  clone_atomic: { args: 'h', ret: 'same' },
  atomic_load: { c: 'ruu_rt_atomic_load', args: 'h', ret: 'i64' },
  atomic_store: { c: 'ruu_rt_atomic_store', args: 'hi', ret: 'unit' },
  atomic_add: { c: 'ruu_rt_atomic_add', args: 'hi', ret: 'i64' },
  mutex_int64: { c: 'ruu_rt_cell_new', args: 'i', ret: 'ptr' },
  clone_mutex: { args: 'h', ret: 'same' },
  mutex_update: { c: 'ruu_rt_mutex_update', args: 'hf', ret: 'i64', loc: true },
  // String and bytes channels: a message is copied in at send and handed over whole at receive ('s' is a
  // string or bytes pointer; the trailing i32 is the payload kind, 1 string and 2 bytes).
  channel_string: { c: 'ruu_rt_mchan_new', args: 'i', ret: 'tuple', loc: true, extra: 'i32 1' },
  channel_bytes: { c: 'ruu_rt_mchan_new', args: 'i', ret: 'tuple', loc: true, extra: 'i32 2' },
  send_string: { c: 'ruu_rt_mchan_send', args: 'hs', ret: 'unit', loc: true, extra: 'i32 1' },
  send_bytes: { c: 'ruu_rt_mchan_send', args: 'hs', ret: 'unit', loc: true, extra: 'i32 2' },
  try_send_string: { c: 'ruu_rt_mchan_try_send', args: 'hs', ret: 'bool', loc: true, extra: 'i32 1' },
  try_send_bytes: { c: 'ruu_rt_mchan_try_send', args: 'hs', ret: 'bool', loc: true, extra: 'i32 2' },
  recv_string: { c: 'ruu_rt_mchan_recv', args: 'h', ret: 'ptr', loc: true },
  recv_bytes: { c: 'ruu_rt_mchan_recv', args: 'h', ret: 'ptr', loc: true },
  try_recv_string: { c: 'ruu_rt_mchan_try_recv', args: 'h', ret: 'opt', loc: true },
  try_recv_bytes: { c: 'ruu_rt_mchan_try_recv', args: 'h', ret: 'opt', loc: true },
  clone_sender_string: { c: 'ruu_rt_chan_clone_sender', args: 'h', ret: 'ptr', loc: true },
  clone_sender_bytes: { c: 'ruu_rt_chan_clone_sender', args: 'h', ret: 'ptr', loc: true },
  close_sender_string: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 1' },
  close_sender_bytes: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 1' },
  close_receiver_string: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 2' },
  close_receiver_bytes: { c: 'ruu_rt_chan_close', args: 'h', ret: 'unit', extra: 'i32 2' },
  spawn_sender_string: { spawn: 1 },
  spawn_receiver_string: { spawn: 2 },
  spawn_sender_bytes: { spawn: 1 },
  spawn_receiver_bytes: { spawn: 2 },
  spawn_string: { spawnCopy: 'ruu_rt_copy_str' },
  spawn_bytes: { spawnCopy: 'ruu_rt_copy_bytes' },
  // AtomicBool is an atomic cell holding 0 or 1; 'b' is a bool argument (widened to i32).
  atomic_bool: { c: 'ruu_rt_abool_new', args: 'b', ret: 'ptr' },
  clone_atomic_bool: { args: 'h', ret: 'same' },
  atomic_load_bool: { c: 'ruu_rt_abool_load', args: 'h', ret: 'bool' },
  atomic_store_bool: { c: 'ruu_rt_abool_store', args: 'hb', ret: 'unit' },
  atomic_swap_bool: { c: 'ruu_rt_abool_swap', args: 'hb', ret: 'bool' },
  atomic_compare_swap_bool: { c: 'ruu_rt_abool_cas', args: 'hbb', ret: 'bool' },
  spawn_atomic_bool: { spawn: 0 },
  mutex_try_update: { c: 'ruu_rt_mutex_try_update', args: 'hf', ret: 'opt', loc: true },
  spawn_sender_int64: { spawn: 1 },
  spawn_receiver_int64: { spawn: 2 },
  spawn_atomic_int64: { spawn: 0 },
  spawn_mutex_int64: { spawn: 0 },
};
FnGen.prototype.concurrentOp = function (e, op) {
  const d = CONC_OPS[op];
  const fail = (m) => { throw new UnsupportedByBackend('llvm', e, `concurrent::${op}: ${m}`); };
  const topFn = (w, nparams, pl) => {
    const sig = w && w.type === 'Path' && w.segments.length === 1 ? this.g.fnTypes.get(w.segments[0]) : null;
    if (!sig || sig.cabi || this.scope.has(w.segments[0]) || sig.params.length !== 1 || sig.params[0].lty !== pl || sig.ret.lty !== 'i64') fail('needs a top-level fn taking one handle or int64 and returning int64');
    return sig;
  };
  const handleOf = (a) => {
    const v = this.expr(a && a.type === 'Borrow' ? a.operand : a);
    if (v.lty !== 'ptr') fail('takes a concurrency handle');
    return v.text;
  };
  if (d.spawn !== undefined) {
    if (e.args.length !== 2) fail('takes a worker and a handle');
    const sig = topFn(e.args[0], 1, 'ptr');
    const h = handleOf(e.args[1]);
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_spawn_ptr(ptr @${sig.name}, ptr ${h}, i32 ${d.spawn})`);
    return new V('ptr', r, typeName(e.ty), e.ty);
  }
  if (d.spawnCopy) {
    if (e.args.length !== 2) fail('takes a worker and an input');
    const sig = topFn(e.args[0], 1, 'ptr');
    const inp = this.expr(e.args[1]);
    if (inp.lty !== 'ptr') fail('takes a string or bytes input');
    const cp = this.reg();
    this.ins(`  ${cp} = call ptr @${d.spawnCopy}(ptr ${inp.text})`);
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_spawn_ptr(ptr @${sig.name}, ptr ${cp}, i32 0)`);
    return new V('ptr', r, typeName(e.ty), e.ty);
  }
  const parts = [];
  [...d.args].forEach((k, i) => {
    const a = e.args[i];
    if (!a) fail('is missing an argument');
    if (k === 'h') parts.push(`ptr ${handleOf(a)}`);
    else if (k === 'b') {
      const v = this.expr(a);
      if (v.lty !== 'i1') fail('takes a bool');
      const z = this.reg();
      this.ins(`  ${z} = zext i1 ${v.text} to i32`);
      parts.push(`i32 ${z}`);
    } else if (k === 's') {
      const v = this.expr(a);
      if (v.lty !== 'ptr') fail('takes a string or bytes value');
      parts.push(`ptr ${v.text}`);
    } else if (k === 'i') {
      const v = this.expr(a);
      if (v.lty !== 'i64') fail('takes an int64');
      parts.push(`i64 ${v.text}`);
    } else parts.push(`ptr @${topFn(a, 1, 'i64').name}`);
  });
  if (d.ret === 'same') return new V('ptr', parts[0].slice(4), typeName(e.ty), e.ty);
  if (d.loc) parts.push(`ptr ${this.loc(e)}`);
  if (d.extra) parts.push(d.extra);
  const argl = parts.join(', ');
  if (d.ret === 'unit') { this.ins(`  call void @${d.c}(${argl})`); return new V('void', 'void', 'unit', e.ty); }
  const r = this.reg();
  if (d.ret === 'i64') { this.ins(`  ${r} = call i64 @${d.c}(${argl})`); return new V('i64', r, 'int64', { k: 'prim', name: 'int64' }); }
  if (d.ret === 'bool') {
    const z = this.reg();
    this.ins(`  ${z} = call i32 @${d.c}(${argl})`);
    this.ins(`  ${r} = icmp ne i32 ${z}, 0`);
    return new V('i1', r, 'bool', e.ty);
  }
  this.ins(`  ${r} = call ptr @${d.c}(${argl})`);
  return new V('ptr', r, d.ret === 'tuple' ? null : typeName(e.ty), e.ty);
};
FnGen.prototype.concurrentCall = function (e) {
  const op = e.callee.segments.length === 2 ? e.callee.segments[1] : '';
  if (this.g.wasm || this.g.noThreads) throw new UnsupportedByBackend('llvm', e, `concurrent::${op || e.callee.segments.join('::')} needs native threads: the wasm target refuses it (the native llvm targets, including Windows and Android, have it, as does the js backend)`);
  if (CONC_OPS[op] === undefined && op !== 'spawn_int64' && op !== 'join_int64') throw new UnsupportedByBackend('llvm', e, `concurrent::${e.callee.segments.slice(1).join('::')} is not in the llvm backend yet (native threads cover spawn_int64, join_int64, int64, string and bytes channels, atomics and mutexes; the structured async task extension is refused)`);
  if (this.g.globalVars.size) throw new UnsupportedByBackend('llvm', e, 'concurrent workers are refused in a program with module-level variables: a worker starts with its own copy of them, a native thread would share them');
  if (CONC_OPS[op] !== undefined) return this.concurrentOp(e, op);
  if (op === 'spawn_int64') {
    const w = e.args[0];
    const sig = w && w.type === 'Path' && w.segments.length === 1 ? this.g.fnTypes.get(w.segments[0]) : null;
    if (!sig || sig.cabi || sig.params.length !== 1 || sig.params[0].lty !== 'i64' || sig.ret.lty !== 'i64' || this.scope.has(w.segments[0])) {
      throw new UnsupportedByBackend('llvm', e, 'spawn_int64 on the llvm backend takes a top-level fn(int64) -> int64');
    }
    const n = this.expr(e.args[1]);
    if (n.lty !== 'i64') throw new UnsupportedByBackend('llvm', e, 'spawn_int64 takes an int64 input');
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_spawn_int64(ptr @${sig.name}, i64 ${n.text})`);
    return new V('ptr', r, typeName(e.ty), e.ty);
  }
  const h = this.expr(e.args[0]);
  if (h.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, 'join_int64 takes a worker handle');
  const r = this.reg();
  this.ins(`  ${r} = call i64 @ruu_rt_join_int64(ptr ${h.text}, ptr ${this.loc(e)})`);
  return new V('i64', r, 'int64', { k: 'prim', name: 'int64' });
};

FnGen.prototype.call = function (e) {
  if (e.callee && e.callee.type === 'Path' && e.callee.segments[0] === 'concurrent') return this.concurrentCall(e);
  if (e.optional) {
    // `o?.m(args)`: a none receiver skips the call and its arguments entirely. The
    // receiver is evaluated once; the call runs on the value inside its box, and a
    // plain result re-boxes as some. A receiver that is not optional calls plainly.
    const recvN = e.callee && e.callee.type === 'Field' ? e.callee.object : null;
    if (!recvN || recvN.type !== 'OptRecv') throw new UnsupportedByBackend('llvm', e, 'this optional call is not in the llvm backend yet');
    if (!(recvN.origin.ty && recvN.origin.ty.k === 'opt')) {
      return this.call({ ...e, optional: false, callee: { ...e.callee, object: recvN.origin } });
    }
    const oval = this.expr(recvN.origin);
    if (oval.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, 'this optional receiver is not in the llvm backend yet');
    const resOpt = e.ty && e.ty.k === 'opt';
    const isSome = this.reg();
    this.ins(`  ${isSome} = icmp ne ptr ${oval.text}, null`);
    const someB = this.block('optcall.some'), noneB = this.block('optcall.none'), joinB = this.block('optcall.join');
    this.ins(`  br i1 ${isSome}, label %${someB}, label %${noneB}`);
    this.terminated = true;
    this.startBlock(someB);
    // A dyn receiver inside the optional is already a fat block: no extra ref wrap.
    const recvTy = e.target && e.target.dyn ? recvN.inner : e.target && e.target.mode ? { k: 'ref', mut: e.target.mode === 'refmut', inner: recvN.inner } : recvN.inner;
    const innerCall = { ...e, optional: false, callee: { ...e.callee, object: { ...recvN, saved: oval, ty: recvTy } } };
    const v = this.call(innerCall);
    const fromSome = this.curLabel;
    const someFell = !this.terminated;
    let someVal = null;
    if (resOpt) {
      someVal = v.ty && v.ty.k === 'opt' ? v.text : this.boxOpt(v, e.ty).text;
      if (someFell) this.br(joinB);
    } else if (someFell) this.br(joinB);
    this.startBlock(noneB);
    const fromNone = this.curLabel;
    this.br(joinB);
    this.startBlock(joinB);
    if (!resOpt) return new V('void', 'void', null, null);
    const out = this.reg();
    if (someFell) this.ins(`  ${out} = phi ptr [ ${someVal}, %${fromSome} ], [ null, %${fromNone} ]`);
    else this.ins(`  ${out} = phi ptr [ null, %${fromNone} ]`);
    return new V('ptr', out, typeName(e.ty), e.ty);
  }
  // A call through a fn-typed value (a closure local, a fn parameter, a Vec element):
  // the callee itself is the closure. Top-level names (kind 'fn') and method calls
  // (target.owner) keep their static paths.
  if (e.callee && !(e.target && e.target.owner)) {
    const c = e.callee;
    const cty = c.ty && c.ty.k === 'ref' ? c.ty.inner : c.ty;
    const staticTarget = c.kind === 'fn' || c.kind === 'variant'
      || (e.target && e.target.fn && this.g.fnTypes.has(e.target.fn))
      || (c.type === 'Path' && (!c.segments || c.segments.length !== 1 || !this.scope.has(c.segments[0])));
    if (!staticTarget && cty && cty.k === 'fn') return this.callFnValue(e);
  }
  let t = e.target;
  if (!t) throw new UnsupportedByBackend('llvm', e, 'a call with no resolved target');
  if (t.builtin) {
    if (!BUILTINS.has(t.builtin)) throw new UnsupportedByBackend('llvm', e, `builtin ${t.builtin} is not in the llvm backend yet`);
    if (t.builtin === 'print') {
      const s = this.toStringOf(this.expr(e.args[0]), e);
      this.ins(`  call void @ruu_rt_print(ptr ${s.text})`);
      if (s.fresh) this.ins(`  call void @ruu_rt_free(ptr ${s.text})`); // print copies nothing and keeps nothing
      return new V('void', 'void', null, null);
    }
    if (t.builtin === 'to_string') return this.toStringOf(this.expr(e.args[0]), e);
    if (t.builtin === 'div_round') {
      const a = this.expr(e.args[0]);
      const b = this.expr(e.args[1]);
      if (!isDecType(a.ty) || !isDecType(b.ty)) throw new UnsupportedByBackend('llvm', e, 'div_round needs decimal operands here');
      const scale = this.expr(e.args[2]);
      const mode = this.expr(e.args[3]);
      if (scale.lty !== 'i64' || mode.lty !== 'ptr') throw new UnsupportedByBackend('llvm', e, 'div_round needs an integer scale and a string mode');
      const r = this.reg();
      this.ins(`  ${r} = call ptr @ruu_rt_div_round(ptr ${a.text}, ptr ${b.text}, i64 ${scale.text}, ptr ${mode.text}, ptr ${this.loc(e)})`);
      return new V('ptr', r, typeName(e.ty), e.ty);
    }
    const la = e.args[0];
    let v = this.expr(la.type === 'Borrow' && !la.mut ? la.operand : la); // len
    if (v.ty && v.ty.k === 'ref') v = this.derefV(v, la);
    if (v.ty && v.ty.k === 'array') return new V('i64', String(Number(v.ty.len)), 'uint64', { k: 'prim', name: 'uint64' });
    if (isVecTy(v.ty) || (v.lty === 'ptr' && typeName(v.ty) === 'bytes')) {
      // A Vec and a bytes block both keep their length in the first 8 bytes.
      const addr = this.reg();
      this.ins(`  ${addr} = getelementptr i8, ptr ${v.text}, i64 0`);
      const r0 = this.reg();
      this.ins(`  ${r0} = load i64, ptr ${addr}`);
      return new V('i64', r0, 'uint64', { k: 'prim', name: 'uint64' });
    }
    if (v.lty !== 'ptr' || typeName(v.ty) !== 'string') throw new UnsupportedByBackend('llvm', e, 'len is only supported on strings and fixed arrays by the llvm backend yet');
    const r = this.reg();
    this.ins(`  ${r} = call i64 @ruu_rt_len(ptr ${v.text})`);
    if (v.fresh) this.ins(`  call void @ruu_rt_free(ptr ${v.text})`); // len only reads the string
    return new V('i64', r, 'uint64', { k: 'prim', name: 'uint64' });
  }
  if (t.fn && /^Vec<.*>::(new|from)$/.test(t.fn)) {
    const vecName = t.fn.slice(0, t.fn.lastIndexOf('::'));
    const vecTy = { k: 'named', kind: 'struct', name: vecName };
    const elem = this.g.vecElemOf(vecTy);
    if (!elem) throw new UnsupportedByBackend('llvm', e, `no function is compiled for '${t.fn}' (a Vec constructor or a std call this backend does not handle)`);
    if (t.fn.endsWith('::new')) {
      const r = this.reg();
      this.ins(`  ${r} = call ptr @ruu_rt_vec_new()`);
      return new V('ptr', r, vecName, vecTy);
    }
    const arr = this.expr(e.args[0]);
    if (!arr.ty || arr.ty.k !== 'array') throw new UnsupportedByBackend('llvm', e, 'Vec::from needs a fixed array literal here');
    if (elem.k === 'opt') throw new UnsupportedByBackend('llvm', e, 'Vec::from over optional elements is not in the llvm backend yet');
    const r = this.reg();
    this.ins(`  ${r} = call ptr @ruu_rt_vec_from(ptr ${arr.text}, i64 ${Number(arr.ty.len)})`);
    // vec_from copies the slots into its own buffer, so the literal's temporary block is dead here.
    this.ins(`  call void @ruu_rt_free(ptr ${arr.text})`);
    return new V('ptr', r, vecName, vecTy);
  }
  if (t.owner) {
    // A program may compile its own method on the built-in `Vec<T>` (GRAMMAR.md allows `impl` on
    // user structs, enums and `Vec<T>`), and the checker rejects a user method that reuses a native
    // name (E0102), so a compiled method of that owner is never one of the vec natives below.
    const ownSig = this.g.fnTypes.get(`${t.owner}::${t.name}`);
    if (!ownSig) {
      const elem = this.g.vecElemOf({ k: 'named', kind: 'struct', name: t.owner });
      if (elem) return this.vecMethod(e, t, elem);
    }
    if (t.dyn) return this.dynCall(e, t);
    const sig = ownSig;
    if (!sig) throw new UnsupportedByBackend('llvm', e, `method '${t.owner}::${t.name}' is not in the llvm backend yet`);
    if (!e.callee || e.callee.type !== 'Field') throw new UnsupportedByBackend('llvm', e, 'this method call is not in the llvm backend yet');
    const selfP = sig.params[0];
    let recv;
    if (selfP && selfP.ty && selfP.ty.k === 'ref') {
      // &self / &mut self: a receiver that is already a reference passes its value
      // straight through; anything else lends its slot, exactly like a Borrow.
      const objTy = e.callee.object.ty;
      if (objTy && objTy.k === 'ref') recv = this.expr(e.callee.object).text;
      else recv = this.borrowAddr({ operand: e.callee.object }).addr;
    } else {
      recv = this.maybeClone(this.expr(e.callee.object)).text; // by-value self is a copy
    }
    const rest = sig.params.slice(1).map((p, i) => {
      let v = this.expr(e.args[i]);
      v = this.coerceForTarget(v, p.ty, e.args[i]);
      v = this.maybeClone(v);
      return `${p.lty} ${v.text}`;
    });
    const args = [`${selfP.lty} ${recv}`, ...rest].join(', ');
    if (sig.ret.lty === 'void') {
      this.ins(`  call void @${sig.name}(${args})`);
      return new V('void', 'void', null, null);
    }
    const r = this.reg();
    this.ins(`  ${r} = call ${sig.ret.lty} @${sig.name}(${args})`);
    return new V(sig.ret.lty, r, typeName(sig.ret.ty), sig.ret.ty);
  }
  if (t.fn && (t.fn.startsWith('core::') || t.fn.startsWith('reflect::')) && !this.g.fnTypes.get(t.fn) && CORE_LOWERED.has(t.fn)) return this.coreCall(e, t.fn);
  if (t.fn === 'testing::eq' && !this.g.fnTypes.get(t.fn)) return this.testingEq(e);
  if (!t.fn && t.native && STD_NATIVES[t.native]) t = { ...t, fn: t.native };
  if ((t.fn === 'collections::map' || t.fn === 'collections::filter') && !this.g.fnTypes.get(t.fn)) return this.vecMapFilter(e, t.fn.slice(13));
  if (t.fn && STD_NATIVES[t.fn] && !this.g.fnTypes.get(t.fn)) {
    const n = STD_NATIVES[t.fn];
    if (this.g.android && t.fn === 'os::exit') throw new UnsupportedByBackend('llvm', e, "'os::exit' is not in the llvm backend for the Android target (the program is a library inside an app, and exit would end the app)");
    if (this.g.android && t.fn.startsWith('process::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in the llvm backend for the Android target (an app cannot start another program: the sandbox denies exec)`);
    if (this.g.noNet && t.fn.startsWith('ffi::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: ffi:: loads a shared library at run time (the native llvm targets have dlopen; wasm has no dynamic loading)`);
    if (this.g.noNet && t.fn.startsWith('process::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: process:: starts a child program (the native llvm targets have it; wasm has no processes)`);
    if (this.g.noNet && t.fn.startsWith('net::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: net:: needs sockets (the native llvm targets, including Windows and Android, have them; wasm does not)`);
    if (this.g.noFs && t.fn.startsWith('fs::') && !['fs::join', 'fs::basename', 'fs::dirname'].includes(t.fn)) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: fs:: needs the native file calls`);
    if (this.g.wasm && t.fn.startsWith('sql::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: sql:: links the vendored SQLite C library (the native llvm targets, including Android, have it; wasm cannot call C libraries)`);
    if (this.g.wasm && t.fn.startsWith('img::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: img:: decodes with the vendored stb_image C library (the native llvm targets have it; wasm cannot call C libraries)`);
    if (this.g.wasm && t.fn.startsWith('text::')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: text:: shapes and rasterizes with vendored FreeType, HarfBuzz and SheenBidi (the native llvm targets have it; wasm cannot call C libraries)`);
    if (this.g.noRandom && (t.fn.startsWith('crypto::random_') || t.fn === 'crypto::ed25519_generate')) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' is not in this build target: no entropy source is wired up there`);
    if (e.args.length !== n.args.length) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' called with ${e.args.length} argument(s)`);
    const argv = e.args.map((a, i) => {
      // A shared borrow of a Vec is the Vec's own pointer; these natives only read it.
      // (Borrow in general is lowered elsewhere; this unwraps it only for a std native.)
      const shared = a.type === 'Borrow' && !a.mut && (isVecTy(a.operand?.ty) || isStdBlockTy(a.operand?.ty));
      let v = this.expr(shared ? a.operand : a);
      // A reference held in a local or a parameter is the address of the slot that holds the Vec, Map,
      // StrMap or StrSet pointer; the native wants the pointer itself, so load it.
      if (n.args[i] === 'ptr') {
        // &&Vec (a ref to a ref) is checked by auto-deref; peel every level down to the block.
        let core = v.ty; while (core?.k === 'ref') core = core.inner;
        if (isStdBlockTy(core) || isVecTy(core)) while (v.ty?.k === 'ref') v = this.derefV(v, a);
      }
      if (n.args[i] === 'bool') {
        // A bool argument is an i1 here and an i32 for the C function.
        if (v.lty !== 'i1') throw new UnsupportedByBackend('llvm', e, `'${t.fn}' argument ${i + 1} is not a bool here`);
        const w = this.reg();
        this.ins(`  ${w} = zext i1 ${v.text} to i32`);
        return `i32 ${w}`;
      }
      if (v.lty !== n.args[i]) throw new UnsupportedByBackend('llvm', e, `'${t.fn}' argument ${i + 1} is not a ${n.args[i]} here`);
      if (n.scalarElems && isVecTy(v.ty)) {
        const el = this.g.vecElemOf(v.ty);
        if (!el || isAggType(el) || el.k === 'opt') throw new UnsupportedByBackend('llvm', e, `'${t.fn}' over a Vec of this element type is not in the llvm backend yet`);
      }
      return `${v.lty} ${v.text}`;
    }).join(', ') + (n.loc ? `${e.args.length ? ', ' : ''}ptr ${this.loc(e.callee).replace(', i32 ', ', i32 ')}` : '');
    if (n.ret === 'void') {
      this.ins(`  call void @${n.c}(${argv})`);
      return new V('void', 'void', 'unit', e.ty);
    }
    const r = this.reg();
    if (n.ret === 'bool') {
      this.ins(`  ${r} = call i32 @${n.c}(${argv})`);
      const b = this.reg();
      this.ins(`  ${b} = icmp ne i32 ${r}, 0`);
      return new V('i1', b, 'bool', e.ty);
    }
    this.ins(`  ${r} = call ${n.ret} @${n.c}(${argv})`);
    return new V(n.ret, r, typeName(e.ty), e.ty);
  }
  if (t.native) throw new UnsupportedByBackend('llvm', e, `native '${t.native}' is not in the llvm backend yet`);
  if (t.fn) {
    const sig = this.g.fnTypes.get(t.fn);
    if (!sig) {
      // An enum constructor: 'Shape::Circle' or 'Result<int64>::Ok'.
      const sep = t.fn.lastIndexOf('::');
      if (sep > 0) {
        const enumName = t.fn.slice(0, sep);
        const variantName = t.fn.slice(sep + 2);
        if (this.g.env?.enums?.has(enumName) || this.g.items.enums.has(enumName) || this.g.items.enums.has(parseInstanceName(enumName).base)) {
          return this.enumConstruct(enumName, variantName, e.args, e);
        }
      }
      throw new UnsupportedByBackend('llvm', e, `no function is compiled for '${t.fn}' (a Vec constructor or a std call this backend does not handle)`);
    }
    if (sig.cabi) return this.cCall(sig, e);
    const lentTemps = [];
    const args = sig.params.map((p, i) => {
      let v = this.expr(e.args[i]);
      // A fresh Vec built at the call and lent straight to the callee (`f(&g())`): the callee
      // provably keeps nothing of it, so the block and its buffer are freed as soon as the call
      // returns. Without this the temporary has no binding to hang a scope-end free on.
      {
        const a0 = e.args[i];
        const op = a0 && a0.type === 'Borrow' && !a0.mut ? a0.operand : null;
        if (op && op.type === 'Call' && op.callee?.type === 'Path' && Array.isArray(op.callee.segments)
          && v && v.lty === 'ptr' && borrowClearedAt(this.g, e, i)) {
          // The type comes from the callee's proof, not from the argument: a borrow carries no
          // resolved type at this point. A Vec of scalars is one block and one buffer, which is
          // exactly what ruu_rt_vec_free releases.
          const pv = freshVecReturn(this.g, this.g.fnByName?.get(qkey(this.g, op.callee.segments)));
          let oty = null;
          try { oty = op.ty ? this.g.resolveSyntax(op.ty, this.subst) : null; } catch { oty = null; }
          const el = oty && isVecTy(oty) ? this.g.vecElemOf(oty) : null;
          if (pv && !String(pv).startsWith('elems:') && el && VEC_ELEM_SCALARS.has(typeName(el))) lentTemps.push(v.text);
        }
      }
      // Passing a plain value where the parameter is ?T wraps it as some; a concrete
      // value where the parameter is a trait object becomes a fat block.
      v = this.coerceForTarget(v, p.ty, e.args[i]);
      const aliasedArg = !!v.aliased;
      v = this.maybeClone(v); // by-value arguments are copies
      if (sig.dropParams?.has(i) && !aliasedArg && isVecTy(v.ty)) {
        // The callee frees this Vec. Pass the block itself only when it is provably ours and this is the
        // only use: a Vec::new()/from() expression, or a local made by one (or by an S0 copy) that is never
        // assigned, captured or borrowed, declared in the same loop depth as the call, and not passed twice
        // in this call. Everything else gets a private copy, so the callee never frees a shared block.
        const a = e.args[i];
        const ent = a && a.type === 'Path' && a.segments?.length === 1 ? this.scope.get(a.segments[0]) : null;
        const ownedLocal = !!ent && ent.ownedVec && ent.loopDepth === this.loops.length && !ent.captured &&
          !this.promote?.has(a.segments[0]) && !this.borrowedLocals.has(a.segments[0]) &&
          !e.args.some((o, j) => j !== i && mentionsName(a.segments[0], o));
        if (!ownedLocal && !isFreshVecInit(a)) {
          const c = this.reg();
          this.ins(`  ${c} = call ptr @${this.g.cloneName(v.ty, true)}(ptr ${v.text})`);
          v = new V('ptr', c, v.ruuTy, v.ty);
        }
      }
      return `${p.lty} ${v.text}`;
    }).join(', ');
    if (sig.ret.lty === 'void') {
      this.ins(`  call void @${sig.name}(${args})`);
      this.emitLentTempFrees(lentTemps);
      return new V('void', 'void', null, null);
    }
    const r = this.reg();
    this.ins(`  ${r} = call ${sig.ret.lty} @${sig.name}(${args})`);
    this.emitLentTempFrees(lentTemps);
    return new V(sig.ret.lty, r, typeName(sig.ret.ty), sig.ret.ty);
  }
  throw new UnsupportedByBackend('llvm', e, 'this call target is not in the llvm backend yet');
};

// A borrow of a temporary is passed as the address of a slot that holds the block, so the block
// is one load away from the slot the call was handed.
FnGen.prototype.emitLentTempFrees = function (slots) {
  for (const t of slots) {
    const blk = this.reg();
    this.ins(`  ${blk} = load ptr, ptr ${t}`);
    this.ins(`  call void @ruu_rt_vec_free(ptr ${blk})`);
  }
};

// The test a literal or range pattern applies (patMatch handles every other pattern kind,
// nested ones included, and calls this for the leaves).
FnGen.prototype.patternCond = function (p, scrut, enumI, tag) {
  if (p.type === 'VariantPattern') {
    if (!enumI) throw new UnsupportedByBackend('llvm', p, 'a variant pattern needs an enum scrutinee');
    const vname = p.path[p.path.length - 1];
    const vidx = enumI.variants.findIndex((v) => v.name === vname);
    if (vidx < 0) throw new UnsupportedByBackend('llvm', p, `'${enumI.name}' has no variant '${vname}'`);
    const cond = this.reg();
    this.ins(`  ${cond} = icmp eq i64 ${tag}, ${vidx}`);
    const elems = p.elems ?? [];
    const bindPayload = elems.some((el) => el.type === 'BindingPattern')
      ? () => {
          elems.forEach((el, i) => {
            if (el.type === 'WildcardPattern') return;
            if (el.type !== 'BindingPattern') throw new UnsupportedByBackend('llvm', el, 'nested patterns are not in the llvm backend yet');
            const pt = enumI.variants[vidx].types[i];
            if (pt && pt.k === 'never') { this.bindLocal(el.name, new V('i64', '0', 'never', pt)); return; } // an uninhabited payload: bind a zero placeholder (the arm is unreachable)
            const lty = llvmType(pt);
            if (lty === 'void') return; // Ok(()) has no payload slot to read
            const addr = slotAddr(this, scrut.text, 1 + i, pt);
            const val = this.reg();
            this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
            const pv = new V(lty, val, typeName(pt), pt);
            if (scrut.owned) pv.owned = true;
            this.bindLocal(el.name, this.maybeClone(pv));
          });
        }
      : null;
    return { cond, bindPayload };
  }
  if (p.type === 'LiteralPattern' && p.value && p.value.type === 'NoneLit') {
    if (!scrut.ty || scrut.ty.k !== 'opt') throw new UnsupportedByBackend('llvm', p, 'a none pattern needs an optional scrutinee here');
    const cond = this.reg();
    this.ins(`  ${cond} = icmp eq ptr ${scrut.text}, null`);
    return { cond, bindPayload: null };
  }
  if (p.type === 'OptionalPattern') {
    // some(pat) on a ?T scrutinee: null is none, otherwise the pointer is a one-slot box
    // holding the payload. The payload is only read after the null test passes, and the
    // payload is read again in the matched block for the bindings, so no value defined
    // behind the test is used where it does not dominate.
    if (!scrut.ty || scrut.ty.k !== 'opt' || scrut.lty !== 'ptr') throw new UnsupportedByBackend('llvm', p, 'a some pattern needs a pointer-backed optional scrutinee here');
    const inner = scrut.ty.inner;
    if (!inner || inner.k === 'opt') throw new UnsupportedByBackend('llvm', p, 'matching an optional of an optional is not in the llvm backend yet');
    const innerLty = this.g.ltyChecked(inner, p, 'the payload of the matched optional');
    if (innerLty === 'void' || innerLty === 'i128') throw new UnsupportedByBackend('llvm', p, 'this optional payload is not in the llvm backend yet');
    const sp = p.elems[0];
    const isSome = this.reg();
    this.ins(`  ${isSome} = icmp ne ptr ${scrut.text}, null`);
    const loadPayload = () => {
      const v = this.reg();
      this.ins(`  ${v} = load ${innerLty}, ptr ${scrut.text}`);
      const pv = new V(innerLty, v, typeName(inner), inner);
      let ie = null, it = null;
      if (inner.k === 'named' && inner.kind === 'enum') {
        ie = this.g.enumInfo(inner.name);
        it = this.reg();
        this.ins(`  ${it} = load i64, ptr ${v}`);
      }
      return { pv, ie, it };
    };
    if (sp.type === 'WildcardPattern') return { cond: isSome, bindPayload: null };
    if (sp.type === 'BindingPattern') {
      if (this.scope.has(sp.name)) throw new UnsupportedByBackend('llvm', sp, `optional pattern binding '${sp.name}' shadows an existing local`);
      return { cond: isSome, bindPayload: () => { const { pv } = loadPayload(); if (scrut.owned) pv.owned = true; this.bindLocal(sp.name, this.maybeClone(pv)); } };
    }
    const fromB = this.curLabel;
    const testB = this.block('optp.test'), joinB = this.block('optp.join');
    this.ins(`  br i1 ${isSome}, label %${testB}, label %${joinB}`);
    this.terminated = true;
    this.startBlock(testB);
    const { pv, ie, it } = loadPayload();
    const sub = this.patternCond(sp, pv, ie, it);
    const lastB = this.curLabel;
    this.br(joinB);
    this.startBlock(joinB);
    const cond = this.reg();
    this.ins(`  ${cond} = phi i1 [ 0, %${fromB} ], [ ${sub.cond}, %${lastB} ]`);
    const bindPayload = sub.bindPayload
      ? () => {
          const again = loadPayload();
          const sub2 = this.patternCond(sp, again.pv, again.ie, again.it);
          sub2.bindPayload();
        }
      : null;
    return { cond, bindPayload };
  }
  if (p.type === 'LiteralPattern') {
    const lit = this.expr(p.value);
    if (lit.lty !== scrut.lty) throw new UnsupportedByBackend('llvm', p, 'this literal pattern does not match the scrutinee here');
    const cond = this.reg();
    if (lit.lty === 'ptr') {
      const c = this.reg();
      this.ins(`  ${c} = call i32 @ruu_rt_streq(ptr ${scrut.text}, ptr ${lit.text})`);
      this.ins(`  ${cond} = icmp ne i32 ${c}, 0`);
    } else {
      this.ins(`  ${cond} = icmp eq ${lit.lty} ${scrut.text}, ${lit.text}`);
    }
    return { cond, bindPayload: null };
  }
  if (p.type === 'RangePattern') {
    if (scrut.lty !== 'i64') throw new UnsupportedByBackend('llvm', p, 'a range pattern needs an integer scrutinee here');
    const unsigned = (scrut.ruuTy ?? '').startsWith('u');
    const lo = bigintBits(p.lo.value), hi = bigintBits(p.hi.value);
    const ge = this.reg();
    this.ins(`  ${ge} = icmp ${unsigned ? 'uge' : 'sge'} i64 ${scrut.text}, ${lo}`);
    const le = this.reg();
    this.ins(`  ${le} = icmp ${p.inclusive ? (unsigned ? 'ule' : 'sle') : (unsigned ? 'ult' : 'slt')} i64 ${scrut.text}, ${hi}`);
    const cond = this.reg();
    this.ins(`  ${cond} = and i1 ${ge}, ${le}`);
    return { cond, bindPayload: null };
  }
  if (p.type === 'OrPattern') {
    let cond = null;
    for (const alt of p.alts) {
      const sub = this.patternCond(alt, scrut, enumI, tag);
      if (sub.bindPayload) throw new UnsupportedByBackend('llvm', alt, 'an or-pattern alternative that binds names is not in the llvm backend yet');
      if (cond === null) { cond = sub.cond; continue; }
      const r = this.reg();
      this.ins(`  ${r} = or i1 ${cond}, ${sub.cond}`);
      cond = r;
    }
    return { cond, bindPayload: null };
  }
  if (p.type === 'TuplePattern') {
    if (!scrut.ty || scrut.ty.k !== 'tuple') throw new UnsupportedByBackend('llvm', p, 'a tuple pattern needs a tuple scrutinee here');
    const elems = p.elems ?? [];
    if (elems.length !== scrut.ty.elems.length) throw new UnsupportedByBackend('llvm', p, `this tuple pattern has ${elems.length} elements but the scrutinee has ${scrut.ty.elems.length}`);
    // Element loads happen in the arm's test block, which dominates both the matched
    // block (where bindings land) and the next arm's test block.
    let cond = null;
    const binds = [];
    elems.forEach((el, i) => {
      if (el.type === 'WildcardPattern') return;
      const elTy = scrut.ty.elems[i];
      const lty = this.g.ltyChecked(elTy, el, `element ${i} of the matched tuple`);
      const addr = slotAddr(this, scrut.text, i, elTy);
      const val = this.reg();
      this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
      const elV = placeRead(new V(lty, val, typeName(elTy), elTy)); // the scrutinee may be a live place: copy what is bound
      if (scrut.owned) elV.owned = true;
      if (el.type === 'BindingPattern') { binds.push(() => this.bindLocal(el.name, this.maybeClone(elV))); return; }
      if (el.type !== 'LiteralPattern' && el.type !== 'RangePattern') throw new UnsupportedByBackend('llvm', el, 'nested patterns in a tuple pattern are not in the llvm backend yet');
      const sub = this.patternCond(el, elV, null, null);
      if (cond === null) { cond = sub.cond; return; }
      const r = this.reg();
      this.ins(`  ${r} = and i1 ${cond}, ${sub.cond}`);
      cond = r;
    });
    if (cond === null) cond = '1';
    return { cond, bindPayload: binds.length ? () => binds.forEach((b) => b()) : null };
  }
  throw new UnsupportedByBackend('llvm', p, 'this pattern is not in the llvm backend yet');
};

// The names a pattern binds, with their types, in order (the first alternative of an or-pattern).
FnGen.prototype.patBinds = function (p, ty) {
  if (p.type === 'BindingPattern') return [{ name: p.name, ty }];
  if (p.type === 'TuplePattern') {
    if (!ty || ty.k !== 'tuple') return [];
    return (p.elems ?? []).flatMap((el, i) => this.patBinds(el, ty.elems[i]));
  }
  if (p.type === 'VariantPattern') {
    if (!ty || ty.k !== 'named' || ty.kind !== 'enum') return [];
    const enumI = this.g.enumInfo(ty.name);
    const vname = p.path[p.path.length - 1];
    const vi = enumI.variants.findIndex((v) => v.name === vname);
    if (vi < 0) return [];
    return (p.elems ?? []).flatMap((el, i) => this.patBinds(el, enumI.variants[vi].types[i]));
  }
  if (p.type === 'OptionalPattern') return ty && ty.k === 'opt' ? this.patBinds(p.elems[0], ty.inner) : [];
  if (p.type === 'OrPattern') return this.patBinds(p.alts[0], ty);
  return [];
};

// Match pattern p against the value v. Emits the tests in the current block and its
// successors: a test that fails jumps to `fail`; when every test passes the code
// continues in the block patMatch leaves current, and `recs` has gained one {name, v} per
// binding. Payloads are read only after the tag test passed, so a nested pattern never
// reads a payload slot of another variant.
FnGen.prototype.patMatch = function (p, v, fail, recs) {
  const test = (cond) => {
    const ok = this.block('pat.ok');
    this.ins(`  br i1 ${cond}, label %${ok}, label %${fail}`);
    this.terminated = true;
    this.startBlock(ok);
  };
  const slotV = (base, idx, ty, node, what) => {
    if (ty && ty.k === 'never') return new V('i64', '0', 'never', ty); // an uninhabited payload: bind a zero placeholder (the arm is unreachable)
    if (llvmType(ty) === 'void') return null; // a unit payload has no slot to read
    const lty = this.g.ltyChecked(ty, node, what);
    const addr = slotAddr(this, base, idx, ty);
    const val = this.reg();
    this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
    return placeRead(new V(lty, val, typeName(ty), ty)); // the scrutinee may be a live place
  };
  switch (p.type) {
    case 'WildcardPattern': return;
    case 'BindingPattern': recs.push({ name: p.name, v }); return;
    case 'LiteralPattern':
    case 'RangePattern': {
      const pc = this.patternCond(p, v, null, null);
      test(pc.cond);
      return;
    }
    case 'OptionalPattern': {
      // some(pat) on a ?T scrutinee: null is none, otherwise the pointer is a one-slot box
      // holding the payload, read only after the null test passed.
      if (!v.ty || v.ty.k !== 'opt' || v.lty !== 'ptr') throw new UnsupportedByBackend('llvm', p, 'a some pattern needs a pointer-backed optional scrutinee here');
      const inner = v.ty.inner;
      if (!inner || inner.k === 'opt') throw new UnsupportedByBackend('llvm', p, 'matching an optional of an optional is not in the llvm backend yet');
      const innerLty = this.g.ltyChecked(inner, p, 'the payload of the matched optional');
      if (innerLty === 'void' || innerLty === 'i128') throw new UnsupportedByBackend('llvm', p, 'this optional payload is not in the llvm backend yet');
      const sp = p.elems[0];
      const isSome = this.reg();
      this.ins(`  ${isSome} = icmp ne ptr ${v.text}, null`);
      test(isSome);
      if (sp.type === 'WildcardPattern') return;
      if (sp.type === 'BindingPattern' && this.scope.has(sp.name)) throw new UnsupportedByBackend('llvm', sp, `optional pattern binding '${sp.name}' shadows an existing local`);
      const pl = this.reg();
      this.ins(`  ${pl} = load ${innerLty}, ptr ${v.text}`);
      this.patMatch(sp, new V(innerLty, pl, typeName(inner), inner), fail, recs);
      return;
    }
    case 'VariantPattern': {
      if (!v.ty || v.ty.k !== 'named' || v.ty.kind !== 'enum') throw new UnsupportedByBackend('llvm', p, 'a variant pattern needs an enum scrutinee');
      const enumI = this.g.enumInfo(v.ty.name);
      const vname = p.path[p.path.length - 1];
      const vidx = enumI.variants.findIndex((x) => x.name === vname);
      if (vidx < 0) throw new UnsupportedByBackend('llvm', p, `'${enumI.name}' has no variant '${vname}'`);
      const tag = this.reg();
      this.ins(`  ${tag} = load i64, ptr ${v.text}`);
      const cond = this.reg();
      this.ins(`  ${cond} = icmp eq i64 ${tag}, ${vidx}`);
      test(cond);
      (p.elems ?? []).forEach((el, i) => {
        if (el.type === 'WildcardPattern') return;
        const pt = enumI.variants[vidx].types[i];
        const sv = slotV(v.text, 1 + i, pt, el, `payload ${i} of '${enumI.name}::${vname}'`);
        if (!sv) return;
        this.patMatch(el, sv, fail, recs);
      });
      return;
    }
    case 'TuplePattern': {
      if (!v.ty || v.ty.k !== 'tuple') throw new UnsupportedByBackend('llvm', p, 'a tuple pattern needs a tuple scrutinee here');
      const elems = p.elems ?? [];
      if (elems.length !== v.ty.elems.length) throw new UnsupportedByBackend('llvm', p, `this tuple pattern has ${elems.length} elements but the scrutinee has ${v.ty.elems.length}`);
      elems.forEach((el, i) => {
        if (el.type === 'WildcardPattern') return;
        const sv = slotV(v.text, i, v.ty.elems[i], el, `element ${i} of the matched tuple`);
        if (sv) this.patMatch(el, sv, fail, recs);
      });
      return;
    }
    case 'OrPattern': {
      // Every alternative binds the same names. Which one matched is only known at run
      // time, so each alternative stores its bindings into slots made before the first
      // test, and the code after the or-pattern reads them back.
      const names = this.patBinds(p, v.ty);
      const slots = names.map((n) => {
        if (llvmType(n.ty) === 'void') return null;
        const lty = n.ty && n.ty.k === 'never' ? 'i64' : this.g.ltyChecked(n.ty, p, `the binding '${n.name}'`); // a never binding stores the zero placeholder
        const ptr = this.reg();
        this.ins(`  ${ptr} = alloca ${lty}`);
        return { name: n.name, ptr, lty, ty: n.ty };
      }).filter(Boolean);
      const okB = this.block('or.ok');
      p.alts.forEach((alt, i) => {
        const last = i === p.alts.length - 1;
        const nextAlt = last ? fail : this.block('or.next');
        const altRecs = [];
        this.patMatch(alt, v, nextAlt, altRecs);
        for (const sl of slots) {
          const r = altRecs.find((x) => x.name === sl.name);
          if (r) this.ins(`  store ${sl.lty} ${r.v.text}, ptr ${sl.ptr}`);
        }
        this.br(okB);
        if (!last) this.startBlock(nextAlt);
      });
      this.startBlock(okB);
      for (const sl of slots) {
        const val = this.reg();
        this.ins(`  ${val} = load ${sl.lty}, ptr ${sl.ptr}`);
        recs.push({ name: sl.name, v: new V(sl.lty, val, typeName(sl.ty), sl.ty) });
      }
      return;
    }
    default:
      throw new UnsupportedByBackend('llvm', p, 'this pattern is not in the llvm backend yet');
  }
};

// A closure literal: emits the body as a function taking (env, params...), then builds
// the value at runtime as [fnptr, captured-cell-ptr...]. Captures are by reference:
// the env holds the address of each captured local's storage (heap-promoted at its
// binding site, see collectCaptured), so writes through either side are shared, as the
// interpreter's aliased bindings are. A move closure instead copies the current value
// (cloned, like the interpreter) into a fresh cell of its own.
FnGen.prototype.closureLit = function (e) {
  const fnty = e.ty;
  if (!fnty || fnty.k !== 'fn') throw new UnsupportedByBackend('llvm', e, 'this closure has no resolved type here');
  // The optimizer can fold a captured local away (let d = 0): the capture list still
  // names it, but no binding exists and no Path in the body references it any more.
  const caps = (e.captures ?? []).filter((c) => this.scope.has(c.name));
  if ((e.captures ?? []).some((c) => c.shield)) throw new UnsupportedByBackend('llvm', e, 'a closure that captures a shielded local is not in the llvm backend yet');
  this.g.closureN = (this.g.closureN ?? 0) + 1;
  const name = this.g.mangle('ruuc', String(this.g.closureN));
  const retLty = llvmType(fnty.ret);
  if (!retLty) throw new UnsupportedByBackend('llvm', e, `the closure result has a type this backend cannot represent (${describeType(fnty.ret)})`);
  const paramLtys = fnty.params.map((pt, i) => this.g.ltyChecked(pt, e.params[i] ?? e, `closure parameter ${i + 1}`));

  const sub = new FnGen(this.g);
  sub.file = this.file;
  sub.subst = this.subst; // a closure body may annotate with the enclosing fn's type parameters
  sub.sig = { name, ret: { lty: retLty, ty: fnty.ret }, params: [{ lty: 'ptr', ty: null }, ...fnty.params.map((pt, i) => ({ lty: paramLtys[i], ty: pt }))] };
  caps.forEach((c, i) => {
    const addr = sub.reg();
    sub.ins(`  ${addr} = getelementptr i8, ptr %env, i64 ${(1 + i) * 8}`);
    const cell = sub.reg();
    sub.ins(`  ${cell} = load ptr, ptr ${addr}`);
    sub.scope.set(c.name, { captured: true, ptr: cell, lty: this.g.ltyChecked(c.ty, e, `captured '${c.name}'`), ruuTy: typeName(c.ty), ty: c.ty });
  });
  sub.promote = new Set();
  collectCaptured(e.body, sub.promote);
  // The same borrow scan a top-level function gets: emitExitFrees and the string append path
  // read borrowedLocals, and a Vec the closure borrows must never be freed under the borrow.
  sub.borrowedLocals = new Set();
  {
    const pending = [e.body];
    while (pending.length) {
      const n = pending.pop();
      if (!n || typeof n !== 'object') continue;
      if (n.type === 'Borrow') {
        let root = n.operand;
        while (root && ['Paren', 'Field', 'Index'].includes(root.type)) root = root.expr ?? root.object;
        if (root?.type === 'Path' && root.segments.length === 1) sub.borrowedLocals.add(root.segments[0]);
      }
      for (const [k, v] of Object.entries(n)) if (k !== 'ty') pending.push(v);
    }
  }
  e.params.forEach((p, i) => {
    const ptr = sub.reg();
    if (sub.promote.has(p.name)) sub.ins(`  ${ptr} = call ptr @ruu_rt_alloc(i64 ${paramLtys[i] === 'i128' ? 16 : 8})`);
    else sub.ins(`  ${ptr} = alloca ${paramLtys[i]}`);
    sub.ins(`  store ${paramLtys[i]} %p_${p.name}, ptr ${ptr}`);
    sub.scope.set(p.name, { ptr, lty: paramLtys[i], ruuTy: typeName(fnty.params[i]), ty: fnty.params[i] });
  });
  // A closure that only touches a Vec parameter through the Vec whitelist takes ownership of it and
  // frees it on every exit, exactly like a top-level function's by-value Vec parameter. A call site
  // then passes a Vec it owns, or a private copy (callFnValue reads this through the closure's scope
  // entry), so the block is freed once and never under a caller that still holds it.
  {
    const drop = new Set();
    e.params.forEach((p, i) => {
      const t = fnty.params[i];
      if (!t || !isVecTy(t)) return;
      const el = this.g.vecElemOf(t);
      if (!el || !VEC_ELEM_SCALARS.has(typeName(el))) return;
      if (sub.promote.has(p.name) || sub.borrowedLocals.has(p.name)) return;
      if (onlyVecSafe(p.name, [e.body])) drop.add(i);
    });
    this.lastClosureDrop = drop.size ? drop : null;
    if (drop.size) {
      sub.sig.dropParams = drop;
      for (const i of drop) sub.frees().push({ name: e.params[i].name, vec: true });
    }
  }
  sub.enterCall(e);
  sub.body(e.body);
  if (!sub.terminated) {
    sub.emitExitFrees(0); // the owned parameter, on the fall-through exit
    if (retLty === 'void') sub.ins('  ret void');
    else sub.ins(`  ret ${retLty} ${retLty === 'i1' ? '0' : retLty === 'ptr' ? 'null' : '0'}`);
  }
  sub.blocks.push(`${sub.curLabel}:`);
  sub.blocks.push(...sub.cur);
  const paramsText = ['ptr %env', ...e.params.map((p, i) => `${paramLtys[i]} %p_${p.name}`)].join(', ');
  this.g.helpers.push(`define ${retLty} @${name}(${paramsText}) {\n${sub.blocks.join('\n')}\n}`);

  const env = this.reg();
  this.ins(`  ${env} = call ptr @ruu_rt_alloc(i64 ${(1 + caps.length) * 8})`);
  this.ins(`  store ptr @${name}, ptr ${env}`);
  caps.forEach((c, i) => {
    const slot = this.scope.get(c.name);
    let cell = slot.ptr;
    if (e.isMove) {
      cell = this.reg();
      this.ins(`  ${cell} = call ptr @ruu_rt_alloc(i64 ${slot.lty === 'i128' ? 16 : 8})`);
      const cur = this.reg();
      this.ins(`  ${cur} = load ${slot.lty}, ptr ${slot.ptr}`);
      // The captured name may be used after the closure is made, so a Vec is copied, as the interpreter does.
      const v = this.maybeClone(placeRead(new V(slot.lty, cur, slot.ruuTy, slot.ty)));
      this.ins(`  store ${slot.lty} ${v.text}, ptr ${cell}`);
    }
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${env}, i64 ${(1 + i) * 8}`);
    this.ins(`  store ptr ${cell}, ptr ${addr}`);
  });
  // A `move` closure owns private cells and copies (the originals stay with the enclosing scope), so
  // the owner of the closure must free those too: remember the env layout for the let that binds it.
  this.lastClosureEnv = e.isMove ? caps.map((c) => c.name) : null;
  return new V('ptr', env, null, fnty);
};

FnGen.prototype.fnValue = function (name, sig, e) {
  this.g.fnValues = this.g.fnValues ?? new Map();
  let glob = this.g.fnValues.get(name);
  if (!glob) {
    const w = this.g.mangle('ruufw', name);
    glob = this.g.mangle('ruufv', name);
    const ps = sig.params.map((p, i) => `${p.lty} %a${i}`);
    const as = sig.params.map((p, i) => `${p.lty} %a${i}`).join(', ');
    const rl = sig.ret.lty;
    const body = rl === 'void'
      ? `  call void @${sig.name}(${as})\n  ret void`
      : `  %r = call ${rl} @${sig.name}(${as})\n  ret ${rl} %r`;
    this.g.helpers.push(`define ${rl} @${w}(${['ptr %env', ...ps].join(', ')}) {\n${body}\n}`);
    this.g.helpers.push(`@${glob} = internal global ptr @${w}`);
    this.g.fnValues.set(name, glob);
  }
  return new V('ptr', `@${glob}`, null, e.ty);
};

// collections::map(&v, f) and collections::filter(&v, f): a loop over the Vec that calls
// the function value on a copy of each element, like the interpreter does.
FnGen.prototype.vecMapFilter = function (e, which) {
  const a0 = e.args[0];
  let v = this.expr(a0.type === 'Borrow' && !a0.mut ? a0.operand : a0);
  let vecTy = a0.type === 'Borrow' && !a0.mut ? a0.operand.ty : a0.ty;
  if (vecTy && vecTy.k === 'ref') { v = this.derefV(v, a0); vecTy = vecTy.inner; }
  if (!isVecTy(vecTy)) throw new UnsupportedByBackend('llvm', a0, `collections::${which} over this value is not in the llvm backend yet`);
  const elTy = this.g.vecElemOf(vecTy);
  if (!elTy) throw new UnsupportedByBackend('llvm', a0, `collections::${which} over this Vec is not in the llvm backend yet`);
  const lty = this.g.ltyChecked(elTy, e, 'the Vec element');
  if (lty === 'i128') throw new UnsupportedByBackend('llvm', e, 'a Vec of 128-bit integers is not in the llvm backend yet');
  const cv = this.expr(e.args[1]);
  const fnty = e.args[1].ty && e.args[1].ty.k === 'fn' ? e.args[1].ty : cv.ty;
  if (!fnty || fnty.k !== 'fn') throw new UnsupportedByBackend('llvm', e.args[1], `collections::${which} needs a closure or a function here`);
  const retLty = llvmType(fnty.ret);
  if (!retLty || retLty === 'void' || retLty === 'i128') throw new UnsupportedByBackend('llvm', e, `the result of this ${which} function has a type this backend cannot store in a Vec (${describeType(fnty.ret)})`);
  if (which === 'filter' && retLty !== 'i1') throw new UnsupportedByBackend('llvm', e, 'filter needs a function that returns bool');
  const fp = this.reg();
  this.ins(`  ${fp} = load ptr, ptr ${cv.text}`);
  const res = this.reg();
  this.ins(`  ${res} = call ptr @ruu_rt_vec_new()`);
  const lenAddr = this.reg();
  this.ins(`  ${lenAddr} = getelementptr i8, ptr ${v.text}, i64 0`);
  const len = this.reg();
  this.ins(`  ${len} = load i64, ptr ${lenAddr}`);
  const iv = this.reg();
  this.ins(`  ${iv} = alloca i64`);
  this.ins(`  store i64 0, ptr ${iv}`);
  const condB = this.block('mf.cond'), bodyB = this.block('mf.body'), endB = this.block('mf.end');
  this.br(condB);
  this.startBlock(condB);
  const cur = this.reg();
  this.ins(`  ${cur} = load i64, ptr ${iv}`);
  const c = this.reg();
  this.ins(`  ${c} = icmp ult i64 ${cur}, ${len}`);
  this.ins(`  br i1 ${c}, label %${bodyB}, label %${endB}`);
  this.terminated = true;
  this.startBlock(bodyB);
  const dataAddr = this.reg();
  this.ins(`  ${dataAddr} = getelementptr i8, ptr ${v.text}, i64 16`);
  const data = this.reg();
  this.ins(`  ${data} = load ptr, ptr ${dataAddr}`);
  const off = this.reg();
  this.ins(`  ${off} = mul i64 ${cur}, 8`);
  const addr = this.reg();
  this.ins(`  ${addr} = getelementptr i8, ptr ${data}, i64 ${off}`);
  const val = this.reg();
  this.ins(`  ${val} = load ${lty}, ptr ${addr}`);
  const orig = new V(lty, val, typeName(elTy), elTy);
  const arg = this.maybeClone(orig);
  const r = this.reg();
  this.ins(`  ${r} = call ${retLty} ${fp}(ptr ${cv.text}, ${lty} ${arg.text})`);
  if (which === 'map') {
    const slot = this.reg();
    this.ins(`  ${slot} = call ptr @ruu_rt_vec_push_slot(ptr ${res})`);
    this.ins(`  store ${retLty} ${r}, ptr ${slot}`);
  } else {
    const keepB = this.block('mf.keep'), nextB = this.block('mf.next');
    this.ins(`  br i1 ${r}, label %${keepB}, label %${nextB}`);
    this.terminated = true;
    this.startBlock(keepB);
    const kept = this.maybeClone(orig);
    const slot = this.reg();
    this.ins(`  ${slot} = call ptr @ruu_rt_vec_push_slot(ptr ${res})`);
    this.ins(`  store ${lty} ${kept.text}, ptr ${slot}`);
    this.br(nextB);
    this.startBlock(nextB);
  }
  const cur2 = this.reg();
  this.ins(`  ${cur2} = load i64, ptr ${iv}`);
  const nxt = this.reg();
  this.ins(`  ${nxt} = add i64 ${cur2}, 1`);
  this.ins(`  store i64 ${nxt}, ptr ${iv}`);
  this.br(condB);
  this.startBlock(endB);
  return new V('ptr', res, typeName(e.ty), e.ty);
};

// A call through a fn-typed value (a closure or a fn parameter): the value is
// [fnptr, captured cells...], so load the head and pass the value itself as the env.
FnGen.prototype.callFnValue = function (e) {
  let cv = this.expr(e.callee);
  if (cv.ty && cv.ty.k === 'ref') cv = this.derefV(cv, e.callee);
  const fnty = cv.ty;
  if (!fnty || fnty.k !== 'fn') throw new UnsupportedByBackend('llvm', e, 'this call target is not in the llvm backend yet');
  const retLty = llvmType(fnty.ret);
  if (!retLty) throw new UnsupportedByBackend('llvm', e, `the closure call result has a type this backend cannot represent (${describeType(fnty.ret)})`);
  const paramLtys = fnty.params.map((pt, i) => this.g.ltyChecked(pt, e.args[i] ?? e, `closure call argument ${i + 1}`));
  const fp = this.reg();
  this.ins(`  ${fp} = load ptr, ptr ${cv.text}`);
  const cname0 = e.callee && e.callee.type === 'Path' && e.callee.segments && e.callee.segments.length === 1 ? e.callee.segments[0] : null;
  const cent0 = cname0 ? this.scope.get(cname0) : null;
  const cdrop = cent0 && cent0.closureDrop;
  const args = fnty.params.map((pt, i) => {
    let v = this.expr(e.args[i]);
    if (pt && pt.k === 'opt') v = this.wrapOpt(v, e.args[i], pt);
    if (cdrop && cdrop.has(i) && isVecTy(v.ty)) {
      // The closure frees this Vec. Pass the block itself only when it is provably ours: a fresh
      // Vec expression, or a local made by one that is never assigned, captured or borrowed,
      // declared at this loop depth, and not passed twice in this call. Otherwise a private copy.
      const a = e.args[i];
      const ent = a && a.type === 'Path' && a.segments?.length === 1 ? this.scope.get(a.segments[0]) : null;
      const ownedLocal = !!ent && ent.ownedVec && ent.loopDepth === this.loops.length && !ent.captured &&
        !this.promote?.has(a.segments[0]) && !(this.borrowedLocals && this.borrowedLocals.has(a.segments[0])) &&
        !e.args.some((o, j) => j !== i && mentionsName(a.segments[0], o));
      if (!ownedLocal && !isFreshVecInit(a)) {
        const c = this.reg();
        this.ins(`  ${c} = call ptr @${this.g.cloneName(v.ty, true)}(ptr ${v.text})`);
        v = new V('ptr', c, v.ruuTy, v.ty);
      }
      return `${paramLtys[i]} ${v.text}`;
    }
    v = this.maybeClone(v); // by-value arguments are copies
    return `${paramLtys[i]} ${v.text}`;
  });
  if (retLty === 'void') {
    this.ins(`  call void ${fp}(ptr ${cv.text}${args.length ? ', ' : ''}${args.join(', ')})`);
    return new V('void', 'void', null, null);
  }
  const r = this.reg();
  this.ins(`  ${r} = call ${retLty} ${fp}(ptr ${cv.text}${args.length ? ', ' : ''}${args.join(', ')})`);
  return new V(retLty, r, typeName(fnty.ret), fnty.ret);
};

// A dynamically dispatched call: the receiver is a fat block [vtable, data]; the
// method sits at its trait-declaration index in the vtable. The called function is the
// impl's own compiled method (or a compiled default), so trap positions inside it are
// the interpreter's own nodes.
FnGen.prototype.dynCall = function (e, t) {
  const methods = this.g.env?.traitSigs?.get?.(t.owner);
  const msig = methods?.get?.(t.name);
  if (!msig) throw new UnsupportedByBackend('llvm', e, `dyn dispatch of '${t.owner}::${t.name}' is not in the llvm backend yet`);
  const idx = [...methods.keys()].indexOf(t.name);
  if (!e.callee || e.callee.type !== 'Field') throw new UnsupportedByBackend('llvm', e, 'this dyn call is not in the llvm backend yet');
  const recv = this.expr(e.callee.object);
  const recvIsDyn = recv.ty && ((recv.ty.k === 'ref' && recv.ty.inner && recv.ty.inner.k === 'dyn') || recv.ty.k === 'dyn');
  if (!recvIsDyn) {
    throw new UnsupportedByBackend('llvm', e, 'dyn dispatch on this receiver is not in the llvm backend yet');
  }
  const vt = this.reg();
  this.ins(`  ${vt} = load ptr, ptr ${recv.text}`);
  const da = this.reg();
  this.ins(`  ${da} = getelementptr i8, ptr ${recv.text}, i64 8`);
  const data = this.reg();
  this.ins(`  ${data} = load ptr, ptr ${da}`);
  // Element type ptr keeps the stride pointer-sized: 8 bytes on a 64-bit host, 4 on
  // wasm32 (a fixed i8 stride would misindex the table there).
  const fa = this.reg();
  this.ins(`  ${fa} = getelementptr ptr, ptr ${vt}, i64 ${idx}`);
  const fp = this.reg();
  this.ins(`  ${fp} = load ptr, ptr ${fa}`);
  const rest = msig.params.slice(1);
  const args = rest.map((p, i) => {
    let v = this.expr(e.args[i]);
    v = this.coerceForTarget(v, p.ty, e.args[i]);
    v = this.maybeClone(v);
    return `${this.g.ltyChecked(p.ty, e, `argument ${i + 1} of '${t.owner}::${t.name}'`)} ${v.text}`;
  });
  const retLty = llvmType(msig.ret);
  if (!retLty) throw new UnsupportedByBackend('llvm', e, `the result of '${t.owner}::${t.name}' has a type this backend cannot represent`);
  if (retLty === 'void') {
    this.ins(`  call void ${fp}(ptr ${data}${args.length ? ', ' : ''}${args.join(', ')})`);
    return new V('void', 'void', null, null);
  }
  const r = this.reg();
  this.ins(`  ${r} = call ${retLty} ${fp}(ptr ${data}${args.length ? ', ' : ''}${args.join(', ')})`);
  return new V(retLty, r, typeName(msig.ret), msig.ret);
};

// Copying a trait object (an assignment, a for-loop element, a return of a dyn local)
// deep-copies the payload so the two values evolve independently, as the interpreter's
// value semantics require. The vtable's last slot is the payload's clone function.
FnGen.prototype.dynClone = function (v) {
  const r = this.reg();
  this.ins(`  ${r} = call ptr @${this.g.dynCloneName(v.ty.name)}(ptr ${v.text})`);
  return new V('ptr', r, null, v.ty);
};

// Every implicit conversion a value undergoes on its way into a slot of a known type:
// some-wrapping for optionals (with dyn coercion INSIDE the box, so the optional's
// payload has the right representation), fat-block wrapping for trait objects, and
// borrow-to-fat-block for &dyn. Anything else passes through unchanged.
FnGen.prototype.coerceForTarget = function (v, want, node) {
  if (!want) return v;
  if (want.k === 'opt') {
    const innerDyn = want.inner && (want.inner.k === 'dyn' || (want.inner.k === 'ref' && want.inner.inner && want.inner.inner.k === 'dyn'));
    if (innerDyn) {
      if (node && node.type === 'NoneLit') return this.wrapOpt(v, node, want);
      if (v.ty && v.ty.k === 'opt') return this.wrapOpt(v, node, want); // already the optional repr
      if (v.ty && v.ty.k === 'dyn') v = this.dynClone(v); // a dyn value boxed onward gets its own payload
      return this.wrapOpt(this.coerceForTarget(v, want.inner, node), node, want);
    }
    return this.wrapOpt(v, node, want);
  }
  if (want.k === 'dyn') return this.coerceDynValue(v, want, node);
  if (want.k === 'ref' && want.inner && want.inner.k === 'dyn') return this.coerceDyn(v, want, node);
  return v;
};

// A concrete struct value where a by-value trait object is expected (a `let s: Shape`
// binding, a `-> Shape` return, a Vec<Shape> element): the value becomes a fat block
// owning the struct pointer as its payload. The caller clones first when the source
// must keep its own copy.
FnGen.prototype.coerceDynValue = function (v, want, node) {
  if (!(want && want.k === 'dyn')) return v;
  if (v.ty && v.ty.k === 'dyn') return v;
  if (!v.ty || v.ty.k !== 'named' || v.ty.kind !== 'struct') {
    throw new UnsupportedByBackend('llvm', node, 'a trait object from this value is not in the llvm backend yet');
  }
  const vt = this.g.vtableGlobal(v.ty.name, want.name, node);
  // Methods take self as a reference: the address of a slot holding the struct
  // pointer (the same shape borrowAddr hands a &self method). Box the payload.
  const box = this.reg();
  this.ins(`  ${box} = call ptr @ruu_rt_alloc(i64 8)`);
  this.ins(`  store ptr ${v.text}, ptr ${box}`);
  const blk = this.reg();
  this.ins(`  ${blk} = call ptr @ruu_rt_alloc(i64 16)`);
  this.ins(`  store ptr @${vt}, ptr ${blk}`);
  const da = this.reg();
  this.ins(`  ${da} = getelementptr i8, ptr ${blk}, i64 8`);
  this.ins(`  store ptr ${box}, ptr ${da}`);
  return new V('ptr', blk, null, want);
};

// A borrow of a concrete struct passed where &dyn Trait / &mut dyn Trait is expected
// becomes a fat block [vtable, data]: the data pointer keeps aliasing the borrowed
// slot, so &mut dyn mutation is visible to the caller.
FnGen.prototype.coerceDyn = function (v, want, node) {
  if (!(want && want.k === 'ref' && want.inner && want.inner.k === 'dyn')) return v;
  if (v.ty && v.ty.k === 'ref' && v.ty.inner && v.ty.inner.k === 'dyn') return v;
  if (v.ty && v.ty.k === 'dyn') return v; // a fat block is already the reference
  if (!v.ty || v.ty.k !== 'ref' || !v.ty.inner || v.ty.inner.k !== 'named') {
    throw new UnsupportedByBackend('llvm', node, 'a trait object from this value is not in the llvm backend yet');
  }
  const vt = this.g.vtableGlobal(v.ty.inner.name, want.inner.name, node);
  const blk = this.reg();
  this.ins(`  ${blk} = call ptr @ruu_rt_alloc(i64 16)`);
  this.ins(`  store ptr @${vt}, ptr ${blk}`);
  const da = this.reg();
  this.ins(`  ${da} = getelementptr i8, ptr ${blk}, i64 8`);
  this.ins(`  store ptr ${v.text}, ptr ${da}`);
  return new V('ptr', blk, null, want);
};

// A reference value is the address of a slot holding the pointee; deref loads it.
FnGen.prototype.derefV = function (v, node) {
  if (!v.ty || v.ty.k !== 'ref') return v;
  const lty = this.g.ltyChecked(v.ty.inner, node, 'dereference');
  const r = this.reg();
  this.ins(`  ${r} = load ${lty}, ptr ${v.text}`);
  return new V(lty, r, typeName(v.ty.inner), v.ty.inner);
};

// The address a Borrow points at: the operand's place when it has one, a fresh slot
// holding a copy of the value when it does not (`&5`, `&a + b`).
FnGen.prototype.borrowAddr = function (e) {
  const t = e.operand;
  if (t.type === 'Path' || t.type === 'Field' || t.type === 'Index' || (t.type === 'Unary' && t.op === '*')) {
    const p = this.place(t);
    return { addr: p.addr, lty: p.lty, ty: p.ty };
  }
  const v = this.expr(t);
  const addr = this.reg();
  this.ins(`  ${addr} = alloca ${v.lty}`);
  this.ins(`  store ${v.lty} ${v.text}, ptr ${addr}`);
  return { addr, lty: v.lty, ty: v.ty };
};

// float32 arithmetic is computed in double and rounded to single precision after each
// operation, which is exactly Math.fround semantics.
FnGen.prototype.fround32 = function (valText) {
  const t = this.reg();
  this.ins(`  ${t} = fptrunc double ${valText} to float`);
  const r = this.reg();
  this.ins(`  ${r} = fpext float ${t} to double`);
  return r;
};


// Vec method calls. The value is a pointer to its {len, cap, data} block, so &self and
// &mut self both pass it straight through; the ownership pass has already proven the
// mutation legal.
FnGen.prototype.vecMethod = function (e, t, elem) {
  if (!e.callee || e.callee.type !== 'Field') throw new UnsupportedByBackend('llvm', e, 'this Vec call is not in the llvm backend yet');
  // &Vec and Vec both name the same heap block, so a method through a reference just
  // derefs to the block pointer; mutation through &mut Vec works for the same reason.
  let self = this.expr(e.callee.object);
  if (self.ty && self.ty.k === 'ref') self = this.derefV(self, e.callee.object);
  const elemLty = llvmType(elem);
  const name = t.name;
  if (name === 'len') {
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${self.text}, i64 0`);
    const r = this.reg();
    this.ins(`  ${r} = load i64, ptr ${addr}`);
    return new V('i64', r, 'uint64', { k: 'prim', name: 'uint64' });
  }
  if (name === 'is_empty') {
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${self.text}, i64 0`);
    const n = this.reg();
    this.ins(`  ${n} = load i64, ptr ${addr}`);
    const r = this.reg();
    this.ins(`  ${r} = icmp eq i64 ${n}, 0`);
    return new V('i1', r, 'bool', { k: 'prim', name: 'bool' });
  }
  if (name === 'push') {
    let v = this.expr(e.args[0]);
    if (v.aliased) v = this.maybeClone(v); // push(vv[0]) stores a copy, not the shared block
    // A plain value pushed into a Vec of optionals wraps as some, as the interpreter
    // does; a concrete value pushed into a Vec of trait objects becomes a fat block.
    v = this.coerceForTarget(v, elem, e.args[0]);
    // Vec element slots are 8 bytes; a 128-bit integer would overflow its slot.
    if (elemLty === 'i128') throw new UnsupportedByBackend('llvm', e, 'a Vec of 128-bit integers is not in the llvm backend yet');
    const slot = this.reg();
    this.ins(`  ${slot} = call ptr @ruu_rt_vec_push_slot(ptr ${self.text})`);
    this.ins(`  store ${elemLty} ${v.text}, ptr ${slot}`);
    return new V('void', 'void', null, null);
  }
  if (name === 'get' || name === 'pop') {
    let slot;
    if (name === 'get') {
      const idx = this.expr(e.args[0]);
      if (idx.lty !== 'i64') throw new UnsupportedByBackend('llvm', e.args[0], 'a Vec index that is not an integer');
      slot = this.reg();
      this.ins(`  ${slot} = call ptr @ruu_rt_vec_get(ptr ${self.text}, i64 ${idx.text})`);
    } else {
      slot = this.reg();
      this.ins(`  ${slot} = call ptr @ruu_rt_vec_pop(ptr ${self.text})`);
    }
    // Optional: null for none, a one-slot box for some. When the element is itself
    // optional the slot already holds that optional's repr (null or a box), and the
    // interpreter collapses some(none) to none here, so the value passes through
    // without a second box.
    const isSome = this.reg();
    this.ins(`  ${isSome} = icmp ne ptr ${slot}, null`);
    const someB = this.block('opt.some'), noneB = this.block('opt.none'), joinB = this.block('opt.join');
    this.ins(`  br i1 ${isSome}, label %${someB}, label %${noneB}`);
    this.terminated = true;
    this.startBlock(someB);
    const val = this.reg();
    this.ins(`  ${val} = load ${elemLty}, ptr ${slot}`);
    // `get` hands the element out by value: the container keeps its own, so an element that owns
    // storage is copied here, as the interpreter copies it at the binding. Without this the caller
    // and the Vec name one block and writing through the result reached the container's element
    // (`v.get(0)` then `f.xs.set(0, 99)` printed 99 for both, where the interpreter printed 1).
    // `pop` is not copied: it took the element out of the Vec.
    let valText = val;
    if (name === 'get' && elem && (isAggType(elem) || isVecTy(elem))) {
      valText = this.maybeClone(placeRead(new V(elemLty, val, typeName(elem), elem))).text;
    }
    let someVal = valText;
    if (!(elem && elem.k === 'opt')) {
      someVal = this.reg();
      this.ins(`  ${someVal} = call ptr @ruu_rt_alloc(i64 8)`);
      this.ins(`  store ${elemLty} ${valText}, ptr ${someVal}`);
    }
    this.br(joinB);
    this.startBlock(noneB);
    this.br(joinB);
    this.startBlock(joinB);
    const r = this.reg();
    this.ins(`  ${r} = phi ptr [ ${someVal}, %${someB} ], [ null, %${noneB} ]`);
    const resTy = elem && elem.k === 'opt' ? elem : e.ty;
    return new V('ptr', r, typeName(resTy), resTy);
  }
  if (name === 'set') {
    const idx = this.expr(e.args[0]);
    if (idx.lty !== 'i64') throw new UnsupportedByBackend('llvm', e.args[0], 'a Vec index that is not an integer');
    let v = this.expr(e.args[1]);
    if (v.aliased) v = this.maybeClone(v);
    // A plain value set into a Vec of optionals wraps as some, like push.
    if (elem && elem.k === 'opt') v = this.wrapOpt(v, e.args[1], elem);
    const slot = this.reg();
    this.ins(`  ${slot} = call ptr @ruu_rt_vec_set(ptr ${self.text}, i64 ${idx.text}, ptr ${this.loc(e)})`);
    this.ins(`  store ${elemLty} ${v.text}, ptr ${slot}`);
    return new V('void', 'void', null, null);
  }
  if (name === 'insert') {
    const idx = this.expr(e.args[0]);
    if (idx.lty !== 'i64') throw new UnsupportedByBackend('llvm', e.args[0], 'a Vec index that is not an integer');
    let v = this.expr(e.args[1]);
    if (v.aliased) v = this.maybeClone(v);
    v = this.coerceForTarget(v, elem, e.args[1]);
    if (elemLty === 'i128') throw new UnsupportedByBackend('llvm', e, 'a Vec of 128-bit integers is not in the llvm backend yet');
    const slot = this.reg();
    this.ins(`  ${slot} = call ptr @ruu_rt_vec_insert_slot(ptr ${self.text}, i64 ${idx.text}, ptr ${this.loc(e)})`);
    this.ins(`  store ${elemLty} ${v.text}, ptr ${slot}`);
    return new V('void', 'void', null, null);
  }
  if (name === 'remove') {
    const idx = this.expr(e.args[0]);
    if (idx.lty !== 'i64') throw new UnsupportedByBackend('llvm', e.args[0], 'a Vec index that is not an integer');
    if (elemLty === 'i128') throw new UnsupportedByBackend('llvm', e, 'a Vec of 128-bit integers is not in the llvm backend yet');
    const box = this.reg();
    this.ins(`  ${box} = call ptr @ruu_rt_vec_remove(ptr ${self.text}, i64 ${idx.text}, ptr ${this.loc(e)})`);
    const val = this.reg();
    this.ins(`  ${val} = load ${elemLty}, ptr ${box}`);
    return new V(elemLty, val, typeName(elem), elem);
  }
  if (name === 'clear') {
    const addr = this.reg();
    this.ins(`  ${addr} = getelementptr i8, ptr ${self.text}, i64 0`);
    this.ins('  store i64 0, ptr ' + addr);
    return new V('void', 'void', null, null);
  }
  throw new UnsupportedByBackend('llvm', e, `Vec method '${name}' is not in the llvm backend yet`);
};

// Exported for the wasm backend, which reuses the same lowering with a different
// zig cc target and wraps the result in a node:wasi harness.
export const llvmInternals = { Generator, RUU_RT_C: null /* set below */, findZig, resolveTarget, fsRootGlobals, fsRootDef };

const RUU_RT_C = String.raw`// Runtime for programs compiled by the ruu llvm backend.
// Mirrors compiler/backend/runtime.js and the interpreter for the subset the backend
// accepts: checked integer ops, bounds-checked array indexing, strings, and exact
// decimals. Every trap carries the source position of the failing statement.
//
// Decimals are { i128 unscaled, i64 scale, i64 money } in a 32-byte heap block. The
// interpreter uses arbitrary-precision BigInts; this runtime traps with [arith] when an
// intermediate exceeds 128 bits instead of growing without bound. That is the single
// documented divergence, and it only engages past magnitudes no test approaches.
#include <stdint.h>
#if defined(RUU_ANDROID)
// Android: zig ships no bionic headers or stubs, and this runtime needs only a handful of
// libc functions. They are declared by hand and resolved by the device's own libc.so,
// libm.so and liblog.so when the library is loaded, so nothing is bundled and nothing is
// approximated. The declarations match bionic's ABI; the builtins lower to libm calls.
#include <stddef.h>
#include <stdarg.h>
#define NULL ((void*)0)
void* malloc(size_t);
void* realloc(void*, size_t);
void free(void*);
void* memcpy(void*, const void*, size_t);
void* memmove(void*, const void*, size_t);
size_t strlen(const char*);
int strcmp(const char*, const char*);
int strncmp(const char*, const char*, size_t);
int memcmp(const void*, const void*, size_t);
void* memset(void*, int, size_t);
char* strstr(const char*, const char*);
char* strchr(const char*, int);
char* strcpy(char*, const char*);
int snprintf(char*, size_t, const char*, ...);
int fflush(void*);
extern void* stdout;
extern void* stderr;
double strtod(const char*, char**);
int atoi(const char*);
char* getenv(const char*);
int __android_log_write(int, const char*, const char*);
struct timespec { long tv_sec; long tv_nsec; };
int clock_gettime(int, struct timespec*);
// One time type for the whole Android translation unit, declared once here: nanosleep takes the
// same struct clock_gettime fills, so os::sleep and the gfx frame sleep reach one declaration.
// There is no <time.h> on this branch and time_t does not exist, so a second struct timespec -
// or a second name for the same two longs - would be two types for one ABI.
int nanosleep(const struct timespec*, struct timespec*);
#define CLOCK_REALTIME 0
int _setjmp(void*);
void longjmp(void*, int) __attribute__((noreturn));
#define floor __builtin_floor
#define trunc __builtin_trunc
#define fabs __builtin_fabs
#define isfinite __builtin_isfinite
#define isinf __builtin_isinf
#define ceil __builtin_ceil
#define round __builtin_round
#define rint __builtin_rint
#define sqrt __builtin_sqrt
#define HUGE_VAL (__builtin_huge_val())
// fs::, net::, concurrent:: and the crypto entropy source: the same bionic functions the
// blocks below use on glibc hosts, declared by hand like the ones above. The struct
// layouts match bionic's public aarch64 headers (AOSP libc/include: bits/pthread_types.h,
// netdb.h, dirent.h, sys/stat.h) and the constants the Linux asm-generic UAPI, which every
// Android release shares. Nothing is approximated: the device's libc.so resolves every
// symbol at load time, and bionic's ABI for these types is stable.
typedef long ssize_t;
// The hand-declared block includes no headers, so off_t (used by pread below) does not exist
// here. bionic's off_t is 64-bit on every Android ABI (long on LP64, long long on ILP32), and
// long long is that same 64-bit value on both, so one typedef covers either ABI.
typedef long long off_t;
int* __errno(void);
#define errno (*__errno())
// The vendored HarfBuzz objects are built for aarch64-linux-musl (zig ships no bionic headers) and
// read errno through musl's __errno_location, which bionic does not export. Provide it here, on
// top of bionic's __errno, so the .so has no glibc/musl-only import left.
int* __errno_location(void) { return __errno(); }
#define EPERM 1
#define ENOENT 2
#define EINTR 4
#define EAGAIN 11
#define EACCES 13
#define EEXIST 17
#define ENOTDIR 20
#define EISDIR 21
#define EROFS 30
#define ENOTEMPTY 39
#define EINPROGRESS 115
char* strerror(int);
// stdio is only needed to read /dev/urandom, which every Android version has: that keeps
// the entropy floor below getrandom's API 28.
typedef void FILE;
FILE* fopen(const char*, const char*);
size_t fread(void*, size_t, size_t, FILE*);
int fclose(FILE*);
size_t fwrite(const void*, size_t, size_t, FILE*);
void* memchr(const void*, int, size_t);
char* strrchr(const char*, int);
// files (fs::). off_t is 64-bit on every supported Android ABI.
#define O_RDONLY 0
#define O_WRONLY 1
#define O_CREAT 64
#define O_TRUNC 512
#define O_APPEND 1024
#define O_NONBLOCK 2048
#define SEEK_END 2
int open(const char*, int, ...);
ssize_t read(int, void*, size_t);
ssize_t write(int, const void*, size_t);
int close(int);
long lseek(int, long, int);
// crash reporting (ruu_crash_install below): bionic keeps signal and raise in libc.so and
// dladdr in libdl.so. Dl_info is the same four fields on every libc. bionic exports no
// backtrace() at API 24 (the link with -Wl,--no-undefined says so), so the fault address and
// the stack come from the platform's own tombstone, which the wrapper reads back next launch.
typedef void (*ruu_sighandler)(int);
ruu_sighandler signal(int, ruu_sighandler);
int raise(int);
typedef struct { const char* dli_fname; void* dli_fbase; const char* dli_sname; void* dli_saddr; } ruu_dl_info;
int dladdr(const void*, ruu_dl_info*);
struct stat {
  // bionic's aarch64 __STAT64_BODY (libc/include/sys/stat.h), verified field for field:
  // 128 bytes, st_size at 48. The glibc layout (__st_ino first, no __pad1) does NOT apply.
  unsigned long long st_dev; unsigned long long st_ino; unsigned int st_mode;
  unsigned int st_nlink; unsigned int st_uid; unsigned int st_gid;
  unsigned long long st_rdev; unsigned long __pad1; long long st_size;
  int st_blksize; int __pad2; long st_blocks;
  struct timespec st_atim; struct timespec st_mtim; struct timespec st_ctim;
  unsigned int __unused4; unsigned int __unused5;
};
_Static_assert(sizeof(struct stat) == 128, "bionic aarch64 struct stat size");
_Static_assert(__builtin_offsetof(struct stat, st_size) == 48, "bionic st_size offset");
_Static_assert(__builtin_offsetof(struct stat, st_blksize) == 56, "bionic st_blksize offset");
_Static_assert(__builtin_offsetof(struct stat, st_blocks) == 64, "bionic st_blocks offset");
#define S_IFMT 0170000
#define S_IFDIR 0040000
#define S_IFREG 0100000
#define S_IFLNK 0120000
#define S_ISDIR(m) (((m) & S_IFMT) == S_IFDIR)
#define S_ISREG(m) (((m) & S_IFMT) == S_IFREG)
#define S_ISLNK(m) (((m) & S_IFMT) == S_IFLNK)
int stat(const char*, struct stat*);
int fstat(int, struct stat*);
int lstat(const char*, struct stat*);
typedef struct DIR DIR;
struct dirent { unsigned long long d_ino; long long d_off; unsigned short d_reclen; unsigned char d_type; char d_name[256]; };
_Static_assert(sizeof(struct dirent) == 280 && __builtin_offsetof(struct dirent, d_name) == 19, "bionic struct dirent layout");
DIR* opendir(const char*);
struct dirent* readdir(DIR*);
int closedir(DIR*);
int mkdir(const char*, unsigned int);
int unlink(const char*);
int rmdir(const char*);
int rename(const char*, const char*);
char* getcwd(char*, size_t);
char* realpath(const char*, char*);
// sockets (net::). The addrinfo field order is bionic's (ai_canonname before ai_addr);
// socklen_t is a 32-bit int there.
typedef int socklen_t;
#define AF_UNSPEC 0
#define AF_INET 2
#define SOCK_STREAM 1
#define SOL_SOCKET 1
#define SO_ERROR 4
// asm-generic numbering, which is what bionic uses for the 64-bit targets: SO_RCVTIMEO_OLD and
// SO_SNDTIMEO_OLD. struct timeval is declared here because this block has no system headers.
#define SO_RCVTIMEO 20
#define SO_SNDTIMEO 21
struct timeval { long tv_sec; long tv_usec; };
_Static_assert(sizeof(struct timeval) == 16, "bionic aarch64 struct timeval layout");
#define POLLIN 0x001
#define POLLOUT 0x004
#define MSG_NOSIGNAL 0x4000 // Linux UAPI: send() to a closed peer never raises SIGPIPE
struct sockaddr { unsigned short sa_family; char sa_data[14]; };
struct addrinfo { int ai_flags; int ai_family; int ai_socktype; int ai_protocol; socklen_t ai_addrlen; char* ai_canonname; struct sockaddr* ai_addr; struct addrinfo* ai_next; };
_Static_assert(sizeof(struct addrinfo) == 48 && __builtin_offsetof(struct addrinfo, ai_canonname) == 24 && __builtin_offsetof(struct addrinfo, ai_addr) == 32, "bionic struct addrinfo layout");
_Static_assert(sizeof(struct sockaddr) == 16, "bionic struct sockaddr layout");
int getaddrinfo(const char*, const char*, const struct addrinfo*, struct addrinfo**);
void freeaddrinfo(struct addrinfo*);
int socket(int, int, int);
int connect(int, const void*, socklen_t);
int getsockopt(int, int, int, void*, socklen_t*);
int setsockopt(int, int, int, const void*, socklen_t);
ssize_t send(int, const void*, size_t, int);
ssize_t recv(int, void*, size_t, int);
struct pollfd { int fd; short events; short revents; };
_Static_assert(sizeof(struct pollfd) == 8, "bionic struct pollfd layout");
int poll(struct pollfd*, unsigned long, int);
int fcntl(int, int, ...);
#define F_GETFL 3
#define F_SETFL 4
// bionic exports __cxa_atexit, not atexit: a plain atexit reference makes dlopen fail on
// the device with "cannot locate symbol atexit referenced by libprogram.so".
int __cxa_atexit(void (*)(void*), void*, void*);
// Exit-time cleanup for manual handles (sql::, img::, text::): armed lazily the first time a
// handle is opened, run by atexit. Defined after the handle tables below.
static void ruu_handles_cleanup(void);
static void net_close_all(void);
static int ruu_handles_armed = 0;
static void ruu_handles_cleanup_thunk(void* p) { (void)p; ruu_handles_cleanup(); }
static void ruu_handles_arm(void) { if (!ruu_handles_armed) { ruu_handles_armed = 1; __cxa_atexit(ruu_handles_cleanup_thunk, 0, 0); } }
// pthreads (concurrent::). The sizes are bionic LP64 (bits/pthread_types.h); pthread
// symbols live in libc.so on Android.
typedef long pthread_t;
typedef struct { unsigned int flags; void* stack_base; size_t stack_size; size_t guard_size; int sched_policy; int sched_priority; char __reserved[16]; } pthread_attr_t;
typedef struct { int __private[10]; } pthread_mutex_t;
typedef struct { int __private[12]; } pthread_cond_t;
_Static_assert(sizeof(pthread_attr_t) == 56 && sizeof(pthread_mutex_t) == 40 && sizeof(pthread_cond_t) == 48 && sizeof(pthread_t) == 8, "bionic LP64 pthread sizes");
int pthread_create(pthread_t*, const pthread_attr_t*, void* (*)(void*), void*);
int pthread_join(pthread_t, void**);
int pthread_attr_init(pthread_attr_t*);
int pthread_attr_destroy(pthread_attr_t*);
int pthread_attr_setstacksize(pthread_attr_t*, size_t);
int pthread_mutex_init(pthread_mutex_t*, const void*);
int pthread_mutex_destroy(pthread_mutex_t*);
int pthread_mutex_lock(pthread_mutex_t*);
int pthread_mutex_trylock(pthread_mutex_t*);
int pthread_mutex_unlock(pthread_mutex_t*);
int pthread_cond_init(pthread_cond_t*, const void*);
int pthread_cond_destroy(pthread_cond_t*);
int pthread_cond_wait(pthread_cond_t*, pthread_mutex_t*);
int pthread_cond_broadcast(pthread_cond_t*);
int pthread_cond_signal(pthread_cond_t*);
// Thread-local storage for the x86_64 Android build is emulated (see __emutls_get_address below),
// so the runtime needs the pthread key API to hold each thread's blocks.
typedef int pthread_key_t;
typedef int pthread_once_t;
#define PTHREAD_ONCE_INIT 0
int pthread_key_create(pthread_key_t*, void (*)(void*));
int pthread_setspecific(pthread_key_t, const void*);
void* pthread_getspecific(pthread_key_t);
int pthread_once(pthread_once_t*, void (*)(void));
int posix_memalign(void**, size_t, size_t);
#if defined(__x86_64__)
// ---- Emulated TLS, x86_64 Android only ----
// The x86_64 Android loader offers this library no dynamic-TLS path it can use. bionic exports
// __tls_get_addr only from API 29 (libc.map.txt: LIBC_Q, "__tls_get_addr; # arm riscv64 x86_64"),
// so a library built against API 24's contract cannot reference it; and bionic refuses initial-exec
// access to a symbol defined in a dlopen'd library outright - linker_relocate.cpp,
// R_GENERIC_TLS_TPREL: "TLS symbol ... in dlopened ... using IE access model", a load-time failure.
// arm64 gets TLSDESC relocations, which bionic does resolve for a dlopen'd module; x86_64 has no
// equivalent. Emulated TLS needs no loader support at all: clang lowers every __thread access to a
// call to __emutls_get_address, which is ordinary C, so the library loads and runs on every Android
// API level. The cost is one call per access, which is what arm64 pays for its TLS descriptor too.
//
// The ABI is clang's, not ours: each __thread variable gets a 32-byte control ({size, align,
// index, template}) and clang calls __emutls_get_address(&control). Index 0 means "not registered";
// each thread keeps its blocks in a growable array under one pthread key, and a block is allocated
// from the template the first time that thread touches the variable.
typedef struct { size_t size; size_t align; uintptr_t index; void* templ; } ruu_emutls_control;
typedef struct { size_t n; void** slot; } ruu_emutls_array;
static pthread_mutex_t ruu_emutls_lock = { { 0 } };
static pthread_key_t ruu_emutls_key;
static pthread_once_t ruu_emutls_once = PTHREAD_ONCE_INIT;
static size_t ruu_emutls_next;
static void ruu_emutls_destroy(void* p) {
  ruu_emutls_array* a = (ruu_emutls_array*)p;
  if (!a) return;
  for (size_t i = 0; i < a->n; i++) free(a->slot[i]);
  free(a->slot);
  free(a);
}
static void ruu_emutls_init(void) { pthread_key_create(&ruu_emutls_key, ruu_emutls_destroy); }
void* __emutls_get_address(ruu_emutls_control* c) {
  pthread_once(&ruu_emutls_once, ruu_emutls_init);
  if (!c->index) {
    pthread_mutex_lock(&ruu_emutls_lock);
    if (!c->index) c->index = ++ruu_emutls_next;
    pthread_mutex_unlock(&ruu_emutls_lock);
  }
  const size_t idx = (size_t)c->index;
  ruu_emutls_array* a = (ruu_emutls_array*)pthread_getspecific(ruu_emutls_key);
  if (!a || a->n < idx) {
    const size_t have = a ? a->n : 0;
    const size_t want = idx * 2;
    void** slot = (void**)realloc(a ? a->slot : 0, want * sizeof(void*));
    if (!slot) return 0;
    for (size_t i = have; i < want; i++) slot[i] = 0;
    if (a) { a->slot = slot; a->n = want; }
    else {
      a = (ruu_emutls_array*)malloc(sizeof(ruu_emutls_array));
      if (!a) return 0;
      a->n = want; a->slot = slot;
      pthread_setspecific(ruu_emutls_key, a);
    }
  }
  if (!a->slot[idx - 1]) {
    const size_t sz = c->size ? c->size : 1;
    void* p;
    if (c->align > 16) { if (posix_memalign(&p, c->align, sz) != 0) return 0; }
    else { p = malloc(sz); if (!p) return 0; }
    if (c->templ) memcpy(p, c->templ, c->size); else memset(p, 0, c->size);
    a->slot[idx - 1] = p;
  }
  return a->slot[idx - 1];
}
#endif
// setjmp for the worker trampolines: oversized buffer, same trick as ruu_jb below, and
// bionic's setjmp is _setjmp under the hood.
typedef long ruu_jmpbuf_t[64]; // 512 bytes, safely over bionic aarch64's jmp_buf (long[32] = 256)
_Static_assert(sizeof(ruu_jmpbuf_t) >= 256, "jmp_buf storage must cover bionic's");
#define jmp_buf ruu_jmpbuf_t
#define setjmp(b) _setjmp(b)
int strncasecmp(const char*, const char*, size_t);
// dlopen (ffi::). bionic keeps the three in libc.so and the flags are these values.
#define RTLD_NOW 2
#define RTLD_LOCAL 0
void* dlopen(const char*, int);
void* dlsym(void*, const char*);
int dlclose(void*);
char* dlerror(void);
#else
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
// Exit-time cleanup for manual handles (sql::, img::, text::): armed lazily the first time a
// handle is opened, run by atexit. Defined after the handle tables below.
static void ruu_handles_cleanup(void);
#if !defined(__wasi__)
static void net_close_all(void);
#endif
static int ruu_handles_armed = 0;
static void ruu_handles_arm(void) { if (!ruu_handles_armed) { ruu_handles_armed = 1; atexit(ruu_handles_cleanup); } }
#if defined(_WIN32)
#include <locale.h>
#include <winsock2.h> // before windows.h, or winsock2.h warns
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h> // BCryptGenRandom, the crypto::random_* source on Windows
#include <io.h>
#include <direct.h>
#include <fcntl.h>
#include <process.h> // _spawnvp / _cwait: process::run / process::spawn
#include <sys/stat.h>
#include <dirent.h>
#define flockfile _lock_file     // mingw-w64's spelling
#define funlockfile _unlock_file
#endif
#if !defined(RUU_ANDROID) && !defined(__wasi__)
#include <errno.h>
#include <signal.h>
#include <unistd.h>
#if !defined(_WIN32)
#include <spawn.h>      // posix_spawnp: process::run / process::spawn
#include <sys/wait.h>   // waitpid and the exit-status macros
#include <dlfcn.h>      // dlopen/dlsym/dlclose: the ffi:: natives
#endif
// A reader that closes the pipe early (for example piped into head) is a normal stop, like on the other
// backends: SIGPIPE is ignored (see ruu_rt_set_args), and the first write to a closed stdout
// ends the program with 128+SIGPIPE, silently, which is what a native program's SIGPIPE death
// looks like to a shell. A closed stderr is not the program's output and is ignored.
static void ruu_pipe_check(void) {
  if (ferror(stdout) && errno == EPIPE) _exit(141);
}
#else
static void ruu_pipe_check(void) {}
#endif
#endif

// Native threads (concurrent::spawn_int64) exist where pthreads do: every native target,
// including Windows (mingw-w64 winpthreads) and Android (bionic). RUU_TLS marks the
// per-thread runtime state; both toolchains lower __thread through emutls.
#if !defined(__wasm__)
#define RUU_THREADS 1
#define RUU_TLS __thread
#else
#define RUU_TLS
#endif

// Generated code allocates through this wrapper, never malloc directly: the IR
// signature must match on every target, and wasm32 libc malloc takes a 32-bit size.
static void* ruu_xmalloc(size_t n);
void* ruu_rt_alloc(int64_t n) { return ruu_xmalloc((size_t)n); }

#ifdef RUU_THREADS
static void ruu_worker_fail(const char* msg);
static int ruu_in_worker(void);
static int ruu_in_lock(void);
static void ruu_lock_fail(const char* kind, const char* msg);
#endif
#if defined(RUU_ANDROID)
// ---- crash reporting ----
// A phone has no logcat and no core dump for the person holding it, and a native fault takes
// the whole app down with no Java trace. Two things leave evidence for the next launch:
// breadcrumbs (ruu_step appends a line to <GFX_DIR>/steps.txt on cold paths only) and a signal
// handler that writes <GFX_DIR>/crash.txt with the signal, the module base and a backtrace of
// module-relative addresses, then re-raises so the platform still records its own tombstone.
#define RUU_STEP_SLOTS 14
static const char* ruu_steps[RUU_STEP_SLOTS];
static volatile int ruu_step_n = 0;
static char ruu_crash_path[256];
static int ruu_crash_armed = 0;
static unsigned long ruu_mod_base = 0;

static size_t ruu_slen(const char* s) { size_t n = 0; while (s && s[n]) n++; return n; }
static void ruu_fd_put(int fd, const char* s) { if (fd >= 0 && s) write(fd, s, ruu_slen(s)); }
static void ruu_fd_hex(int fd, unsigned long v) {
  char b[19];
  int i = 18;
  b[18] = 0;
  if (!v) { write(fd, "0x0", 3); return; }
  while (v && i > 2) { int d = (int)(v & 15); b[--i] = (char)(d < 10 ? '0' + d : 'a' + d - 10); v >>= 4; }
  b[--i] = 'x';
  b[--i] = '0';
  write(fd, b + i, (size_t)(18 - i));
}
static void ruu_fd_dec(int fd, long v) {
  char b[24];
  int i = 23;
  b[23] = 0;
  if (v == 0) { write(fd, "0", 1); return; }
  if (v < 0) { write(fd, "-", 1); v = -v; }
  while (v > 0 && i > 0) { b[--i] = (char)('0' + (int)(v % 10)); v /= 10; }
  write(fd, b + i, (size_t)(23 - i));
}
void ruu_step(const char* msg) {
  int n = ruu_step_n;
  if (n < RUU_STEP_SLOTS) { ruu_steps[n] = msg; ruu_step_n = n + 1; }
#ifdef RUU_ANDROID
  // steps.txt needs run-as, which needs a debuggable package; logcat does not. A breadcrumb
  // that cannot be read is not a breadcrumb.
  __android_log_write(4, "ruu", msg);
#endif
  const char* d = getenv("GFX_DIR");
  if (!d) return;
  char p[320];
  snprintf(p, sizeof p, "%s/steps.txt", d);
  int fd = open(p, O_WRONLY | O_CREAT | O_APPEND, 0600);
  if (fd < 0) return;
  ruu_fd_put(fd, msg);
  ruu_fd_put(fd, "\n");
  close(fd);
}
static void ruu_crash_handler(int sig) {
  int fd = -1;
  if (ruu_crash_path[0]) fd = open(ruu_crash_path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (fd >= 0) {
    ruu_fd_put(fd, "signal ");
    ruu_fd_dec(fd, (long)sig);
    ruu_fd_put(fd, " base ");
    ruu_fd_hex(fd, ruu_mod_base);
    ruu_fd_put(fd, "\nsteps:");
    int n = ruu_step_n;
    if (n > RUU_STEP_SLOTS) n = RUU_STEP_SLOTS;
    for (int i = 0; i < n; i++) { ruu_fd_put(fd, " | "); ruu_fd_put(fd, ruu_steps[i] ? ruu_steps[i] : "?"); }
    ruu_fd_put(fd, "\n");
    close(fd);
  }
  signal(sig, 0);
  raise(sig);
}
static void ruu_crash_install(void) {
  if (ruu_crash_armed) return;
  ruu_crash_armed = 1;
  const char* d = getenv("GFX_DIR");
  if (d) snprintf(ruu_crash_path, sizeof ruu_crash_path, "%s/crash.txt", d);
  ruu_dl_info di;
  if (dladdr((void*)&ruu_crash_install, &di) && di.dli_fbase) ruu_mod_base = (unsigned long)di.dli_fbase;
  signal(11, ruu_crash_handler); // SIGSEGV
  signal(7, ruu_crash_handler);  // SIGBUS
  signal(4, ruu_crash_handler);  // SIGILL
  signal(8, ruu_crash_handler);  // SIGFPE
  signal(6, ruu_crash_handler);  // SIGABRT
  ruu_step("native: crash handler armed");
}
__attribute__((constructor)) static void ruu_crash_ctor(void) { ruu_crash_install(); }

// A library must not take its host process down. A trap logs the same message the other
// targets print on stderr (to logcat, tag "ruu", priority ERROR) and unwinds to ruu_run,
// which returns 1; the entry point returns 0 on a clean finish.
static long ruu_jb[64]; // larger than bionic's jmp_buf on every Android ABI
static int ruu_jb_armed = 0;
void ruu_rt_trap(const char* file, int32_t line, int32_t col, const char* kind, const char* msg) {
  char buf[640];
  snprintf(buf, sizeof buf, "%s:%d:%d: runtime error [%s] %s", file, (int)line, (int)col, kind, msg);
  __android_log_write(6, "ruu", buf);
  ruu_step("run: trap");
  // A phone has no logcat for the person holding it: put the same line where the wrapper can
  // show it. GFX_DIR is the app's own directory, set by the wrapper before the first call.
  {
    const char* d = getenv("GFX_DIR");
    if (d) {
      char p[512];
      snprintf(p, sizeof p, "%s/trap.txt", d);
      void* f = fopen(p, "w");
      if (f) { fwrite(buf, 1, strlen(buf), f); fclose(f); }
    }
  }
#ifdef RUU_THREADS
  if (ruu_in_lock()) ruu_lock_fail(kind, msg); // same thread: a worker's trap is reported at its join
  if (ruu_in_worker()) ruu_worker_fail(msg);
#endif
  if (ruu_jb_armed) longjmp(ruu_jb, 1);
  __builtin_trap();
}
extern int main(int, char**);
// Weak: the definition lives in the gfx block below, which is only compiled when the program
// uses the graphics engine. A program without gfx (a plain JNI app, a cross-compiled one) then
// links with the symbol unresolved instead of failing on an undefined-symbol error.
void ruu_gfx_auto_present(void) __attribute__((weak));
#if defined(RUU_ANDROID)
// The wrapper's Java side sets GFX_DIR with android.system.Os.setenv, which is a hidden API:
// modern Android blocks the call, the wrapper's catch swallows the exception, and the program
// then cannot find the wrapper's directory at all - channel:: reports "GFX_DIR is not set", and
// every demo that writes a status file has to guess a path. Set it here instead. The process
// name in /proc/self/cmdline is the package name, and the wrapper's files directory is
// /data/data/<package>/files. Native setenv is not restricted, and an already-set GFX_DIR wins.
extern int setenv(const char* name, const char* value, int overwrite);
extern int chdir(const char* path);
// An Android app's working directory is "/", so a relative path in fs:: or sql:: would
// silently become "/<name>" and fail with EACCES/CANTOPEN. The files directory is the one
// writable place the app already owns, so make it the working directory too: relative paths
// then do what the same program does on the host.
static void ruu_android_chdir_files(const char* dir) {
  if (chdir(dir) == 0) ruu_step("env: cwd is the files dir"); else ruu_step("env: chdir to files dir failed");
}
static void ruu_android_set_gfx_dir(void) {
  const char* cur = getenv("GFX_DIR");
  if (cur && *cur) { ruu_step("env: GFX_DIR already set"); ruu_android_chdir_files(cur); return; }
  char buf[256];
  FILE* f = fopen("/proc/self/cmdline", "rb");
  if (!f) return;
  size_t n = fread(buf, 1, sizeof buf - 1, f);
  fclose(f);
  if (!n) return;
  buf[n] = 0;
  size_t len = strlen(buf);
  if (len == 0 || len > 200) return;
  for (size_t i = 0; i < len; i++) {
    char c = buf[i];
    int ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_';
    if (!ok) return; // not a package name: leave GFX_DIR alone rather than point it at a guess
  }
  char dir[320];
  snprintf(dir, sizeof dir, "/data/data/%s/files", buf);
  setenv("GFX_DIR", dir, 1);
  ruu_step("env: GFX_DIR from cmdline");
  ruu_android_chdir_files(dir);
}
#endif
int ruu_run(void) {
#if defined(RUU_ANDROID)
  ruu_android_set_gfx_dir();
#endif
  if (_setjmp(ruu_jb)) { ruu_jb_armed = 0; return 1; }
  ruu_jb_armed = 1;
  ruu_step("run: main entered");
  main(0, 0);
  ruu_jb_armed = 0;
  ruu_step("run: main returned");
  if (ruu_gfx_auto_present) ruu_gfx_auto_present(); // no-op unless the program drew but never presented
  return 0;
}
#else
void ruu_rt_trap(const char* file, int32_t line, int32_t col, const char* kind, const char* msg) {
#ifdef RUU_THREADS
  if (ruu_in_lock()) ruu_lock_fail(kind, msg); // a trap in a mutex_update callback poisons the mutex and re-traps there
  if (ruu_in_worker()) ruu_worker_fail(msg); // a worker's trap is reported at its join, not printed here
#endif
  fflush(stdout);
  fprintf(stderr, "%s:%d:%d: runtime error [%s] %s\n", file, (int)line, (int)col, kind, msg);
  exit(1);
}
#endif

// A failed allocation is a trap, never a null pointer a later store dereferences. Every
// malloc and realloc below this point (the runtime's own, including json and the crypto code)
// goes through these two.
#ifdef __wasm__
// The wasm heap. wasi-libc's malloc asks the engine for one 64 KiB page at a time and never
// uses the free memory that is already there, and every memory.grow makes V8 run a full
// garbage collection ("external memory pressure"): a program that allocates 100 MB paid
// hundreds of collections. This allocator carves the memory above __heap_base first, then
// grows by large steps (at least 64 MiB, doubling), so there are few grows. Blocks have a
// 16 byte header (the size class), sit on 16 byte boundaries, and go back to a per-class free
// list. A pointer that was not made here (libc's own) is handed back to libc.
extern unsigned char __heap_base;
#define RUU_HDR 16
#define RUU_SMALL_CLASSES 33
#define RUU_NCLASSES 72
#define RUU_MAX_REGIONS 64
static unsigned char* ruu_cur = 0;
static unsigned char* ruu_end = 0;
static unsigned char* ruu_reg_lo[RUU_MAX_REGIONS];
static unsigned char* ruu_reg_hi[RUU_MAX_REGIONS];
static int ruu_nreg = 0;
static void* ruu_free_list[RUU_NCLASSES];
static size_t ruu_grow_step = 67108864;
static size_t ruu_taken = 0; // bytes ever carved from the heap (blocks reused from a free list do not count)
#if defined(RUU_WASM_GC)
// Header word at +12: LIVE for a block in use, FREE on a free list. The collector walks the heap by
// these headers and traps on any other value, so a stray write into a header is loud, not silent.
#define RUU_ST_LIVE 0x4C495645u
#define RUU_ST_FREE 0x46524545u
#define RUU_ST_MARK 0x4D41524Bu
#define RUU_SETST(h, s) (*(uint32_t*)((unsigned char*)(h) + 12) = (s))
#define RUU_GETST(h) (*(uint32_t*)((unsigned char*)(h) + 12))
static size_t ruu_gc_pressure_bytes = 0; // bytes handed out since the last collection
#define RUU_NOTE_ALLOC(n) (ruu_gc_pressure_bytes += (n))
#else
#define RUU_SETST(h, s) ((void)0)
#define RUU_NOTE_ALLOC(n) ((void)0)
#endif
// For hosts and tests: how much the heap has ever carved (a flat number across repeated work means no leak).
long ruu_rt_heap_taken(void) { return (long)ruu_taken; }
static int ruu_class_of(size_t n, size_t* cap) {
  if (n <= 512) { size_t c = (n + 15) / 16; *cap = c * 16; return (int)c; }
  size_t cs = 1024; int k = RUU_SMALL_CLASSES;
  while (cs < n) { cs <<= 1; k++; }
  *cap = cs;
  return k;
}
static void ruu_add_region(unsigned char* lo, unsigned char* hi) {
  // A region that is not recorded would make ruu_owns false for its blocks, and ruu_xfree would hand them to libc.
  if (ruu_nreg >= RUU_MAX_REGIONS) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  ruu_reg_lo[ruu_nreg] = lo; ruu_reg_hi[ruu_nreg] = hi; ruu_nreg++;
}
static int ruu_owns(void* p) {
  unsigned char* q = (unsigned char*)p;
  for (int i = 0; i < ruu_nreg; i++) if (q >= ruu_reg_lo[i] && q < ruu_reg_hi[i]) return 1;
  return 0;
}
static void* ruu_xmalloc(size_t n);
static void* ruu_wasm_take(size_t total) {
  if (!ruu_cur) {
    ruu_cur = (unsigned char*)(((size_t)&__heap_base + 15) & ~(size_t)15);
    ruu_end = (unsigned char*)((size_t)__builtin_wasm_memory_size(0) * 65536);
    ruu_add_region(ruu_cur, ruu_end);
  }
  if ((size_t)(ruu_end - ruu_cur) < total) {
    size_t step = ruu_grow_step;
    if (step < total + 65536) step = (total + 65536 + 65535) & ~(size_t)65535;
    size_t pages = step / 65536;
    long old = (long)__builtin_wasm_memory_grow(0, pages);
    if (old < 0) return 0;
    unsigned char* lo = (unsigned char*)((size_t)old * 65536);
    ruu_cur = lo;
    ruu_end = lo + pages * 65536;
    ruu_add_region(lo, ruu_end);
    if (ruu_grow_step < 536870912) ruu_grow_step *= 2;
  }
  unsigned char* r = ruu_cur;
  ruu_cur += total;
  ruu_taken += total;
  return r;
}
static void* ruu_xmalloc(size_t n) {
  size_t cap;
  if (n > 2147483648u) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  int k = ruu_class_of(n ? n : 1, &cap);
  void* b = ruu_free_list[k];
  // A reused block is zeroed, as fresh memory is: programs must not see a previous owner's bytes.
  if (b) { ruu_free_list[k] = *(void**)b; memset(b, 0, cap); RUU_SETST((unsigned char*)b - RUU_HDR, RUU_ST_LIVE); RUU_NOTE_ALLOC(cap); return b; }
  unsigned char* h = (unsigned char*)ruu_wasm_take(cap + RUU_HDR);
  if (!h) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  *(size_t*)h = cap;
  *(int*)(h + 8) = k;
  RUU_SETST(h, RUU_ST_LIVE);
  RUU_NOTE_ALLOC(cap);
  return h + RUU_HDR;
}
static void ruu_xfree(void* p) {
  if (!p) return;
  if (!ruu_owns(p)) { free(p); return; }
  unsigned char* h = (unsigned char*)p - RUU_HDR;
  int k = *(int*)(h + 8);
  *(void**)p = ruu_free_list[k];
  ruu_free_list[k] = p;
  RUU_SETST(h, RUU_ST_FREE);
}
static void* ruu_xrealloc(void* q, size_t n) {
  if (!q) return ruu_xmalloc(n);
  if (!ruu_owns(q)) {
    void* p = realloc(q, n ? n : 1);
    if (!p) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
    return p;
  }
  size_t cap = *(size_t*)((unsigned char*)q - RUU_HDR);
  if (n <= cap) return q;
  void* p = ruu_xmalloc(n);
  memcpy(p, q, cap);
  ruu_xfree(q);
  return p;
}
#if defined(RUU_WASM_GC)
// ---- conservative collector (wasm page builds only; off unless built with RUU_WASM_GC) ----
// Runs only when the host calls ruu_gc from a JS macrotask, i.e. with no wasm frame live. It marks
// from the static data, plus the roots the host passes (callback envs it still holds, interned
// strings), treating every 4-byte aligned word as a possible pointer. Anything that looks like a
// pointer into a block (or just before / just after one) keeps that block. Unmarked blocks are
// released with ruu_xfree. Doubt means leak.
#ifndef RUU_WASM_INITIAL_MEM
#define RUU_WASM_INITIAL_MEM 536870912u
#endif
extern unsigned char __global_base, __data_end, __stack_low, __stack_high;
static int ruu_gc_depth = 0;     // wasm entry points currently on the stack (ruu_main, callbacks)
static int ruu_gc_dead = 0;      // set when the collector found a reason never to run again
static uint32_t* ruu_gc_idx = 0; // header address of every block, ascending
static size_t ruu_gc_n = 0;
static uint32_t* ruu_gc_stk = 0;
static size_t ruu_gc_sp = 0;
static uint32_t ruu_gc_lo = 0, ruu_gc_hi = 0;
#ifdef RUU_WASM_GC_TEST
static int ruu_gc_test_mode = 0; // bit 0: skip the static scan; bit 1: honour exact block bases only
__attribute__((export_name("ruu_gc_test"))) void ruu_gc_test(int m) { ruu_gc_test_mode = m; }
#define RUU_GCT(b) (ruu_gc_test_mode & (b))
#else
#define RUU_GCT(b) 0
#endif
__attribute__((export_name("ruu_gc_enter"))) void ruu_gc_enter(void) { ruu_gc_depth++; }
__attribute__((export_name("ruu_gc_leave"))) void ruu_gc_leave(void) { ruu_gc_depth--; }
__attribute__((export_name("ruu_gc_pressure"))) uint32_t ruu_gc_pressure(void) { return (uint32_t)ruu_gc_pressure_bytes; }
static void ruu_gc_bad(const char* why) { ruu_rt_trap("<runtime>", 0, 0, "gc", why); }
// Counts the blocks (fill = 0) or records their header addresses (fill = 1), validating every header.
static size_t ruu_gc_walk(int fill) {
  size_t n = 0;
  for (int r = 0; r < ruu_nreg; r++) {
    unsigned char* p = ruu_reg_lo[r];
    unsigned char* hi = ruu_reg_hi[r];
    unsigned char* lim = hi;
    int last = (r == ruu_nreg - 1);
    if (last) { if (ruu_cur < p || ruu_cur > hi) ruu_gc_bad("heap cursor is outside its region"); lim = ruu_cur; }
    while (p + RUU_HDR <= lim) {
      size_t cap = *(size_t*)p;
      if (cap == 0) { if (last) ruu_gc_bad("zero-size block in the carved heap"); break; }
      size_t c2 = 0;
      int k = *(int*)(p + 8);
      if (cap < 16 || (cap & 15) || cap > (size_t)(hi - p) - RUU_HDR || ruu_class_of(cap, &c2) != k || c2 != cap) ruu_gc_bad("block header is not valid");
      uint32_t st = RUU_GETST(p);
      if (st != RUU_ST_LIVE && st != RUU_ST_FREE) ruu_gc_bad("block state word is not valid");
      if (fill) ruu_gc_idx[n] = (uint32_t)(size_t)p;
      n++;
      p += RUU_HDR + cap;
    }
    if (last && p != lim) ruu_gc_bad("heap walk did not end at the cursor");
  }
  return n;
}
static void ruu_gc_mark_block(size_t i) {
  unsigned char* h = (unsigned char*)(size_t)ruu_gc_idx[i];
  if (RUU_GETST(h) != RUU_ST_LIVE) return; // already marked, or free (a stale pointer to a freed block)
  RUU_SETST(h, RUU_ST_MARK);
  ruu_gc_stk[ruu_gc_sp++] = (uint32_t)i;
}
// The work arrays list every block, so scanning either one would keep the whole heap. Pin them
// without pushing them; the sweep turns MARK back into LIVE, and they are freed below.
static void ruu_gc_pin_block(void* q) {
  unsigned char* h = (unsigned char*)q - RUU_HDR;
  if (RUU_GETST(h) != RUU_ST_LIVE) ruu_gc_bad("collector work block is not live");
  RUU_SETST(h, RUU_ST_MARK);
}
static void ruu_gc_mark_word(uint32_t w) {
  if (w < ruu_gc_lo || w > ruu_gc_hi) return;
  size_t lo = 0, hi = ruu_gc_n;
  while (lo < hi) { size_t mid = (lo + hi) / 2; if (ruu_gc_idx[mid] <= w) lo = mid + 1; else hi = mid; }
  if (lo == 0) return;
  size_t i = lo - 1;
  uint32_t h = ruu_gc_idx[i];
  uint32_t d = h + RUU_HDR;
  size_t cap = *(size_t*)(size_t)h;
  if (RUU_GCT(2)) { if (w == d) ruu_gc_mark_block(i); return; }
  if (w >= d && w <= d + cap) { ruu_gc_mark_block(i); return; } // inside the block, or one past its end
  // In this block's header: either an end pointer of the block before, or a pointer below the data.
  // A word in a gap between regions is not a header and marks nothing.
  if (w < d) { ruu_gc_mark_block(i); if (i > 0) ruu_gc_mark_block(i - 1); }
}
static void ruu_gc_scan_range(const unsigned char* a, const unsigned char* b) {
  a = (const unsigned char*)(((size_t)a + 3) & ~(size_t)3);
  for (; a + 4 <= b; a += 4) ruu_gc_mark_word(*(const uint32_t*)a);
}
// Returns the bytes released, -1 when a wasm frame is live, -2 when the collector will not run.
__attribute__((export_name("ruu_gc"))) int32_t ruu_gc(const uint32_t* roots, int32_t nroots) {
  if (ruu_gc_dead) return -2;
  if (ruu_gc_depth != 0) return -1;
  if (ruu_nreg == 0) return 0;
  // Region 0 must be exactly the module's initial memory above __heap_base. libc can only add pages above
  // it (memory.grow), so no libc block can sit inside a region we walk. Anything else: never run.
  if (ruu_reg_hi[0] != (unsigned char*)(size_t)RUU_WASM_INITIAL_MEM) { ruu_gc_dead = 1; return -2; }
  if (ruu_nreg >= RUU_MAX_REGIONS) { ruu_gc_dead = 1; return -2; }
  size_t n0 = ruu_gc_walk(0);
  ruu_gc_idx = (uint32_t*)ruu_xmalloc((n0 + 16) * 4);
  ruu_gc_stk = (uint32_t*)ruu_xmalloc((n0 + 16) * 4);
  ruu_gc_n = ruu_gc_walk(1);
  ruu_gc_sp = 0;
  // The two work arrays were carved after the count, so they are in the index; keep them out of the sweep.
  ruu_gc_lo = (uint32_t)(size_t)ruu_reg_lo[0];
  ruu_gc_hi = (uint32_t)(size_t)ruu_reg_hi[ruu_nreg - 1];
  { unsigned char* hi_ = (unsigned char*)(size_t)ruu_gc_idx[ruu_gc_n - 1]; ruu_gc_hi = (uint32_t)(size_t)(hi_ + RUU_HDR + *(size_t*)hi_); }
  ruu_gc_pin_block(ruu_gc_idx);
  ruu_gc_pin_block(ruu_gc_stk);
  for (int32_t i = 0; i < nroots; i++) ruu_gc_mark_word(roots[i]);
  if (!RUU_GCT(1)) {
    const unsigned char* g0 = &__global_base; const unsigned char* g1 = &__data_end;
    const unsigned char* s0 = &__stack_low; const unsigned char* s1 = &__stack_high;
    if (s1 > g0 && s0 < g1) { // the shadow stack sits inside [__global_base, __data_end): scan around it
      if (s0 > g0) ruu_gc_scan_range(g0, s0);
      if (s1 < g1) ruu_gc_scan_range(s1, g1);
    } else ruu_gc_scan_range(g0, g1);
  }
  while (ruu_gc_sp) {
    size_t i = ruu_gc_stk[--ruu_gc_sp];
    unsigned char* h = (unsigned char*)(size_t)ruu_gc_idx[i];
    size_t cap = *(size_t*)h;
    const unsigned char* d = h + RUU_HDR;
    ruu_gc_scan_range(d, d + cap);
  }
  size_t freed = 0;
  uint32_t* idx = ruu_gc_idx; uint32_t* stk = ruu_gc_stk; size_t n = ruu_gc_n;
  for (size_t i = 0; i < n; i++) {
    unsigned char* h = (unsigned char*)(size_t)idx[i];
    uint32_t st = RUU_GETST(h);
    if (st == RUU_ST_MARK) RUU_SETST(h, RUU_ST_LIVE);
    else if (st == RUU_ST_LIVE) { freed += *(size_t*)h; ruu_xfree(h + RUU_HDR); }
  }
  ruu_gc_idx = 0; ruu_gc_stk = 0; ruu_gc_n = 0;
  ruu_xfree(idx);
  ruu_xfree(stk);
  ruu_gc_pressure_bytes = 0;
  return (int32_t)freed;
}
#endif
#define free ruu_xfree
#else
static void* ruu_xmalloc(size_t n) {
  void* p = malloc(n ? n : 1);
  if (!p) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  return p;
}
static void* ruu_xrealloc(void* q, size_t n) {
  void* p = realloc(q, n ? n : 1);
  if (!p) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  return p;
}
#endif
#define malloc ruu_xmalloc
#define realloc ruu_xrealloc

// ---- type names ----

static int ty_bits(const char* ty) {
  const char* p = ty;
  while (*p && (*p < '0' || *p > '9')) p++;
  return atoi(p);
}

static int ty_signed(const char* ty) { return ty[0] != 'u'; }

// A 128-bit value as decimal text, so an overflow message names the value the way the
// interpreter's BigInt formatting would.
static void u128_dec(unsigned __int128 v, char* out) {
  char tmp[48];
  int n = 0;
  if (v == 0) { out[0] = '0'; out[1] = 0; return; }
  while (v) { tmp[n++] = (char)('0' + (int)(v % 10)); v /= 10; }
  int i = 0;
  while (n) out[i++] = tmp[--n];
  out[i] = 0;
}

static void i128_dec(__int128 v, char* out) {
  if (v < 0) { out[0] = '-'; u128_dec((unsigned __int128)(-(v + 1)) + 1, out + 1); }
  else u128_dec((unsigned __int128)v, out);
}

// A result that does not fit the type is a trap, never a wrap.
static int64_t fit_signed(__int128 v, const char* ty, const char* file, int32_t line, int32_t col) {
  int bits = ty_bits(ty);
  __int128 mn = -((__int128)1 << (bits - 1));
  __int128 mx = ((__int128)1 << (bits - 1)) - 1;
  if (v < mn || v > mx) {
    char num[56], msg[192];
    i128_dec(v, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return (int64_t)v;
}

static int64_t fit_unsigned(unsigned __int128 v, const char* ty, const char* file, int32_t line, int32_t col) {
  int bits = ty_bits(ty);
  unsigned __int128 mx = (((unsigned __int128)1) << bits) - 1;
  if (v > mx) {
    char num[56], msg[192];
    u128_dec(v, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return (int64_t)(uint64_t)v;
}

// The mathematical value of an unsigned add/sub/negation fits a signed 128: a sum is at
// most 2^65-2 and a difference at least -(2^64-1). Going through here keeps an
// underflow's message honest: -12, not the wrapped pattern 2^128-12.
static int64_t fit_unsigned_math(__int128 v, const char* ty, const char* file, int32_t line, int32_t col) {
  if (v < 0) {
    char num[56], msg[192];
    i128_dec(v, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return fit_unsigned((unsigned __int128)v, ty, file, line, col);
}

// Widen the stored 64-bit pattern to the mathematical value its Ruu type names.
static __int128 sval(int64_t bits64, const char* ty) {
  return ty_signed(ty) ? (__int128)bits64 : (__int128)(uint64_t)bits64;
}

int64_t ruu_rt_fit(int64_t v, const char* ty, const char* file, int32_t line, int32_t col) {
  if (ty_signed(ty)) return fit_signed((__int128)v, ty, file, line, col);
  return fit_unsigned((unsigned __int128)(uint64_t)v, ty, file, line, col);
}

// Unary minus: the negation can overflow (int64 min), so it goes through fit.
int64_t ruu_rt_neg(int64_t a, const char* ty, const char* file, int32_t line, int32_t col) {
  if (ty_signed(ty)) return fit_signed(-(__int128)a, ty, file, line, col);
  return fit_unsigned_math(-(__int128)(uint64_t)a, ty, file, line, col);
}

// A cast keeps the source's mathematical value and fits it into the target type.
int64_t ruu_rt_cast(int64_t v, const char* from, const char* to, const char* file, int32_t line, int32_t col) {
  __int128 x = sval(v, from);
  if (ty_signed(to)) return fit_signed(x, to, file, line, col);
  // A negative value is reported as the number the program wrote. Widening it to unsigned
  // first printed 2^128-5, a number nobody typed and the interpreter never shows.
  if (x < 0) {
    char msg[192];
    snprintf(msg, sizeof msg, "integer overflow: %lld does not fit in %s", (long long)x, to);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return fit_unsigned((unsigned __int128)x, to, file, line, col);
}

// ---- 128-bit integers ----
// The interpreter computes every integer op in arbitrary precision and names the exact
// mathematical value when it does not fit; the compiled 128-bit path does the same with
// just enough 256-bit arithmetic to print that value.
typedef struct { uint64_t w[4]; } u256;

static char* dup_range(const char* s, size_t n);

static u256 u256_from_u128(unsigned __int128 v) {
  u256 r = {{ (uint64_t)v, (uint64_t)(v >> 64), 0, 0 }};
  return r;
}
static unsigned __int128 u256_lo128(u256 v) { return (unsigned __int128)v.w[0] | ((unsigned __int128)v.w[1] << 64); }
static int u256_is_zero(u256 v) { return !(v.w[0] | v.w[1] | v.w[2] | v.w[3]); }
static int u256_gt(u256 x, u256 y) {
  for (int i = 3; i >= 0; i--) if (x.w[i] != y.w[i]) return x.w[i] > y.w[i];
  return 0;
}
static u256 u256_add(u256 x, u256 y) {
  u256 r;
  uint64_t c = 0;
  for (int i = 0; i < 4; i++) {
    uint64_t s1 = x.w[i] + y.w[i];
    uint64_t c1 = s1 < x.w[i];
    uint64_t s = s1 + c;
    r.w[i] = s;
    c = c1 | (s < s1);
  }
  return r;
}
static u256 u256_neg(u256 x) {
  u256 t, one = {{1, 0, 0, 0}};
  for (int i = 0; i < 4; i++) t.w[i] = ~x.w[i];
  return u256_add(t, one);
}
static u256 u256_mul128(unsigned __int128 x, unsigned __int128 y) {
  uint64_t x0 = (uint64_t)x, x1 = (uint64_t)(x >> 64);
  uint64_t y0 = (uint64_t)y, y1 = (uint64_t)(y >> 64);
  unsigned __int128 p0 = (unsigned __int128)x0 * y0;
  unsigned __int128 p1 = (unsigned __int128)x0 * y1;
  unsigned __int128 p2 = (unsigned __int128)x1 * y0;
  unsigned __int128 p3 = (unsigned __int128)x1 * y1;
  unsigned __int128 mid = (p0 >> 64) + (unsigned __int128)(uint64_t)p1 + (unsigned __int128)(uint64_t)p2;
  unsigned __int128 hi = p3 + (mid >> 64) + (p1 >> 64) + (p2 >> 64);
  u256 r = {{ (uint64_t)p0, (uint64_t)mid, (uint64_t)hi, (uint64_t)(hi >> 64) }};
  return r;
}
static u256 u256_divmod10(u256 v, int* rem) {
  u256 q = {{0, 0, 0, 0}};
  unsigned long long r = 0;
  for (int i = 3; i >= 0; i--) {
    unsigned __int128 cur = ((unsigned __int128)r << 64) | v.w[i];
    q.w[i] = (uint64_t)(cur / 10);
    r = (unsigned long long)(cur % 10);
  }
  *rem = (int)r;
  return q;
}
static void u256_dec(int neg, u256 mag, char* out) {
  char tmp[80];
  int n = 0;
  if (u256_is_zero(mag)) tmp[n++] = '0';
  while (!u256_is_zero(mag)) { int r; mag = u256_divmod10(mag, &r); tmp[n++] = (char)('0' + r); }
  int i = 0;
  if (neg) out[i++] = '-';
  while (n > 0) out[i++] = tmp[--n];
  out[i] = 0;
}
static void trap_overflow256(int neg, u256 mag, const char* ty, const char* file, int32_t line, int32_t col) {
  char num[80], msg[192];
  u256_dec(neg, mag, num);
  snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
  ruu_rt_trap(file, line, col, "overflow", msg);
}
// Range-fit a sign-magnitude result against a 128-bit type, trapping with the exact
// mathematical value like the interpreter's fit().
static __int128 fit128(int neg, u256 mag, const char* ty, const char* file, int32_t line, int32_t col) {
  if (ty_signed(ty)) {
    u256 lim = u256_from_u128(neg ? (((unsigned __int128)1) << 127) : ((((unsigned __int128)1) << 127) - 1));
    if (u256_gt(mag, lim)) trap_overflow256(neg, mag, ty, file, line, col);
    unsigned __int128 m = u256_lo128(mag);
    return neg ? (__int128)(~m + 1) : (__int128)m;
  }
  if (neg && !u256_is_zero(mag)) trap_overflow256(1, mag, ty, file, line, col);
  u256 lim = u256_from_u128(~(unsigned __int128)0);
  if (u256_gt(mag, lim)) trap_overflow256(0, mag, ty, file, line, col);
  return (__int128)u256_lo128(mag);
}
static u256 mag128(__int128 v, int* neg) {
  if (v < 0) { *neg = 1; return u256_from_u128(~(unsigned __int128)v + 1); }
  *neg = 0;
  return u256_from_u128((unsigned __int128)v);
}

// opcodes: 0 +  1 -  2 *  3 /  4 %  5 &  6 |  7 ^  8 <<  9 >>
void ruu_rt_intop128(__int128* out, int32_t op, uint64_t alo, uint64_t ahi, uint64_t blo, uint64_t bhi,
                     const char* ty, const char* file, int32_t line, int32_t col) {
  __int128 a = (__int128)(alo | ((unsigned __int128)ahi << 64));
  __int128 b = (__int128)(blo | ((unsigned __int128)bhi << 64));
  int sign = ty_signed(ty);
  __int128 res = 0;
  switch (op) {
    case 0: case 1: {
      int an, bn;
      u256 am = mag128(a, &an), bm = mag128(b, &bn);
      if (!sign) { an = 0; bn = 0; am = u256_from_u128((unsigned __int128)a); bm = u256_from_u128((unsigned __int128)b); }
      if (op == 1) bn = !bn;
      int neg;
      u256 mag;
      if (an == bn) { neg = an; mag = u256_add(am, bm); }
      else if (!u256_gt(bm, am)) { neg = an; mag = u256_add(am, u256_neg(bm)); }
      else { neg = bn; mag = u256_add(bm, u256_neg(am)); }
      res = fit128(neg, mag, ty, file, line, col); break;
    }
    case 2: {
      int an, bn;
      u256 am = mag128(a, &an), bm = mag128(b, &bn);
      if (!sign) { an = 0; bn = 0; am = u256_from_u128((unsigned __int128)a); bm = u256_from_u128((unsigned __int128)b); }
      u256 mag = u256_mul128(u256_lo128(am), u256_lo128(bm));
      res = fit128(an ^ bn, mag, ty, file, line, col); break;
    }
    case 3: {
      if (b == 0) ruu_rt_trap(file, line, col, "divzero", "division by zero");
      if (sign) {
        if ((unsigned __int128)a == ((unsigned __int128)1 << 127) && b == -1)
          trap_overflow256(0, u256_from_u128(((unsigned __int128)1) << 127), ty, file, line, col);
        res = a / b; break;
      }
      res = (__int128)((unsigned __int128)a / (unsigned __int128)b); break;
    }
    case 4: {
      if (b == 0) ruu_rt_trap(file, line, col, "divzero", "remainder by zero");
      if (sign) { res = a % b; break; }
      res = (__int128)((unsigned __int128)a % (unsigned __int128)b); break;
    }
    case 5: res = a & b; break;
    case 6: res = a | b; break;
    case 7: res = a ^ b; break;
    case 8: case 9: {
      // The interpreter prints the shift amount as written, at any magnitude.
      char amt[56], msg[192];
      int bad;
      if (sign) { i128_dec(b, amt); bad = b < 0 || b >= 128; }
      else { u128_dec((unsigned __int128)b, amt); bad = (unsigned __int128)b >= 128; }
      if (bad) {
        snprintf(msg, sizeof msg, "shift by %s is out of range for %s", amt, ty);
        ruu_rt_trap(file, line, col, "overflow", msg);
      }
      int sh = (int)b;
      if (op == 9) res = sign ? (__int128)(a >> sh) : (__int128)((unsigned __int128)a >> sh);
      else res = (__int128)((unsigned __int128)a << sh);
      break;
    }
  }
  *out = res;
}

void ruu_rt_neg128(__int128* out, uint64_t alo, uint64_t ahi, const char* ty, const char* file, int32_t line, int32_t col) {
  __int128 a = (__int128)(alo | ((unsigned __int128)ahi << 64));
  if (ty_signed(ty)) {
    if ((unsigned __int128)a == ((unsigned __int128)1 << 127))
      trap_overflow256(0, u256_from_u128(((unsigned __int128)1) << 127), ty, file, line, col);
    *out = -a;
    return;
  }
  unsigned __int128 u = (unsigned __int128)a;
  if (u == 0) { *out = 0; return; }
  // Negating a nonzero unsigned value is a negative number, reported as written.
  trap_overflow256(1, u256_from_u128(u), ty, file, line, col);
  *out = 0;
}

char* ruu_rt_to_string_i128(uint64_t vlo, uint64_t vhi, const char* ty) {
  __int128 v = (__int128)(vlo | ((unsigned __int128)vhi << 64));
  char buf[56];
  if (ty_signed(ty)) i128_dec(v, buf);
  else u128_dec((unsigned __int128)v, buf);
  return dup_range(buf, strlen(buf));
}

void ruu_rt_cast_to_128(__int128* out, int64_t v, const char* from, const char* to, const char* file, int32_t line, int32_t col) {
  __int128 x = sval(v, from);
  if (ty_signed(to)) { *out = x; return; }
  if (x < 0) {
    char msg[192];
    snprintf(msg, sizeof msg, "integer overflow: %lld does not fit in %s", (long long)x, to);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  *out = x;
}

void ruu_rt_cast_from_128(__int128* out, uint64_t vlo, uint64_t vhi, const char* from, const char* to, const char* file, int32_t line, int32_t col) {
  __int128 v = (__int128)(vlo | ((unsigned __int128)vhi << 64));
  char num[56], msg[192];
  if (ty_signed(to)) {
    int bits = ty_bits(to);
    if (bits < 128) {
      __int128 mn = -((__int128)1 << (bits - 1)), mx = ((__int128)1 << (bits - 1)) - 1;
      if (v < mn || v > mx) {
        i128_dec(v, num);
        snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, to);
        ruu_rt_trap(file, line, col, "overflow", msg);
      }
    }
    *out = v;
    return;
  }
  if (v < 0) {
    i128_dec(v, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, to);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  int bits = ty_bits(to);
  if (bits < 128) {
    unsigned __int128 mx = (((unsigned __int128)1) << bits) - 1;
    if ((unsigned __int128)v > mx) {
      u128_dec((unsigned __int128)v, num);
      snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, to);
      ruu_rt_trap(file, line, col, "overflow", msg);
    }
  }
  *out = v;
}

// opcodes: 0 +  1 -  2 *  3 /  4 %  5 &  6 |  7 ^  8 <<  9 >>
int64_t ruu_rt_intop(int32_t op, int64_t a, int64_t b, const char* ty,
                     const char* file, int32_t line, int32_t col) {
  int sign = ty_signed(ty);
  int bits = ty_bits(ty);
  switch (op) {
    case 0: case 1: case 2: {
      if (sign) {
        __int128 r = op == 0 ? (__int128)a + b : op == 1 ? (__int128)a - b : (__int128)a * b;
        return fit_signed(r, ty, file, line, col);
      }
      if (op == 2) {
        // A product of two uint64s is at most 2^128-2^65+1, so the unsigned 128-bit
        // pattern already IS the mathematical value.
        unsigned __int128 r = (unsigned __int128)(uint64_t)a * (unsigned __int128)(uint64_t)b;
        return fit_unsigned(r, ty, file, line, col);
      }
      __int128 r = op == 0 ? (__int128)(uint64_t)a + (__int128)(uint64_t)b
                           : (__int128)(uint64_t)a - (__int128)(uint64_t)b;
      return fit_unsigned_math(r, ty, file, line, col);
    }
    case 3: {
      if (b == 0) ruu_rt_trap(file, line, col, "divzero", "division by zero");
      if (sign) return fit_signed((__int128)a / (__int128)b, ty, file, line, col);
      return fit_unsigned((unsigned __int128)(uint64_t)a / (unsigned __int128)(uint64_t)b, ty, file, line, col);
    }
    case 4: {
      if (b == 0) ruu_rt_trap(file, line, col, "divzero", "remainder by zero");
      if (sign) return (int64_t)((__int128)a % (__int128)b);
      return (int64_t)(uint64_t)((unsigned __int128)(uint64_t)a % (unsigned __int128)(uint64_t)b);
    }
    case 5: return a & b;
    case 6: return a | b;
    case 7: return a ^ b;
    case 8: case 9: {
      // A shift amount outside the type's width traps; a huge unsigned amount reads as
      // negative here and traps on the same line, which is the same outcome.
      if (b < 0 || b >= bits) {
        char msg[192];
        snprintf(msg, sizeof msg, "shift by %lld is out of range for %s", (long long)b, ty);
        ruu_rt_trap(file, line, col, "overflow", msg);
      }
      int sh = (int)b;
      if (op == 9) {
        if (sign) return (int64_t)(a >> sh);
        return (int64_t)((uint64_t)a >> sh);
      }
      uint64_t r = (uint64_t)a << sh;
      if (bits == 64) return (int64_t)r;
      uint64_t mask = ((uint64_t)1 << bits) - 1;
      r &= mask;
      if (sign && (r & ((uint64_t)1 << (bits - 1)))) r |= ~mask;
      return (int64_t)r;
    }
  }
  ruu_rt_trap(file, line, col, "internal", "bad integer operator");
  return 0;
}

// Array indexing: the same bounds trap the interpreter raises.
int64_t ruu_rt_check_index(int64_t idx, int64_t len, const char* file, int32_t line, int32_t col) {
  if (idx < 0 || idx >= len) {
    char msg[128];
    snprintf(msg, sizeof msg, "index %lld out of bounds for length %lld", (long long)idx, (long long)len);
    ruu_rt_trap(file, line, col, "bounds", msg);
  }
  return idx;
}

// ---- strings ----
// Strings are immutable, NUL-terminated UTF-8. A local append may reuse its private
// buffer until a normal read publishes that pointer. Published snapshots never change.

static char* dup_range(const char* s, size_t n) {
  char* out = (char*)malloc(n + 1);
  memcpy(out, s, n);
  out[n] = 0;
  return out;
}

// Frees a string the generator knows is a private, unaliased temporary (a fresh concat or
// int/bool to_string result that was just consumed by a concat, which copies).
void ruu_rt_free(void* p) { free(p); }
// A bytes value is one block: an 8-byte length, then the data. One free for the kind, used by the
// lowering's bytes rule; nothing else frees a bytes value.
void ruu_rt_bytes_free(void* p) { free(p); }
char* ruu_rt_concat(const char* a, const char* b) {
  size_t na = strlen(a), nb = strlen(b);
  char* out = (char*)malloc(na + nb + 1);
  memcpy(out, a, na);
  memcpy(out + na, b, nb + 1);
  return out;
}

typedef struct { char* data; size_t len, cap; } RuuLocalString;
void ruu_rt_share_local(void* state) { ((RuuLocalString*)state)->data = NULL; }
char* ruu_rt_append_local(void* state, const char* before, const char* suffix) {
  RuuLocalString* s = (RuuLocalString*)state;
  size_t nb = strlen(suffix);
  if (s->data != before) {
    s->len = strlen(before);
    s->cap = s->len + nb + 1;
    if (s->cap < 32) s->cap = 32;
    s->data = (char*)malloc(s->cap);
    memcpy(s->data, before, s->len + 1);
  }
  if (s->len + nb + 1 > s->cap) {
    while (s->len + nb + 1 > s->cap) s->cap *= 2;
    s->data = (char*)realloc(s->data, s->cap);
  }
  memcpy(s->data + s->len, suffix, nb + 1);
  s->len += nb;
  return s->data;
}

int32_t ruu_rt_streq(const char* a, const char* b) { return strcmp(a, b) == 0; }

// len() counts code points, as the interpreter does, not bytes.
int64_t ruu_rt_len(const char* s) {
  int64_t n = 0;
  for (const unsigned char* p = (const unsigned char*)s; *p; p++) {
    if ((*p & 0xC0) != 0x80) n++;
  }
  return n;
}

void ruu_rt_flush(void) {
#if !defined(RUU_ANDROID)
  fflush(stdout);
#endif
}

void ruu_rt_print(const char* s) {
#if defined(RUU_ANDROID)
  __android_log_write(4, "ruu", s); // an app has no stdout; logcat is where print goes
#else
#ifdef RUU_THREADS
  flockfile(stdout); // one line stays whole when workers print
#endif
  fputs(s, stdout);
  fputc('\n', stdout);
#ifdef RUU_THREADS
  funlockfile(stdout);
#endif
  ruu_pipe_check();
#endif
}

char* ruu_rt_bool_to_string(int32_t v) { return dup_range(v ? "true" : "false", v ? 4 : 5); }

// to_string of an integer follows the type's signedness, like the interpreter's show().
char* ruu_rt_i64_to_string(int64_t v, const char* ty) {
  char buf[24];
  if (ty_signed(ty)) snprintf(buf, sizeof buf, "%lld", (long long)v);
  else snprintf(buf, sizeof buf, "%llu", (unsigned long long)(uint64_t)v);
  return dup_range(buf, strlen(buf));
}

// ---- vectors ----
// A Vec is a three-slot block: length, capacity, and a pointer to the element slots.
// Elements are 8-byte slots, like every other aggregate payload.

typedef char* (*ruu_slot_tos)(const void*);
typedef int32_t (*ruu_slot_eq)(const void*, const void*);

static int64_t vec_len_of(const char* v) { int64_t n; memcpy(&n, v, 8); return n; }
static void vec_len_set(char* v, int64_t n) { memcpy(v, &n, 8); }
static int64_t vec_cap_of(const char* v) { int64_t n; memcpy(&n, v + 8, 8); return n; }
static void vec_cap_set(char* v, int64_t n) { memcpy(v + 8, &n, 8); }
static char* vec_data(const char* v) { char* d; memcpy(&d, v + 16, 8); return d; }
static void vec_data_set(char* v, char* d) { memcpy(v + 16, &d, 8); }

char* ruu_rt_vec_new(void) {
  char* v = (char*)ruu_rt_alloc(24);
  vec_len_set(v, 0);
  vec_cap_set(v, 0);
  vec_data_set(v, NULL);
  return v;
}

// Frees a Vec that a local owns and nothing else can reach: the element buffer, then the
// block. Only emitted for a Vec the compiler proved cannot escape (onlyVecSafe in this file);
// a Vec that grows has already leaked its previous buffers, which this does not change.
void ruu_rt_vec_free(char* v) { if (!v) return; free(vec_data(v)); free(v); }
// Frees a Vec<Vec<...>> that owns every element block: each inner block and its buffer, then the
// outer buffer and block. Only emitted for an outer Vec whose every push argument is a Vec this
// block allocated and names nowhere else (onlyVecDeepSafe in this file).
void ruu_rt_vec_free_deep(char* v) {
  if (!v) return;
  char** d = (char**)vec_data(v);
  int64_t n = vec_len_of(v);
  for (int64_t i = 0; i < n; i++) { char* e = d[i]; if (e) { free(vec_data(e)); free(e); } }
  free(d);
  free(v);
}

// Frees a Vec<S> whose elements are struct blocks of scalar fields that nothing else names: each
// element block, then the element buffer and the Vec block. Written once, here; the compiler emits
// it only for a Vec proved owned by onlyStructVecSafe (every element a literal pushed by the
// builder, read only as v[i].field, lent only to callees that read the same way).
void ruu_rt_vec_free_elems(char* v) {
  if (!v) return;
  char** d = (char**)vec_data(v);
  int64_t n = vec_len_of(v);
  for (int64_t i = 0; i < n; i++) { if (d[i]) free(d[i]); }
  free(d);
  free(v);
}

// A private copy of a Vec elements for a for loop that may change the Vec it walks.
char* ruu_rt_vec_snapshot(char* v) {
  char* o = ruu_rt_vec_new();
  int64_t n = vec_len_of(v);
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc((uint64_t)n * 8);
    memcpy(d, vec_data(v), (size_t)n * 8);
    vec_data_set(o, d);
    vec_cap_set(o, n);
    vec_len_set(o, n);
  }
  return o;
}

char* ruu_rt_arr_snapshot(char* a, int64_t n) {
  char* d = (char*)ruu_rt_alloc((uint64_t)(n > 0 ? n : 1) * 8);
  if (n > 0) memcpy(d, a, (size_t)n * 8);
  return d;
}

char* ruu_rt_vec_from(char* slots, int64_t n) {
  char* v = ruu_rt_vec_new();
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc((uint64_t)n * 8);
    memcpy(d, slots, (size_t)n * 8);
    vec_data_set(v, d);
    vec_cap_set(v, n);
    vec_len_set(v, n);
  }
  return v;
}

static void vec_grow(char* v, int64_t need) {
  int64_t cap = vec_cap_of(v);
  if (cap >= need) return;
  int64_t ncap = cap < 8 ? 8 : cap * 2;
  while (ncap < need) ncap *= 2;
  char* d = (char*)ruu_rt_alloc((uint64_t)ncap * 8);
  int64_t len = vec_len_of(v);
  char* old = vec_data(v);
  if (len > 0) memcpy(d, old, (size_t)len * 8);
  vec_data_set(v, d);
  vec_cap_set(v, ncap);
  // The block now points at the copy and no other Vec shares an element buffer (every
  // constructor and clone copies), so the previous buffer is dead.
  if (old) free(old);
}

char* ruu_rt_vec_push_slot(char* v) {
  int64_t len = vec_len_of(v);
  vec_grow(v, len + 1);
  vec_len_set(v, len + 1);
  return vec_data(v) + len * 8;
}

char* ruu_rt_vec_get(char* v, int64_t i) {
  if (i < 0 || i >= vec_len_of(v)) return NULL;
  return vec_data(v) + i * 8;
}

char* ruu_rt_vec_pop(char* v) {
  int64_t len = vec_len_of(v);
  if (len == 0) return NULL;
  vec_len_set(v, len - 1);
  return vec_data(v) + (len - 1) * 8;
}

char* ruu_rt_vec_set(char* v, int64_t i, const char* file, int32_t line, int32_t col) {
  int64_t len = vec_len_of(v);
  if (i < 0 || i >= len) {
    char msg[160];
    snprintf(msg, sizeof msg, "index %lld out of bounds for length %lld", (long long)i, (long long)len);
    ruu_rt_trap(file, line, col, "bounds", msg);
  }
  return vec_data(v) + i * 8;
}

static void vec_bounds_trap(int64_t i, int64_t len, const char* file, int32_t line, int32_t col) {
  char msg[160];
  snprintf(msg, sizeof msg, "index %lld out of bounds for length %lld", (long long)i, (long long)len);
  ruu_rt_trap(file, line, col, "bounds", msg);
}

char* ruu_rt_vec_insert_slot(char* v, int64_t i, const char* file, int32_t line, int32_t col) {
  int64_t len = vec_len_of(v);
  if (i < 0 || i > len) vec_bounds_trap(i, len, file, line, col);
  vec_grow(v, len + 1);
  char* d = vec_data(v);
  if (i < len) memmove(d + (i + 1) * 8, d + i * 8, (size_t)(len - i) * 8);
  vec_len_set(v, len + 1);
  return d + i * 8;
}

char* ruu_rt_vec_remove(char* v, int64_t i, const char* file, int32_t line, int32_t col) {
  int64_t len = vec_len_of(v);
  if (i < 0 || i >= len) vec_bounds_trap(i, len, file, line, col);
  char* d = vec_data(v);
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, d + i * 8, 8);
  if (i + 1 < len) memmove(d + i * 8, d + (i + 1) * 8, (size_t)(len - i - 1) * 8);
  vec_len_set(v, len - 1);
  return box;
}

char* ruu_rt_vec_tos(const char* v, ruu_slot_tos elem) {
  char* out = dup_range("[", 1);
  int64_t len = vec_len_of(v);
  char* d = vec_data(v);
  for (int64_t i = 0; i < len; i++) {
    if (i) out = ruu_rt_concat(out, dup_range(", ", 2));
    out = ruu_rt_concat(out, elem(d + i * 8));
  }
  return ruu_rt_concat(out, dup_range("]", 1));
}

int32_t ruu_rt_vec_eq(const char* a, const char* b, ruu_slot_eq elem) {
  int64_t la = vec_len_of(a), lb = vec_len_of(b);
  if (la != lb) return 0;
  char* da = vec_data(a);
  char* db = vec_data(b);
  for (int64_t i = 0; i < la; i++) if (!elem(da + i * 8, db + i * 8)) return 0;
  return 1;
}

char* ruu_rt_opt_tos(const char* o, ruu_slot_tos elem) {
  if (!o) return dup_range("none", 4);
  return elem(o);
}

// ---- floats ----
// IEEE-754 doubles, matching the interpreter's JS numbers bit for bit. Formatting is
// the interpreter's show(): integers print with one decimal (toFixed(1)); everything
// else prints as JS String(v): the shortest decimal that round-trips, fixed notation
// for exponents in [-6, 20], exponential outside.

#if !defined(RUU_ANDROID)
#include <math.h>
#endif

static char* js_f64(double v) {
  // Shortest round-trip: the smallest precision whose %e form parses back to v.
  char cand[40];
  int prec;
  for (prec = 1; prec <= 17; prec++) {
    snprintf(cand, sizeof cand, "%.*e", prec - 1, v);
    if (strtod(cand, NULL) == v) break;
  }
  // Split "d.ddddde±XX" into digits and a decimal exponent.
  char digits[20];
  int nd = 0;
  const char* p = cand;
  if (*p == '-') p++;
  while (*p && *p != 'e') {
    if (*p != '.') digits[nd++] = *p;
    p++;
  }
  digits[nd] = 0;
  int E = *p == 'e' ? atoi(p + 1) : 0;
  char out[40];
  int o = 0;
  if (E >= -6 && E <= 20) {
    if (E >= 0) {
      int ip = E + 1;
      for (int i = 0; i < ip; i++) out[o++] = i < nd ? digits[i] : '0';
      if (nd > ip) {
        out[o++] = '.';
        for (int i = ip; i < nd; i++) out[o++] = digits[i];
      }
    } else {
      out[o++] = '0';
      out[o++] = '.';
      for (int i = -1; i > E; i--) out[o++] = '0';
      for (int i = 0; i < nd; i++) out[o++] = digits[i];
    }
  } else {
    out[o++] = digits[0];
    if (nd > 1) {
      out[o++] = '.';
      for (int i = 1; i < nd; i++) out[o++] = digits[i];
    }
    out[o++] = 'e';
    out[o++] = E < 0 ? '-' : '+';
    int ae = E < 0 ? -E : E;
    char eb[12];
    int en = 0;
    if (ae == 0) eb[en++] = '0';
    while (ae) { eb[en++] = (char)('0' + ae % 10); ae /= 10; }
    while (en) out[o++] = eb[--en];
  }
  out[o] = 0;
  return dup_range(out, strlen(out));
}

char* ruu_rt_f64_to_string(double v) {
  if (v != v) return dup_range("NaN", 3);
  if (v == HUGE_VAL) return dup_range("Infinity", 8);
  if (v == -HUGE_VAL) return dup_range("-Infinity", 9);
  if (v == 0) return dup_range("0.0", 3); // also -0: JS String(-0) is "0"
  if (v == floor(v) && fabs(v) < 1e21) {
    char buf[40];
    snprintf(buf, sizeof buf, "%.1f", v);
    return dup_range(buf, strlen(buf));
  }
  char* body = js_f64(v < 0 ? -v : v);
  if (v >= 0) return body;
  char* out = (char*)malloc(strlen(body) + 2);
  out[0] = '-';
  strcpy(out + 1, body);
  return out;
}

// float -> int: truncate toward zero, then fit, as the interpreter's cast does.
// Non-finite values are a [cast] trap; an in-range trap message prints the value the
// way the interpreter's BigInt would (%.0f of a double is exact).
int64_t ruu_rt_f64_to_int(double v, const char* ty, const char* file, int32_t line, int32_t col) {
  if (!isfinite(v)) {
    char msg[192];
    snprintf(msg, sizeof msg, "cannot convert %s to %s",
             v != v ? "NaN" : v > 0 ? "Infinity" : "-Infinity", ty);
    ruu_rt_trap(file, line, col, "cast", msg);
  }
  double t = trunc(v);
  // 2^127 as a double: the boundary of what __int128 holds.
  const double I128_HI = 170141183460469231731687303715884105728.0;
  if (!(t > -I128_HI && t < I128_HI)) {
    char num[360], msg[560];
    snprintf(num, sizeof num, "%.0f", t);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  __int128 x = (__int128)t;
  if (ty_signed(ty)) return fit_signed(x, ty, file, line, col);
  if (x < 0) {
    char num[56], msg[192];
    i128_dec(x, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return fit_unsigned((unsigned __int128)x, ty, file, line, col);
}

void ruu_rt_f64_to_int128(__int128* out, double v, const char* ty, const char* file, int32_t line, int32_t col) {
  if (!isfinite(v)) {
    char msg[192];
    snprintf(msg, sizeof msg, "cannot convert %s to %s",
             v != v ? "NaN" : v > 0 ? "Infinity" : "-Infinity", ty);
    ruu_rt_trap(file, line, col, "cast", msg);
  }
  double t = trunc(v);
  if (ty_signed(ty)) {
    const double I128_HI = 170141183460469231731687303715884105728.0;
    if (!(t > -I128_HI && t < I128_HI)) {
      char num[360], msg[560];
      snprintf(num, sizeof num, "%.0f", t);
      snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
      ruu_rt_trap(file, line, col, "overflow", msg);
    }
    *out = (__int128)t;
    return;
  }
  // 2^128 as a double: the boundary of what an unsigned 128 holds.
  const double U128_HI = 340282366920938463463374607431768211456.0;
  if (t < 0) {
    char num[360], msg[560];
    snprintf(num, sizeof num, "%.0f", t);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  if (!(t < U128_HI)) {
    char num[360], msg[560];
    snprintf(num, sizeof num, "%.0f", t);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  *out = (__int128)(unsigned __int128)t;
}

// Stack exhaustion is a trap, never a crash. Besides the language's call-depth limit, every
// call checks the machine stack: a frame address below ruu_stack_limit (the stack's low end
// plus a safety margin; 0 means unchecked) raises the same [stack] trap as the depth limit.
// Native programs run main on a dedicated 1 GiB stack (128 MiB on 32-bit targets), so any
// program under the depth limit with frames up to about 100 KiB runs; the memory is reserved,
// not touched. wasm sets the limit from the linear-memory stack's low end.
RUU_TLS uintptr_t ruu_stack_limit = 0; // read by the inline call checks in generated code
#define RUU_STACK_MARGIN (1024u * 1024u)
#if !defined(RUU_ANDROID) && !defined(__wasm__)
#include <pthread.h>
#define RUU_BIG_STACK (sizeof(void*) >= 8 ? (size_t)1 << 30 : (size_t)128 << 20)
struct ruu_big_main { int (*fn)(int, char**); int argc; char** argv; int rc; };
static void* ruu_big_main_thread(void* q) {
  struct ruu_big_main* b = (struct ruu_big_main*)q;
  char here;
  ruu_stack_limit = (uintptr_t)&here - RUU_BIG_STACK + RUU_STACK_MARGIN;
  b->rc = b->fn(b->argc, b->argv);
  return 0;
}
int ruu_rt_main_on_big_stack(int (*fn)(int, char**), int argc, char** argv) {
  struct ruu_big_main b; b.fn = fn; b.argc = argc; b.argv = argv; b.rc = 0;
  pthread_attr_t a; pthread_t t;
  if (pthread_attr_init(&a) == 0 && pthread_attr_setstacksize(&a, RUU_BIG_STACK) == 0 &&
      pthread_create(&t, &a, ruu_big_main_thread, &b) == 0) {
    pthread_join(t, 0);
    return b.rc;
  }
  return fn(argc, argv);
}
#else
#if defined(__wasm__)
extern unsigned char __stack_low;
#endif
int ruu_rt_main_on_big_stack(int (*fn)(int, char**), int argc, char** argv) {
#if defined(__wasm__)
  ruu_stack_limit = (uintptr_t)&__stack_low + RUU_STACK_MARGIN;
#endif
  return fn(argc, argv);
}
#endif
// Helpers for extern "C" calls: a Ruu string is NUL-free, so its byte length is strlen;
// a C bool must be 0 or 1.
int64_t ruu_rt_c_strlen(const char* s) { return (int64_t)strlen(s); }
// A callback string parameter arrives as (pointer, length): the C buffer need not be
// NUL-terminated and is only lent for the call, so the thunk copies it into an owned,
// NUL-terminated Ruu string the callback can keep. A null pointer with a nonzero length
// (or a negative length), and a NUL byte inside the string (Ruu strings are NUL-free),
// are located traps, like a bool that is not 0 or 1.
char* ruu_rt_c_strn(const char* p, int64_t n, const char* file, int32_t line, int32_t col) {
  if (n < 0 || (n > 0 && !p)) ruu_rt_trap(file, line, col, "extern", "a C callback passed a bad string pointer or length");
  if (!p) n = 0;
  for (int64_t i = 0; i < n; i++)
    if (p[i] == 0) ruu_rt_trap(file, line, col, "extern", "a C callback string contains a NUL byte");
  char* s = ruu_xmalloc((size_t)n + 1);
    memcpy(s, n ? p : "", (size_t)n);
  s[n] = 0;
  return s;
}
static int ruu_c_bool_check(int64_t v, const char* what, const char* file, int32_t line, int32_t col) {
  if (v != 0 && v != 1) ruu_rt_trap(file, line, col, "extern", what);
  return (int)v;
}
int ruu_rt_c_bool(int64_t v, const char* file, int32_t line, int32_t col) {
  return ruu_c_bool_check(v, "a C function returned a bool that is neither 0 nor 1", file, line, col);
}
int ruu_rt_c_bool_arg(int64_t v, const char* file, int32_t line, int32_t col) {
  return ruu_c_bool_check(v, "a C callback passed a bool that is neither 0 nor 1", file, line, col);
}
int ruu_rt_c_bool_field(int64_t v, const char* file, int32_t line, int32_t col) {
  return ruu_c_bool_check(v, "a C function returned a struct with a bool field that is neither 0 nor 1", file, line, col);
}
// A string return hands ownership to Ruu: the C side must return a NUL-terminated buffer from
// the C library's own allocator (Ruu frees it with free()); it must not keep or free the
// pointer after the call. A null pointer is a located trap, like a bool that is not 0 or 1.
// The terminator is searched for with a bound: RUU_C_STRLEN_CAP bytes, default 64 MB,
// set in the environment at process start. A buffer with no NUL inside the cap is a
// located trap instead of an unbounded read.
static int64_t ruu_c_str_cap(void) {
  static int64_t cap = -1;
  if (cap < 0) {
    const char* e = getenv("RUU_C_STRLEN_CAP");
    int v = e ? atoi(e) : 0;
    cap = v > 0 ? (int64_t)v : (int64_t)64 * 1024 * 1024;
  }
  return cap;
}
char* ruu_rt_c_str(char* p, const char* file, int32_t line, int32_t col) {
  if (!p) ruu_rt_trap(file, line, col, "extern", "a C function returned a null string pointer");
  int64_t cap = ruu_c_str_cap();
  int64_t i = 0;
  while (i < cap && p[i]) i++;
  if (i == cap) {
    static RUU_TLS char mbuf[160];
    snprintf(mbuf, sizeof mbuf, "a C function returned a string with no NUL terminator within the cap (%lld bytes; set RUU_C_STRLEN_CAP to raise it)", (long long)cap);
    ruu_rt_trap(file, line, col, "extern", mbuf);
  }
  return p;
}
RUU_TLS int ruu_call_depth = 0;
void ruu_rt_enter_call(const char* file, int32_t line, int32_t col) {
  if (ruu_call_depth >= 10000 || (ruu_stack_limit && (uintptr_t)__builtin_frame_address(0) < ruu_stack_limit))
    ruu_rt_trap(file, line, col, "stack", "call depth limit exceeded");
  ruu_call_depth++;
}
void ruu_rt_leave_call(void) { ruu_call_depth--; }
// For a host that catches a trap (the wasm reactor's callback wrapper): read and restore the depth.
int ruu_rt_depth_get(void) { return ruu_call_depth; }
void ruu_rt_depth_set(int d) { ruu_call_depth = d; }
void ruu_rt_stack_trap(const char* file, int32_t line, int32_t col) { ruu_rt_trap(file, line, col, "stack", "call depth limit exceeded"); }

#ifdef RUU_THREADS
// ---- native workers: concurrent::spawn_int64 / join_int64 ----
// One pthread per spawn running a static fn(int64) -> int64. A trap or os::exit inside the worker is
// recorded in its job and the thread ends through longjmp to its own trampoline (a plain jump inside
// the thread, nothing unwinds across a C frame of another thread); join re-raises it as a located
// [concurrency] trap in the joining thread. pthread_join orders the result after the worker's writes.
// Per-thread state: call depth, stack limit, the job pointer. Workers get a 256 MiB stack (64-bit)
// so the call-depth and stack-limit traps still fire cleanly. A handle leaks its small job record
// (about 48 bytes) after join; the thread's own resources are released by pthread_join.
#if !defined(RUU_ANDROID) // Android spells jmp_buf/setjmp in its hand-declared block above
#include <setjmp.h>
#endif
#define RUU_WORKER_STACK (sizeof(void*) >= 8 ? (size_t)256 << 20 : (size_t)16 << 20)
struct ruu_job {
  pthread_t th; int started; int joined; int status; /* 0 running, 1 done, 2 failed */
  int64_t (*fn)(int64_t); int64_t arg; int64_t result; char* msg; jmp_buf jb;
  int64_t (*fnp)(void*); void* argp; int epk; /* a handle worker: the handle, and 1/2 when it is a sender/receiver closed at exit */
};
// Mutexes held by the running thread's mutex_update callbacks: a trap or exit inside one poisons and unlocks it.
struct ruu_lockrec { pthread_mutex_t* mu; int* poison; struct ruu_lockrec* prev; jmp_buf jb; char buf[700]; };
static RUU_TLS struct ruu_lockrec* ruu_locks = 0;
static int ruu_in_lock(void) { return ruu_locks != 0; }
static void ruu_lock_fail(const char* kind, const char* msg) {
  struct ruu_lockrec* r = ruu_locks;
  snprintf(r->buf, sizeof r->buf, "[%s] %s", kind, msg);
  longjmp(r->jb, 1);
}
static void ruu_ep_close(void* h, int kind);
static RUU_TLS struct ruu_job* ruu_cur_job = 0;
static int ruu_in_worker(void) { return ruu_cur_job != 0; }
static void ruu_worker_fail(const char* msg) {
  struct ruu_job* j = ruu_cur_job;
  size_t n = strlen(msg);
  char* m = (char*)malloc(n + 1);
  if (m) { memcpy(m, msg, n + 1); }
  j->msg = m;
  while (ruu_locks) { *ruu_locks->poison = 1; pthread_mutex_unlock(ruu_locks->mu); ruu_locks = ruu_locks->prev; }
  longjmp(j->jb, 1);
}
// Facilities with process-wide mutable state that is not synchronised refuse inside a worker.
static void ruu_main_only(const char* what) {
  if (ruu_cur_job) {
    char buf[160];
    snprintf(buf, sizeof buf, "%s is not available inside a native worker yet", what);
    ruu_worker_fail(buf);
  }
}
static void* ruu_worker_main(void* q) {
  struct ruu_job* j = (struct ruu_job*)q;
  char here;
  ruu_cur_job = j;
  ruu_call_depth = 0;
  ruu_stack_limit = (uintptr_t)&here - RUU_WORKER_STACK + RUU_STACK_MARGIN;
  if (setjmp(j->jb) == 0) {
    j->result = j->fnp ? j->fnp(j->argp) : j->fn(j->arg);
    __atomic_store_n(&j->status, 1, __ATOMIC_RELEASE);
  } else {
    __atomic_store_n(&j->status, 2, __ATOMIC_RELEASE);
  }
  if (j->epk) ruu_ep_close(j->argp, j->epk); // a worker closes its channel endpoint when it returns, traps or exits
  return 0;
}
void* ruu_rt_spawn_int64(int64_t (*fn)(int64_t), int64_t arg) {
  struct ruu_job* j = (struct ruu_job*)ruu_xmalloc(sizeof(struct ruu_job));
  memset(j, 0, sizeof(struct ruu_job));
  j->fn = fn; j->arg = arg;
  pthread_attr_t a;
  int rc = pthread_attr_init(&a);
  if (rc == 0) {
    rc = pthread_attr_setstacksize(&a, RUU_WORKER_STACK);
    if (rc == 0) rc = pthread_create(&j->th, &a, ruu_worker_main, j);
    pthread_attr_destroy(&a);
  }
  if (rc != 0) {
    const char* m = "could not start the worker thread";
    j->msg = (char*)malloc(strlen(m) + 1);
    if (j->msg) memcpy(j->msg, m, strlen(m) + 1);
    j->status = 2;
  } else j->started = 1;
  return j;
}
// A worker that takes a channel endpoint, atomic or mutex handle: fn(handle) -> int64.
void* ruu_rt_spawn_ptr(int64_t (*fn)(void*), void* arg, int32_t epk) {
  struct ruu_job* j = (struct ruu_job*)ruu_xmalloc(sizeof(struct ruu_job));
  memset(j, 0, sizeof(struct ruu_job));
  j->fnp = fn; j->argp = arg; j->epk = epk;
  pthread_attr_t a;
  int rc = pthread_attr_init(&a);
  if (rc == 0) {
    rc = pthread_attr_setstacksize(&a, RUU_WORKER_STACK);
    if (rc == 0) rc = pthread_create(&j->th, &a, ruu_worker_main, j);
    pthread_attr_destroy(&a);
  }
  if (rc != 0) {
    const char* m = "could not start the worker thread";
    j->msg = (char*)malloc(strlen(m) + 1);
    if (j->msg) memcpy(j->msg, m, strlen(m) + 1);
    j->status = 2;
    if (epk) ruu_ep_close(arg, epk);
  } else j->started = 1;
  return j;
}
int64_t ruu_rt_join_int64(void* h, const char* file, int32_t line, int32_t col) {
  struct ruu_job* j = (struct ruu_job*)h;
  if (!j || j->joined) ruu_rt_trap(file, line, col, "concurrency", "join handle is invalid or already joined");
  j->joined = 1;
  if (j->started) pthread_join(j->th, 0);
  if (j->status != 1) {
    char buf[700];
    snprintf(buf, sizeof buf, "worker failed: %s", j->msg ? j->msg : "worker exited without returning");
    free(j->msg); j->msg = 0;
    ruu_rt_trap(file, line, col, "concurrency", buf);
  }
  return j->result;
}

// ---- int64 channels, atomics, mutexes ----
// A channel is a bounded ring buffer under one pthread mutex with two condition variables. Each endpoint
// is a small record owned by one thread at a time (moving it into a worker is a plain pointer hand-over;
// the checker rejects use after a move). Receivers drain the buffer after every sender has closed, then
// trap on disconnect; a send traps once the receiver has closed. Blocking waits re-check their state in a
// loop, so a close wakes every waiter. Traps are raised after the lock is released.
struct ruu_chan {
  pthread_mutex_t mu; pthread_cond_t ne, nf;
  int64_t cap, head, count, senders; int recv_open, refs; int64_t* buf;
  int msg; int64_t ring, used; /* string and bytes channels: payload kind (0 for int64), byte ring size, bytes in use */
};
struct ruu_ep { struct ruu_chan* ch; int kind; int active; };
static char* std_opt_i64(int64_t v);
static struct ruu_ep* ruu_ep_new(struct ruu_chan* c, int kind) {
  struct ruu_ep* e = (struct ruu_ep*)ruu_xmalloc(sizeof(struct ruu_ep));
  e->ch = c; e->kind = kind; e->active = 1;
  return e;
}
void* ruu_rt_chan_new(int64_t cap, const char* file, int32_t line, int32_t col) {
  if (cap < 1 || cap > 1048576) ruu_rt_trap(file, line, col, "concurrency", "channel capacity must be between 1 and 1048576");
  struct ruu_chan* c = (struct ruu_chan*)ruu_xmalloc(sizeof(struct ruu_chan));
  pthread_mutex_init(&c->mu, 0); pthread_cond_init(&c->ne, 0); pthread_cond_init(&c->nf, 0);
  c->cap = cap; c->head = 0; c->count = 0; c->senders = 1; c->recv_open = 1; c->refs = 2;
  c->buf = (int64_t*)ruu_xmalloc((size_t)cap * 8);
  c->msg = 0; c->ring = 0; c->used = 0;
  void** pair = (void**)ruu_rt_alloc(16);
  pair[0] = ruu_ep_new(c, 1); pair[1] = ruu_ep_new(c, 2);
  return pair;
}
static struct ruu_ep* ruu_ep_chk(void* h, int kind, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = (struct ruu_ep*)h;
  if (!e || !e->active || e->kind != kind) ruu_rt_trap(file, line, col, "concurrency", "channel endpoint is invalid or moved");
  return e;
}
static void ruu_ep_close(void* h, int kind) {
  struct ruu_ep* e = (struct ruu_ep*)h;
  if (!e || !e->active || e->kind != kind) return;
  e->active = 0;
  struct ruu_chan* c = e->ch;
  pthread_mutex_lock(&c->mu);
  if (kind == 1) c->senders--; else c->recv_open = 0;
  pthread_cond_broadcast(&c->ne); pthread_cond_broadcast(&c->nf);
  int last = --c->refs == 0;
  pthread_mutex_unlock(&c->mu);
  if (last) { pthread_mutex_destroy(&c->mu); pthread_cond_destroy(&c->ne); pthread_cond_destroy(&c->nf); if (c->msg) for (int64_t i = 0; i < c->count; i++) free((void*)(intptr_t)c->buf[(c->head + i) % c->cap]); free(c->buf); free(c); }
}
void ruu_rt_chan_close(void* h, int32_t kind) { ruu_ep_close(h, kind); }
void* ruu_rt_chan_clone_sender(void* h, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = ruu_ep_chk(h, 1, file, line, col);
  pthread_mutex_lock(&e->ch->mu); e->ch->senders++; e->ch->refs++; pthread_mutex_unlock(&e->ch->mu);
  return ruu_ep_new(e->ch, 1);
}
void ruu_rt_chan_send(void* h, int64_t v, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = ruu_ep_chk(h, 1, file, line, col);
  struct ruu_chan* c = e->ch; const char* err = 0;
  pthread_mutex_lock(&c->mu);
  for (;;) {
    if (!c->recv_open) { err = "channel receiver disconnected"; break; }
    if (c->count < c->cap) { c->buf[(c->head + c->count) % c->cap] = v; c->count++; pthread_cond_broadcast(&c->ne); break; }
    pthread_cond_wait(&c->nf, &c->mu);
  }
  pthread_mutex_unlock(&c->mu);
  if (err) ruu_rt_trap(file, line, col, "concurrency", err);
}
int64_t ruu_rt_chan_recv(void* h, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = ruu_ep_chk(h, 2, file, line, col);
  struct ruu_chan* c = e->ch; const char* err = 0; int64_t v = 0;
  pthread_mutex_lock(&c->mu);
  for (;;) {
    if (c->count) { v = c->buf[c->head]; c->head = (c->head + 1) % c->cap; c->count--; pthread_cond_broadcast(&c->nf); break; }
    if (c->senders <= 0) { err = "channel sender disconnected"; break; }
    pthread_cond_wait(&c->ne, &c->mu);
  }
  pthread_mutex_unlock(&c->mu);
  if (err) ruu_rt_trap(file, line, col, "concurrency", err);
  return v;
}
int32_t ruu_rt_chan_try_send(void* h, int64_t v, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = ruu_ep_chk(h, 1, file, line, col);
  struct ruu_chan* c = e->ch; const char* err = 0; int ok = 0;
  pthread_mutex_lock(&c->mu);
  if (!c->recv_open) err = "channel receiver disconnected";
  else if (c->count < c->cap) { c->buf[(c->head + c->count) % c->cap] = v; c->count++; pthread_cond_broadcast(&c->ne); ok = 1; }
  pthread_mutex_unlock(&c->mu);
  if (err) ruu_rt_trap(file, line, col, "concurrency", err);
  return ok;
}
void* ruu_rt_chan_try_recv(void* h, const char* file, int32_t line, int32_t col) {
  struct ruu_ep* e = ruu_ep_chk(h, 2, file, line, col);
  struct ruu_chan* c = e->ch; const char* err = 0; int got = 0; int64_t v = 0;
  pthread_mutex_lock(&c->mu);
  if (c->count) { v = c->buf[c->head]; c->head = (c->head + 1) % c->cap; c->count--; pthread_cond_broadcast(&c->nf); got = 1; }
  else if (c->senders <= 0) err = "channel sender disconnected";
  pthread_mutex_unlock(&c->mu);
  if (err) ruu_rt_trap(file, line, col, "concurrency", err);
  return got ? (void*)std_opt_i64(v) : (void*)0;
}
// String and bytes channels share the endpoint, clone and close code above. The buffer holds pointers to
// message blocks (a string is a NUL-terminated copy, bytes are a u64 length then the data). The byte ring
// is clamp(capacity * 1024, 64 KiB, 16 MiB) and a message costs its length plus 4, as in the interpreter:
// a send waits while the count or the free bytes would be exceeded, and a message that can never fit traps.
static int64_t ruu_msg_len(const char* p, int kind) {
  if (kind == 1) return (int64_t)strlen(p);
  int64_t n; memcpy(&n, p, 8); return n;
}
void* ruu_rt_copy_str(const char* s) {
  size_t n = strlen(s);
  char* r = (char*)ruu_xmalloc(n + 1);
  memcpy(r, s, n + 1);
  return r;
}
void* ruu_rt_copy_bytes(const char* b) {
  int64_t n; memcpy(&n, b, 8);
  char* r = (char*)ruu_xmalloc((size_t)n + 9);
  memcpy(r, b, (size_t)n + 8);
  return r;
}
void* ruu_rt_mchan_new(int64_t cap, const char* file, int32_t line, int32_t col, int32_t kind) {
  struct ruu_ep** pair = (struct ruu_ep**)ruu_rt_chan_new(cap, file, line, col);
  struct ruu_chan* c = pair[0]->ch;
  int64_t ring = cap * 1024;
  if (ring < 65536) ring = 65536;
  if (ring > 16777216) ring = 16777216;
  c->msg = kind; c->ring = ring; c->used = 0;
  return pair;
}
static int ruu_mchan_put(struct ruu_ep* e, void* m, int kind, int block, const char* file, int32_t line, int32_t col) {
  struct ruu_chan* c = e->ch; const char* err = 0; char buf[160]; int ok = 0;
  int64_t n = ruu_msg_len((const char*)m, kind), cost = n + 4;
  void* copy = kind == 1 ? ruu_rt_copy_str((const char*)m) : ruu_rt_copy_bytes((const char*)m);
  pthread_mutex_lock(&c->mu);
  for (;;) {
    if (!c->recv_open) { err = "channel receiver disconnected"; break; }
    if (cost > c->ring) {
      snprintf(buf, sizeof buf, "message of %lld bytes exceeds the channel limit of %lld bytes", (long long)n, (long long)(c->ring - 4));
      err = buf; break;
    }
    if (c->count < c->cap && c->ring - c->used >= cost) {
      c->buf[(c->head + c->count) % c->cap] = (int64_t)(intptr_t)copy; c->count++; c->used += cost;
      pthread_cond_broadcast(&c->ne); ok = 1; break;
    }
    if (!block) break;
    pthread_cond_wait(&c->nf, &c->mu);
  }
  pthread_mutex_unlock(&c->mu);
  if (err) { free(copy); ruu_rt_trap(file, line, col, "concurrency", err); }
  if (!ok) free(copy);
  return ok;
}
void ruu_rt_mchan_send(void* h, void* m, const char* file, int32_t line, int32_t col, int32_t kind) {
  ruu_mchan_put(ruu_ep_chk(h, 1, file, line, col), m, kind, 1, file, line, col);
}
int32_t ruu_rt_mchan_try_send(void* h, void* m, const char* file, int32_t line, int32_t col, int32_t kind) {
  return ruu_mchan_put(ruu_ep_chk(h, 1, file, line, col), m, kind, 0, file, line, col);
}
static void* ruu_mchan_take(struct ruu_ep* e, int block, int* got, const char* file, int32_t line, int32_t col) {
  struct ruu_chan* c = e->ch; const char* err = 0; void* m = 0;
  pthread_mutex_lock(&c->mu);
  for (;;) {
    if (c->count) {
      m = (void*)(intptr_t)c->buf[c->head]; c->head = (c->head + 1) % c->cap; c->count--;
      c->used -= ruu_msg_len((const char*)m, c->msg) + 4;
      pthread_cond_broadcast(&c->nf); break;
    }
    if (c->senders <= 0) { err = "channel sender disconnected"; break; }
    if (!block) break;
    pthread_cond_wait(&c->ne, &c->mu);
  }
  pthread_mutex_unlock(&c->mu);
  if (err) ruu_rt_trap(file, line, col, "concurrency", err);
  *got = m != 0;
  return m;
}
void* ruu_rt_mchan_recv(void* h, const char* file, int32_t line, int32_t col) {
  int got;
  return ruu_mchan_take(ruu_ep_chk(h, 2, file, line, col), 1, &got, file, line, col);
}
void* ruu_rt_mchan_try_recv(void* h, const char* file, int32_t line, int32_t col) {
  int got;
  void* m = ruu_mchan_take(ruu_ep_chk(h, 2, file, line, col), 0, &got, file, line, col);
  return got ? (void*)std_opt_i64((int64_t)(intptr_t)m) : (void*)0;
}
// atomic_int64 and mutex_int64 share one cell; clones share the pointer (the cell is never freed).
struct ruu_cell { int64_t v; pthread_mutex_t mu; int poisoned; };
void* ruu_rt_cell_new(int64_t v) {
  struct ruu_cell* c = (struct ruu_cell*)ruu_xmalloc(sizeof(struct ruu_cell));
  c->v = v; c->poisoned = 0; pthread_mutex_init(&c->mu, 0);
  return c;
}
int64_t ruu_rt_atomic_load(void* h) { return __atomic_load_n(&((struct ruu_cell*)h)->v, __ATOMIC_SEQ_CST); }
void ruu_rt_atomic_store(void* h, int64_t v) { __atomic_store_n(&((struct ruu_cell*)h)->v, v, __ATOMIC_SEQ_CST); }
int64_t ruu_rt_atomic_add(void* h, int64_t d) { // wraps at int64 width, returns the previous value
  return (int64_t)__atomic_fetch_add((uint64_t*)&((struct ruu_cell*)h)->v, (uint64_t)d, __ATOMIC_SEQ_CST);
}
int64_t ruu_rt_mutex_update(void* h, int64_t (*fn)(int64_t), const char* file, int32_t line, int32_t col) {
  struct ruu_cell* c = (struct ruu_cell*)h;
  pthread_mutex_lock(&c->mu);
  if (c->poisoned) { pthread_mutex_unlock(&c->mu); ruu_rt_trap(file, line, col, "concurrency", "mutex poisoned"); }
  struct ruu_lockrec rec; rec.mu = &c->mu; rec.poison = &c->poisoned; rec.prev = ruu_locks;
  ruu_locks = &rec;
  int64_t v = 0;
  if (setjmp(rec.jb) == 0) v = fn(c->v);
  else { // the callback trapped: poison, unlock, and report at this call like the interpreter does
    ruu_locks = rec.prev; c->poisoned = 1; pthread_mutex_unlock(&c->mu);
    ruu_rt_trap(file, line, col, "concurrency", rec.buf);
  }
  ruu_locks = rec.prev;
  c->v = v;
  pthread_mutex_unlock(&c->mu);
  return v;
}
// AtomicBool: the same cell, the value is 0 or 1. swap and compare_swap return the previous value.
void* ruu_rt_abool_new(int32_t v) { return ruu_rt_cell_new(v ? 1 : 0); }
int32_t ruu_rt_abool_load(void* h) { return __atomic_load_n(&((struct ruu_cell*)h)->v, __ATOMIC_SEQ_CST) != 0; }
void ruu_rt_abool_store(void* h, int32_t v) { __atomic_store_n(&((struct ruu_cell*)h)->v, (int64_t)(v ? 1 : 0), __ATOMIC_SEQ_CST); }
int32_t ruu_rt_abool_swap(void* h, int32_t v) { return __atomic_exchange_n(&((struct ruu_cell*)h)->v, (int64_t)(v ? 1 : 0), __ATOMIC_SEQ_CST) != 0; }
int32_t ruu_rt_abool_cas(void* h, int32_t expected, int32_t v) {
  int64_t e = expected ? 1 : 0;
  __atomic_compare_exchange_n(&((struct ruu_cell*)h)->v, &e, (int64_t)(v ? 1 : 0), 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST);
  return e != 0;
}
// mutex_try_update: like mutex_update, but gives up with none at once when the lock is held.
void* ruu_rt_mutex_try_update(void* h, int64_t (*fn)(int64_t), const char* file, int32_t line, int32_t col) {
  struct ruu_cell* c = (struct ruu_cell*)h;
  if (pthread_mutex_trylock(&c->mu) != 0) return (void*)0;
  if (c->poisoned) { pthread_mutex_unlock(&c->mu); ruu_rt_trap(file, line, col, "concurrency", "mutex poisoned"); }
  struct ruu_lockrec rec; rec.mu = &c->mu; rec.poison = &c->poisoned; rec.prev = ruu_locks;
  ruu_locks = &rec;
  int64_t v = 0;
  if (setjmp(rec.jb) == 0) v = fn(c->v);
  else {
    ruu_locks = rec.prev; c->poisoned = 1; pthread_mutex_unlock(&c->mu);
    ruu_rt_trap(file, line, col, "concurrency", rec.buf);
  }
  ruu_locks = rec.prev;
  c->v = v;
  pthread_mutex_unlock(&c->mu);
  return (void*)std_opt_i64(v);
}
#else
static void ruu_main_only(const char* what) { (void)what; }
#endif

// ---- arbitrary-precision integers for decimals ----
// Sign and magnitude, 32-bit limbs, little endian. A Big is never copied by value (its limbs may
// point into its own inline buffer). Results never alias their operands.
#define BIG_INL 10
typedef struct { int neg; int n; int cap; uint32_t* d; uint32_t inl[BIG_INL]; } Big;
static void big_init(Big* b) { b->neg = 0; b->n = 0; b->cap = BIG_INL; b->d = b->inl; }
static void big_free(Big* b) { if (b->d != b->inl) free(b->d); big_init(b); }
static void big_reserve(Big* b, int cap) {
  if (cap <= b->cap) return;
  uint32_t* nd = (uint32_t*)malloc((size_t)cap * 4);
  if (!nd) ruu_rt_trap("<runtime>", 0, 0, "std", "out of memory");
  if (b->n) memcpy(nd, b->d, (size_t)b->n * 4);
  if (b->d != b->inl) free(b->d);
  b->d = nd; b->cap = cap;
}
static void big_trim(Big* b) { while (b->n > 0 && b->d[b->n - 1] == 0) b->n--; if (b->n == 0) b->neg = 0; }
static void big_set_u128(Big* b, unsigned __int128 v, int neg) {
  b->n = 0;
  while (v) { b->d[b->n++] = (uint32_t)v; v >>= 32; }
  b->neg = b->n ? neg : 0;
}
static void big_set_i128(Big* b, __int128 v) {
  if (v < 0) big_set_u128(b, (unsigned __int128)(-(v + 1)) + 1, 1); else big_set_u128(b, (unsigned __int128)v, 0);
}
static void big_copy(Big* r, const Big* a) { big_reserve(r, a->n); memcpy(r->d, a->d, (size_t)a->n * 4); r->n = a->n; r->neg = a->neg; }
// Does the value fit a signed 128-bit integer? If so, store it in *out.
static int big_to_i128(const Big* a, __int128* out) {
  if (a->n > 4) return 0;
  unsigned __int128 m = 0;
  for (int i = a->n - 1; i >= 0; i--) m = (m << 32) | a->d[i];
  if (a->neg) {
    if (m > ((unsigned __int128)1 << 127)) return 0;
    *out = (__int128)(0 - m);
  } else {
    if (m > (((unsigned __int128)1 << 127) - 1)) return 0;
    *out = (__int128)m;
  }
  return 1;
}
static int mag_cmp(const Big* a, const Big* b) {
  if (a->n != b->n) return a->n < b->n ? -1 : 1;
  for (int i = a->n - 1; i >= 0; i--) if (a->d[i] != b->d[i]) return a->d[i] < b->d[i] ? -1 : 1;
  return 0;
}
static void mag_add(Big* r, const Big* a, const Big* b) {
  const Big* x = a->n >= b->n ? a : b; const Big* y = a->n >= b->n ? b : a;
  big_reserve(r, x->n + 1);
  uint64_t c = 0;
  for (int i = 0; i < x->n; i++) { c += (uint64_t)x->d[i] + (i < y->n ? y->d[i] : 0); r->d[i] = (uint32_t)c; c >>= 32; }
  r->n = x->n;
  if (c) r->d[r->n++] = (uint32_t)c;
}
// a >= b in magnitude
static void mag_sub(Big* r, const Big* a, const Big* b) {
  big_reserve(r, a->n);
  int64_t br = 0;
  for (int i = 0; i < a->n; i++) {
    int64_t t = (int64_t)a->d[i] - (i < b->n ? b->d[i] : 0) - br;
    if (t < 0) { t += ((int64_t)1 << 32); br = 1; } else br = 0;
    r->d[i] = (uint32_t)t;
  }
  r->n = a->n;
  while (r->n > 0 && r->d[r->n - 1] == 0) r->n--;
}
static void big_add(Big* r, const Big* a, const Big* b) {
  if (a->neg == b->neg) { mag_add(r, a, b); r->neg = a->neg; }
  else {
    int c = mag_cmp(a, b);
    if (c == 0) { r->n = 0; }
    else if (c > 0) { mag_sub(r, a, b); r->neg = a->neg; }
    else { mag_sub(r, b, a); r->neg = b->neg; }
  }
  big_trim(r);
}
static void big_sub(Big* r, const Big* a, const Big* b) {
  Big nb; big_init(&nb); nb.d = b->d; nb.n = b->n; nb.cap = b->cap; nb.neg = b->n ? !b->neg : 0;
  big_add(r, a, &nb);
}
static void big_mul(Big* r, const Big* a, const Big* b) {
  if (a->n == 0 || b->n == 0) { r->n = 0; r->neg = 0; return; }
  big_reserve(r, a->n + b->n);
  memset(r->d, 0, (size_t)(a->n + b->n) * 4);
  for (int i = 0; i < a->n; i++) {
    uint64_t c = 0;
    for (int j = 0; j < b->n; j++) { c += (uint64_t)a->d[i] * b->d[j] + r->d[i + j]; r->d[i + j] = (uint32_t)c; c >>= 32; }
    r->d[i + b->n] = (uint32_t)c;
  }
  r->n = a->n + b->n;
  r->neg = a->neg != b->neg;
  big_trim(r);
}
// r = a * m + add (magnitude, in place)
static void big_mul_small_add(Big* a, uint32_t m, uint32_t add) {
  uint64_t c = add;
  for (int i = 0; i < a->n; i++) { c += (uint64_t)a->d[i] * m; a->d[i] = (uint32_t)c; c >>= 32; }
  if (c) { big_reserve(a, a->n + 1); a->d[a->n++] = (uint32_t)c; }
}
// a /= m in place (magnitude); returns the remainder
static uint32_t big_div_small(Big* a, uint32_t m) {
  uint64_t rem = 0;
  for (int i = a->n - 1; i >= 0; i--) { uint64_t cur = (rem << 32) | a->d[i]; a->d[i] = (uint32_t)(cur / m); rem = cur % m; }
  while (a->n > 0 && a->d[a->n - 1] == 0) a->n--;
  return (uint32_t)rem;
}
// Truncating division (quotient rounds toward zero, remainder takes the dividend's sign), like BigInt.
// q and r may be NULL. b must not be zero.
static void big_divmod(Big* q, Big* r, const Big* a, const Big* b) {
  Big qq, rr; big_init(&qq); big_init(&rr);
  if (mag_cmp(a, b) < 0) { big_copy(&rr, a); }
  else if (b->n == 1) {
    big_copy(&qq, a); qq.neg = 0;
    uint32_t rem = big_div_small(&qq, b->d[0]);
    big_set_u128(&rr, rem, 0);
  } else {
    // Knuth algorithm D
    int s = __builtin_clz(b->d[b->n - 1]);
    int n = b->n, m = a->n - b->n;
    uint32_t* v = (uint32_t*)malloc((size_t)n * 4);
    uint32_t* u = (uint32_t*)malloc((size_t)(a->n + 1) * 4);
    for (int i = n - 1; i > 0; i--) v[i] = s ? (b->d[i] << s) | (b->d[i - 1] >> (32 - s)) : b->d[i];
    v[0] = b->d[0] << s;
    u[a->n] = s ? a->d[a->n - 1] >> (32 - s) : 0;
    for (int i = a->n - 1; i > 0; i--) u[i] = s ? (a->d[i] << s) | (a->d[i - 1] >> (32 - s)) : a->d[i];
    u[0] = a->d[0] << s;
    big_reserve(&qq, m + 1); qq.n = m + 1;
    for (int j = m; j >= 0; j--) {
      uint64_t num = ((uint64_t)u[j + n] << 32) | u[j + n - 1];
      uint64_t qhat = num / v[n - 1], rhat = num % v[n - 1];
      while (qhat >= ((uint64_t)1 << 32) || qhat * v[n - 2] > (((uint64_t)rhat << 32) | u[j + n - 2])) {
        qhat--; rhat += v[n - 1];
        if (rhat >= ((uint64_t)1 << 32)) break;
      }
      int64_t borrow = 0; uint64_t carry = 0;
      for (int i = 0; i < n; i++) {
        uint64_t p = qhat * v[i] + carry; carry = p >> 32;
        int64_t t = (int64_t)u[i + j] - borrow - (int64_t)(uint32_t)p;
        if (t < 0) { t += ((int64_t)1 << 32); borrow = 1; } else borrow = 0;
        u[i + j] = (uint32_t)t;
      }
      int64_t t = (int64_t)u[j + n] - borrow - (int64_t)carry;
      if (t < 0) { t += ((int64_t)1 << 32); borrow = 1; } else borrow = 0;
      u[j + n] = (uint32_t)t;
      if (borrow) {
        qhat--;
        uint64_t c = 0;
        for (int i = 0; i < n; i++) { c += (uint64_t)u[i + j] + v[i]; u[i + j] = (uint32_t)c; c >>= 32; }
        u[j + n] += (uint32_t)c;
      }
      qq.d[j] = (uint32_t)qhat;
    }
    big_reserve(&rr, n);
    for (int i = 0; i < n; i++) rr.d[i] = s ? (u[i] >> s) | ((uint64_t)u[i + 1] << (32 - s)) : u[i];
    rr.n = n;
    free(u); free(v);
  }
  qq.neg = a->neg != b->neg; rr.neg = a->neg;
  big_trim(&qq); big_trim(&rr);
  if (q) { big_free(q); big_copy(q, &qq); }
  if (r) { big_free(r); big_copy(r, &rr); }
  big_free(&qq); big_free(&rr);
}
static void big_pow10(Big* r, int64_t n) {
  big_set_u128(r, 1, 0);
  while (n >= 9) { big_mul_small_add(r, 1000000000u, 0); n -= 9; }
  uint32_t m = 1; while (n-- > 0) m *= 10;
  if (m > 1) big_mul_small_add(r, m, 0);
}
// Decimal text of the value, with a leading '-' when negative. Caller frees.
static char* big_to_str(const Big* a) {
  if (a->n == 0) { char* z = (char*)malloc(2); z[0] = '0'; z[1] = 0; return z; }
  Big t; big_init(&t); big_copy(&t, a);
  size_t cap = ((size_t)a->n * 32 / 29 + 3) * 9 + 3, len = 0;
  char* rev = (char*)malloc(cap);
  while (t.n > 0) {
    uint32_t chunk = big_div_small(&t, 1000000000u);
    for (int i = 0; i < 9; i++) { rev[len++] = (char)('0' + chunk % 10); chunk /= 10; }
  }
  while (len > 1 && rev[len - 1] == '0') len--;
  char* out = (char*)malloc(len + 2);
  size_t o = 0;
  if (a->neg) out[o++] = '-';
  for (size_t i = len; i > 0; i--) out[o++] = rev[i - 1];
  out[o] = 0;
  free(rev); big_free(&t);
  return out;
}
// From ASCII digits (no sign).
static void big_set_digits(Big* r, const char* s, size_t n, int neg) {
  r->n = 0; r->neg = 0;
  size_t i = 0;
  while (i < n) {
    size_t k = n - i < 9 ? n - i : 9;
    uint32_t chunk = 0, mul = 1;
    for (size_t j = 0; j < k; j++) { chunk = chunk * 10 + (uint32_t)(s[i + j] - '0'); mul *= 10; }
    big_mul_small_add(r, mul, chunk);
    i += k;
  }
  big_trim(r);
  r->neg = r->n ? neg : 0;
}
static int big_cmp(const Big* a, const Big* b) {
  if (a->neg != b->neg) return a->neg ? -1 : 1;
  int c = mag_cmp(a, b);
  return a->neg ? -c : c;
}

// ---- decimals ----
// Layout: bytes [0,16) the unscaled value, [16,24) scale, [24,32) flags (bit 0 money, bit 1 big).
// A value that fits a signed 128-bit integer is stored in the first 16 bytes. A larger one is
// stored as a pointer to its 32-bit limbs at [0,8), the limb count at [8,12) and the sign at
// [12,16). Every operation computes with Big, so decimals have no size limit, like the
// interpreter's BigInt.

#define DEC_MAX_SCALE 38

static __int128 dec_u(const char* d) { __int128 u; memcpy(&u, d, 16); return u; }
static int64_t dec_s(const char* d) { int64_t s; memcpy(&s, d + 16, 8); return s; }
static int64_t dec_flags(const char* d) { int64_t m; memcpy(&m, d + 24, 8); return m; }
static int64_t dec_m(const char* d) { return dec_flags(d) & 1; }
static int dec_isbig(const char* d) { return (dec_flags(d) >> 1) & 1; }

static char* dec_new(__int128 u, int64_t s, int64_t m) {
  char* d = (char*)malloc(32);
  int64_t f = m & 1;
  memcpy(d, &u, 16);
  memcpy(d + 16, &s, 8);
  memcpy(d + 24, &f, 8);
  return d;
}

static void dec_load(Big* b, const char* d) {
  if (!dec_isbig(d)) { big_set_i128(b, dec_u(d)); return; }
  uint64_t p; int32_t n, neg;
  memcpy(&p, d, 8); memcpy(&n, d + 8, 4); memcpy(&neg, d + 12, 4);
  big_reserve(b, n);
  memcpy(b->d, (const void*)(uintptr_t)p, (size_t)n * 4);
  b->n = n; b->neg = neg;
}

static char* dec_make(const Big* b, int64_t s, int64_t m) {
  __int128 v;
  if (big_to_i128(b, &v)) return dec_new(v, s, m);
  char* d = (char*)malloc(32);
  uint32_t* limbs = (uint32_t*)malloc((size_t)b->n * 4);
  memcpy(limbs, b->d, (size_t)b->n * 4);
  uint64_t p = (uint64_t)(uintptr_t)limbs;
  int32_t n = b->n, neg = b->neg;
  int64_t f = (m & 1) | 2;
  memcpy(d, &p, 8); memcpy(d + 8, &n, 4); memcpy(d + 12, &neg, 4);
  memcpy(d + 16, &s, 8); memcpy(d + 24, &f, 8);
  return d;
}

// r = a * 10^scale (scale >= 0); r must not alias a.
static void dec_scale_big(Big* r, const Big* a, int64_t scale) {
  if (scale <= 0) { big_copy(r, a); return; }
  Big p; big_init(&p);
  big_pow10(&p, scale);
  big_mul(r, a, &p);
  big_free(&p);
}

char* ruu_rt_dec_lit(__int128 u, int64_t s, int64_t m) { return dec_new(u, s, m); }
// A literal wider than 128 bits: the digits, an optional leading '-'.
char* ruu_rt_dec_lit_str(const char* digits, int64_t s, int64_t m) {
  Big b; big_init(&b);
  int neg = digits[0] == '-';
  const char* p = digits + neg;
  big_set_digits(&b, p, strlen(p), neg);
  char* d = dec_make(&b, s, m);
  big_free(&b);
  return d;
}

char* ruu_rt_dec_neg(const char* a) {
  if (!dec_isbig(a)) {
    __int128 u = dec_u(a);
    if (u != -((__int128)(((unsigned __int128)1 << 127) - 1)) - 1) return dec_new(-u, dec_s(a), dec_m(a));
  }
  Big b; big_init(&b); dec_load(&b, a);
  if (b.n) b.neg = !b.neg;
  char* d = dec_make(&b, dec_s(a), dec_m(a));
  big_free(&b);
  return d;
}

char* ruu_rt_dec_with_money(const char* a, int64_t m) {
  if (!dec_isbig(a)) return dec_new(dec_u(a), dec_s(a), m);
  Big b; big_init(&b); dec_load(&b, a);
  char* d = dec_make(&b, dec_s(a), m);
  big_free(&b);
  return d;
}

char* ruu_rt_dec_from_i64(int64_t v, const char* ty, int64_t money) {
  (void)ty;
  return dec_new((__int128)v, 0, money);
}

// n / d rounded by the named rule; matches the interpreter's roundDiv case for case. The
// result is in q (distinct from n and d).
static void round_div_big(Big* q, const Big* n, const Big* d, const char* mode, const char* file, int32_t line, int32_t col) {
  Big r; big_init(&r);
  big_divmod(q, &r, n, d);
  if (r.n == 0) { big_free(&r); return; }
  int sign = (n->neg != d->neg) ? -1 : 1;
  int bump;
  if (strcmp(mode, "down") == 0) bump = 0;
  else if (strcmp(mode, "up") == 0) bump = 1;
  else if (strcmp(mode, "floor") == 0) bump = sign < 0;
  else if (strcmp(mode, "ceil") == 0) bump = sign > 0;
  else if (strcmp(mode, "half_up") == 0 || strcmp(mode, "half_down") == 0 || strcmp(mode, "half_even") == 0) {
    Big twice, den; big_init(&twice); big_init(&den);
    big_copy(&twice, &r); twice.neg = 0; big_mul_small_add(&twice, 2, 0);
    big_copy(&den, d); den.neg = 0;
    int c = mag_cmp(&twice, &den);
    if (strcmp(mode, "half_up") == 0) bump = c >= 0;
    else if (strcmp(mode, "half_down") == 0) bump = c > 0;
    else bump = c > 0 || (c == 0 && q->n > 0 && (q->d[0] & 1));
    big_free(&twice); big_free(&den);
  } else {
    char msg[160];
    snprintf(msg, sizeof msg, "unknown rounding mode \"%s\"", mode);
    big_free(&r);
    ruu_rt_trap(file, line, col, "arith", msg);
    return;
  }
  if (bump) {
    Big one, t; big_init(&one); big_init(&t);
    big_set_i128(&one, sign);
    big_add(&t, q, &one);
    big_free(q); big_copy(q, &t);
    big_free(&one); big_free(&t);
  }
  big_free(&r);
}

// opcodes: 0 +  1 -  2 *  3 /
char* ruu_rt_dec_op(int32_t op, const char* l, const char* r,
                    const char* file, int32_t line, int32_t col) {
  int64_t ls = dec_s(l), rs = dec_s(r);
  int64_t m = (dec_m(l) || dec_m(r)) ? 1 : 0;
  Big a, b, out; big_init(&a); big_init(&b); big_init(&out);
  dec_load(&a, l); dec_load(&b, r);
  int64_t scale;
  if (op == 2) {
    big_mul(&out, &a, &b);
    scale = ls + rs;
  } else if (op == 0 || op == 1) {
    scale = ls > rs ? ls : rs;
    Big x, y; big_init(&x); big_init(&y);
    dec_scale_big(&x, &a, scale - ls);
    dec_scale_big(&y, &b, scale - rs);
    if (op == 0) big_add(&out, &x, &y); else big_sub(&out, &x, &y);
    big_free(&x); big_free(&y);
  } else if (op == 3) {
    scale = (ls > rs ? ls : rs) + 6;
    if (b.n == 0) { big_free(&a); big_free(&b); big_free(&out); ruu_rt_trap(file, line, col, "divzero", "division by zero"); }
    Big num, den; big_init(&num); big_init(&den);
    dec_scale_big(&num, &a, rs + scale);
    dec_scale_big(&den, &b, ls);
    round_div_big(&out, &num, &den, "half_even", file, line, col);
    big_free(&num); big_free(&den);
  } else {
    ruu_rt_trap(file, line, col, "internal", "bad decimal operator");
    return 0;
  }
  char* res = dec_make(&out, scale, m);
  big_free(&a); big_free(&b); big_free(&out);
  return res;
}

int32_t ruu_rt_dec_cmp(const char* l, const char* r) {
  if (!dec_isbig(l) && !dec_isbig(r) && dec_s(l) == dec_s(r)) {
    __int128 a = dec_u(l), b = dec_u(r);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  Big a, b; big_init(&a); big_init(&b);
  dec_load(&a, l); dec_load(&b, r);
  int c;
  if (a.neg != b.neg) c = a.neg ? -1 : 1;
  else if (a.n == 0 && b.n == 0) c = 0;
  else {
    int64_t ls = dec_s(l), rs = dec_s(r), s = ls > rs ? ls : rs;
    Big x, y; big_init(&x); big_init(&y);
    dec_scale_big(&x, &a, s - ls);
    dec_scale_big(&y, &b, s - rs);
    c = big_cmp(&x, &y);
    big_free(&x); big_free(&y);
  }
  big_free(&a); big_free(&b);
  return c;
}

char* ruu_rt_dec_to_string(const char* d) {
  Big u; big_init(&u); dec_load(&u, d);
  int64_t s = dec_s(d);
  int neg = u.neg;
  u.neg = 0;
  char* digits = big_to_str(&u);
  big_free(&u);
  int64_t nd = (int64_t)strlen(digits);
  int64_t ip = nd - s;
  size_t cap = (size_t)nd + (ip <= 0 ? (size_t)(-ip) : 0) + 8;
  char* out = (char*)malloc(cap);
  int64_t o = 0;
  if (neg) out[o++] = '-';
  if (s == 0) {
    memcpy(out + o, digits, (size_t)nd + 1);
  } else {
    if (ip <= 0) {
      out[o++] = '0';
      out[o++] = '.';
      for (int64_t i = 0; i < -ip; i++) out[o++] = '0';
      memcpy(out + o, digits, (size_t)nd);
      o += nd;
    } else {
      memcpy(out + o, digits, (size_t)ip);
      o += ip;
      out[o++] = '.';
      memcpy(out + o, digits + ip, (size_t)s);
      o += s;
    }
    out[o] = 0;
  }
  char* res = dup_range(out, strlen(out));
  free(out); free(digits);
  return res;
}

// decimal -> double: Number(u) / 10^s, as the interpreter's castToFloat does. Number() of a
// BigInt rounds to nearest, which strtod does for the digit text.
double ruu_rt_dec_to_f64(const char* d) {
  int64_t s = dec_s(d);
  if (!dec_isbig(d) && s >= 0 && s <= 22) {
    __int128 u = dec_u(d);
    __int128 a = u < 0 ? -u : u;
    if (a < ((__int128)1 << 53)) {
      static const double p10[23] = {1e0,1e1,1e2,1e3,1e4,1e5,1e6,1e7,1e8,1e9,1e10,1e11,1e12,1e13,1e14,1e15,1e16,1e17,1e18,1e19,1e20,1e21,1e22};
      return (double)(int64_t)u / p10[s];
    }
  }
  Big u; big_init(&u); dec_load(&u, d);
  char* t = big_to_str(&u);
  big_free(&u);
  double du = strtod(t, NULL);
  free(t);
  char e[40];
  snprintf(e, sizeof e, "1e%lld", (long long)s);
  return du / strtod(e, NULL);
}

static void dec_int_overflow(const Big* v, const char* ty, const char* file, int32_t line, int32_t col) {
  char* num = big_to_str(v);
  size_t n = strlen(num) + strlen(ty) + 48;
  char* msg = (char*)malloc(n);
  snprintf(msg, n, "integer overflow: %s does not fit in %s", num, ty);
  free(num);
  ruu_rt_trap(file, line, col, "overflow", msg);
}

// decimal -> int: truncate toward zero, then fit, as the interpreter does.
int64_t ruu_rt_dec_to_int(const char* d, const char* ty, const char* file, int32_t line, int32_t col) {
  Big u, p, q; big_init(&u); big_init(&p); big_init(&q);
  dec_load(&u, d);
  big_pow10(&p, dec_s(d));
  big_divmod(&q, NULL, &u, &p);
  __int128 v;
  if (!big_to_i128(&q, &v)) dec_int_overflow(&q, ty, file, line, col);
  big_free(&u); big_free(&p); big_free(&q);
  if (ty_signed(ty)) return fit_signed(v, ty, file, line, col);
  if (v < 0) {
    char num[56], msg[192];
    i128_dec(v, num);
    snprintf(msg, sizeof msg, "integer overflow: %s does not fit in %s", num, ty);
    ruu_rt_trap(file, line, col, "overflow", msg);
  }
  return fit_unsigned((unsigned __int128)v, ty, file, line, col);
}

// a / b to scale fractional digits by mode: the unrounded quotient is
// (a.u * 10^(b.s + scale)) / (b.u * 10^a.s). b must not be zero.
static char* dec_div_to_scale(const char* a, const char* b, int64_t scale, const char* mode,
                              const char* file, int32_t line, int32_t col) {
  Big ua, ub, num, den, q; big_init(&ua); big_init(&ub); big_init(&num); big_init(&den); big_init(&q);
  dec_load(&ua, a); dec_load(&ub, b);
  dec_scale_big(&den, &ub, dec_s(a));
  dec_scale_big(&num, &ua, dec_s(b) + scale);
  round_div_big(&q, &num, &den, mode, file, line, col);
  int64_t m = (dec_m(a) && !dec_m(b)) ? 1 : 0;
  char* res = dec_make(&q, scale, m);
  big_free(&ua); big_free(&ub); big_free(&num); big_free(&den); big_free(&q);
  return res;
}

static int dec_is_zero(const char* d) { return !dec_isbig(d) && dec_u(d) == 0; }
static int dec_is_neg(const char* d) {
  if (!dec_isbig(d)) return dec_u(d) < 0;
  int32_t neg; memcpy(&neg, d + 12, 4); return neg;
}

char* ruu_rt_div_round(const char* a, const char* b, int64_t scale, const char* mode,
                       const char* file, int32_t line, int32_t col) {
  if (scale > DEC_MAX_SCALE) {
    char msg[128];
    snprintf(msg, sizeof msg, "scale %lld is too large (max 38)", (long long)scale);
    ruu_rt_trap(file, line, col, "arith", msg);
  }
  if (scale < 0) {
    // The interpreter dies with a RangeError here; the backend says so cleanly instead.
    char msg[128];
    snprintf(msg, sizeof msg, "scale %lld is negative", (long long)scale);
    ruu_rt_trap(file, line, col, "arith", msg);
  }
  if (dec_is_zero(b)) ruu_rt_trap(file, line, col, "divzero", "division by zero");
  return dec_div_to_scale(a, b, scale, mode, file, line, col);
}
// ---- std natives (see STD_NATIVES in the compiler) ----
// A Result block is two slots: tag (0 Ok, 1 Err) and payload. StdError is a two-slot
// struct: code, message.
static char* std_res(int64_t tag, const void* payload_word) {
  char* r = (char*)ruu_rt_alloc(16);
  memcpy(r, &tag, 8);
  memcpy(r + 8, payload_word, 8);
  return r;
}
static char* std_ok_i64(int64_t v) { return std_res(0, &v); }
static char* std_err(const char* code, const char* msg) {
  char* e = (char*)ruu_rt_alloc(16);
  char* c = dup_range(code, strlen(code));
  char* m = dup_range(msg, strlen(msg));
  memcpy(e, &c, 8);
  memcpy(e + 8, &m, 8);
  return std_res(1, &e);
}
static char* std_ok_pair(int64_t a, int64_t b) {
  char* t = (char*)ruu_rt_alloc(16);
  memcpy(t, &a, 8);
  memcpy(t + 8, &b, 8);
  return std_res(0, &t);
}
#define STD_I64_MIN ((int64_t)(-9223372036854775807LL - 1))

char* ruu_std_abs_int(int64_t v) {
  if (v == STD_I64_MIN) return std_err("std::overflow", "the absolute value of int64 min does not fit in int64");
  return std_ok_i64(v < 0 ? -v : v);
}
int64_t ruu_std_sign_int(int64_t v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
int64_t ruu_std_min_int(int64_t a, int64_t b) { return a <= b ? a : b; }
int64_t ruu_std_max_int(int64_t a, int64_t b) { return a >= b ? a : b; }
// Math.min / Math.max: NaN wins, and -0 is below +0.
double ruu_std_min_float(double a, double b) {
  if (a != a) return a;
  if (b != b) return b;
  if (a == 0 && b == 0) return __builtin_signbit(a) ? a : b;
  return a < b ? a : b;
}
double ruu_std_max_float(double a, double b) {
  if (a != a) return a;
  if (b != b) return b;
  if (a == 0 && b == 0) return __builtin_signbit(a) ? b : a;
  return a > b ? a : b;
}
char* ruu_std_clamp_int(int64_t x, int64_t lo, int64_t hi) {
  if (lo > hi) return std_err("std::bad_arg", "clamp bounds are reversed");
  return std_ok_i64(x < lo ? lo : x > hi ? hi : x);
}
char* ruu_std_pow_int(int64_t base, int64_t exp) {
  // exp is a uint32 widened to 64 bits, so it is never negative here.
  if (base == 0) return std_ok_i64(exp == 0 ? 1 : 0);
  if (base == 1) return std_ok_i64(1);
  if (base == -1) return std_ok_i64(exp % 2 == 0 ? 1 : -1);
  if (exp > 63) return std_err("std::overflow", "exponent is too large for an exact int64 result");
  __int128 acc = 1, b = base;
  int64_t n = exp;
  const __int128 hi = (__int128)9223372036854775807LL, lo = -(__int128)9223372036854775807LL - 1;
  while (n > 0) {
    if (n & 1) {
      acc *= b;
      if (acc < lo || acc > hi) return std_err("std::overflow", "integer power overflows int64");
    }
    n >>= 1;
    if (n > 0) {
      b *= b;
      if (b < lo || b > hi) return std_err("std::overflow", "integer power overflows int64");
    }
  }
  return std_ok_i64((int64_t)acc);
}
int32_t ruu_std_is_even(int64_t v) { return v % 2 == 0; }
int32_t ruu_std_is_odd(int64_t v) { return v % 2 != 0; }
static __int128 std_mag(int64_t v) { return v < 0 ? -(__int128)v : (__int128)v; }
static __int128 std_gcd(int64_t a, int64_t b) {
  __int128 x = std_mag(a), y = std_mag(b);
  while (y != 0) { __int128 t = x % y; x = y; y = t; }
  return x;
}
char* ruu_std_gcd(int64_t a, int64_t b) {
  __int128 g = std_gcd(a, b);
  if (g > (__int128)9223372036854775807LL) return std_err("std::overflow", "greatest common divisor does not fit in int64");
  return std_ok_i64((int64_t)g);
}
char* ruu_std_lcm(int64_t a, int64_t b) {
  __int128 g = std_gcd(a, b);
  if (g == 0) return std_ok_i64(0);
  __int128 l = (std_mag(a) / g) * std_mag(b);
  if (l > (__int128)9223372036854775807LL) return std_err("std::overflow", "least common multiple overflows int64");
  return std_ok_i64((int64_t)l);
}
// mode: 0 trunc, 1 floor, 2 ceil, 3 euclid. Works in 128 bits so int64 min / -1 is seen
// as 2^63 and refused, as the interpreter does; its remainder, 0, stays valid.
static int std_divmod(int64_t a, int64_t b, int mode, __int128* qo, __int128* ro) {
  if (b == 0) return 0;
  __int128 x = a, y = b;
  __int128 q = x / y, r = x % y;
  if (r != 0) {
    int neg = (x < 0) != (y < 0);
    if (mode == 1 && neg) { q -= 1; r += y; }
    else if (mode == 2 && !neg) { q += 1; r -= y; }
    else if (mode == 3 && r < 0) {
      if (y > 0) { q -= 1; r += y; } else { q += 1; r -= y; }
    }
  }
  *qo = q; *ro = r;
  return 1;
}
static char* std_div_q(int64_t a, int64_t b, int mode) {
  __int128 q, r;
  if (!std_divmod(a, b, mode, &q, &r)) return std_err("std::div_zero", "division by zero");
  if (q > (__int128)9223372036854775807LL) return std_err("std::overflow", "integer division overflows int64");
  return std_ok_i64((int64_t)q);
}
static char* std_div_r(int64_t a, int64_t b, int mode) {
  __int128 q, r;
  if (!std_divmod(a, b, mode, &q, &r)) return std_err("std::div_zero", "division by zero");
  return std_ok_i64((int64_t)r);
}
char* ruu_std_div_floor(int64_t a, int64_t b) { return std_div_q(a, b, 1); }
char* ruu_std_div_ceil(int64_t a, int64_t b) { return std_div_q(a, b, 2); }
char* ruu_std_div_trunc(int64_t a, int64_t b) { return std_div_q(a, b, 0); }
char* ruu_std_div_euclid(int64_t a, int64_t b) { return std_div_q(a, b, 3); }
char* ruu_std_rem_trunc(int64_t a, int64_t b) { return std_div_r(a, b, 0); }
char* ruu_std_rem_euclid(int64_t a, int64_t b) { return std_div_r(a, b, 3); }
char* ruu_std_div_rem(int64_t a, int64_t b) {
  __int128 q, r;
  if (!std_divmod(a, b, 0, &q, &r)) return std_err("std::div_zero", "division by zero");
  if (q > (__int128)9223372036854775807LL) return std_err("std::overflow", "integer division overflows int64");
  return std_ok_pair((int64_t)q, (int64_t)r);
}
// ---- std::string, the functions whose result is exact byte-for-byte ----
int32_t ruu_std_str_contains(const char* s, const char* n) { return strstr(s, n) != NULL; }
int32_t ruu_std_str_starts_with(const char* s, const char* p) { return strncmp(s, p, strlen(p)) == 0; }
int32_t ruu_std_str_ends_with(const char* s, const char* p) {
  size_t a = strlen(s), b = strlen(p);
  return b <= a && memcmp(s + a - b, p, b) == 0;
}
int32_t ruu_std_str_is_empty(const char* s) { return s[0] == 0; }
int64_t ruu_std_str_byte_len(const char* s) { return (int64_t)strlen(s); }
int64_t ruu_std_str_count(const char* s, const char* n) {
  size_t ln = strlen(n);
  if (ln == 0) return ruu_rt_len(s) + 1;
  int64_t k = 0;
  const char* p = s;
  while ((p = strstr(p, n)) != NULL) { k++; p += ln; }
  return k;
}
// The set of code points JavaScript's String.prototype.trim removes.
static int std_is_ws(uint32_t c) {
  return (c >= 9 && c <= 13) || c == 0x20 || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) ||
         c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF;
}
// Decode the code point starting at p (valid UTF-8); n receives its byte length.
static uint32_t std_decode(const unsigned char* p, int* n) {
  if (p[0] < 0x80) { *n = 1; return p[0]; }
  if (p[0] < 0xE0) { *n = 2; return ((uint32_t)(p[0] & 0x1F) << 6) | (p[1] & 0x3F); }
  if (p[0] < 0xF0) { *n = 3; return ((uint32_t)(p[0] & 0x0F) << 12) | ((uint32_t)(p[1] & 0x3F) << 6) | (p[2] & 0x3F); }
  *n = 4;
  return ((uint32_t)(p[0] & 0x07) << 18) | ((uint32_t)(p[1] & 0x3F) << 12) | ((uint32_t)(p[2] & 0x3F) << 6) | (p[3] & 0x3F);
}
static char* std_trim(const char* s, int front, int back) {
  const unsigned char* b = (const unsigned char*)s;
  const unsigned char* e = b + strlen(s);
  if (front) {
    while (b < e) { int n; uint32_t c = std_decode(b, &n); if (!std_is_ws(c)) break; b += n; }
  }
  if (back) {
    while (e > b) {
      const unsigned char* q = e - 1;
      while (q > b && (*q & 0xC0) == 0x80) q--;
      int n; uint32_t c = std_decode(q, &n);
      if (!std_is_ws(c)) break;
      e = q;
    }
  }
  return dup_range((const char*)b, (size_t)(e - b));
}
char* ruu_std_str_trim(const char* s) { return std_trim(s, 1, 1); }
char* ruu_std_str_trim_start(const char* s) { return std_trim(s, 1, 0); }
char* ruu_std_str_trim_end(const char* s) { return std_trim(s, 0, 1); }
int64_t ruu_std_dec_sign(const char* d) { if (dec_is_zero(d)) return 0; return dec_is_neg(d) ? -1 : 1; }
int64_t ruu_std_dec_scale(const char* d) { return dec_s(d); }
int32_t ruu_std_dec_is_zero(const char* d) { return dec_is_zero(d); }
int32_t ruu_std_dec_is_negative(const char* d) { return dec_is_neg(d); }
// ---- std::collections over Vec<int64> and Vec<string> ----
int64_t ruu_std_vec_len(const char* v) { return vec_len_of(v); }
int32_t ruu_std_vec_is_empty(const char* v) { return vec_len_of(v) == 0; }
static int64_t vec_i64_at(const char* v, int64_t i) { int64_t x; memcpy(&x, vec_data(v) + i * 8, 8); return x; }
int32_t ruu_std_vec_contains_int(const char* v, int64_t x) {
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) if (vec_i64_at(v, i) == x) return 1;
  return 0;
}
int32_t ruu_std_vec_contains_string(const char* v, const char* x) {
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) {
    const char* e; memcpy(&e, vec_data(v) + i * 8, 8);
    if (strcmp(e, x) == 0) return 1;
  }
  return 0;
}
int64_t ruu_std_vec_count_int(const char* v, int64_t x) {
  int64_t k = 0;
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) if (vec_i64_at(v, i) == x) k++;
  return k;
}
char* ruu_std_vec_sum_int(const char* v) {
  __int128 acc = 0;
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) {
    acc += vec_i64_at(v, i);
    if (acc > (__int128)9223372036854775807LL || acc < -(__int128)9223372036854775807LL - 1) {
      return std_err("std::overflow", "sum overflows int64");
    }
  }
  return std_ok_i64((int64_t)acc);
}
// A sorted copy. Equal ints are indistinguishable, so stability does not matter. Short inputs use insertion
// sort; longer ones an LSD radix sort on the sign-flipped key, 8 bits per pass, skipping any byte that is the
// same in every element (so small ranges take few passes). O(n) instead of the shell sort's n^1.3.
static char* std_sorted_ints(const char* v) {
  int64_t n = vec_len_of(v);
  char* out = ruu_rt_vec_new();
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc(n * 8);
    memcpy(d, vec_data(v), (size_t)n * 8);
    int64_t* a = (int64_t*)d;
    if (n <= 64) {
      for (int64_t i = 1; i < n; i++) {
        int64_t t = a[i], j = i;
        while (j > 0 && a[j - 1] > t) { a[j] = a[j - 1]; j--; }
        a[j] = t;
      }
    } else {
      uint64_t* src = (uint64_t*)a;
      uint64_t* tmp = (uint64_t*)ruu_rt_alloc(n * 8);
      uint64_t* dst = tmp;
      static const uint64_t SIGN = 0x8000000000000000ULL;
      size_t (*cnt)[256] = (size_t (*)[256])ruu_rt_alloc(8 * 256 * sizeof(size_t));
      memset(cnt, 0, 8 * 256 * sizeof(size_t));
      for (int64_t i = 0; i < n; i++) {
        uint64_t k = src[i] ^ SIGN;
        src[i] = k;
        for (int b = 0; b < 8; b++) cnt[b][(k >> (8 * b)) & 255]++;
      }
      for (int b = 0; b < 8; b++) {
        size_t* c = cnt[b];
        int uniform = 0;
        for (int x = 0; x < 256; x++) if (c[x] == (size_t)n) { uniform = 1; break; }
        if (uniform) continue;
        size_t sum = 0;
        for (int x = 0; x < 256; x++) { size_t t = c[x]; c[x] = sum; sum += t; }
        for (int64_t i = 0; i < n; i++) { uint64_t k = src[i]; dst[c[(k >> (8 * b)) & 255]++] = k; }
        uint64_t* sw = src; src = dst; dst = sw;
      }
      for (int64_t i = 0; i < n; i++) ((uint64_t*)a)[i] = src[i] ^ SIGN; // src is either a or tmp
      free(cnt); free(tmp);
    }
    vec_data_set(out, d); vec_cap_set(out, n); vec_len_set(out, n);
  }
  return out;
}
char* ruu_std_vec_sort_int(const char* v) { return std_sorted_ints(v); }
char* ruu_std_vec_unique_int(const char* v) {
  char* s = std_sorted_ints(v);
  int64_t n = vec_len_of(s), k = 0;
  int64_t* a = (int64_t*)vec_data(s);
  for (int64_t i = 0; i < n; i++) if (i == 0 || a[i] != a[i - 1]) a[k++] = a[i];
  vec_len_set(s, k);
  return s;
}
// bad input on these three is a located trap, matching the interpreter's call-site trap
static void std_value_trap(const char* file, int32_t line, int32_t col, const char* msg) {
  ruu_rt_trap(file, line, col, "std", msg);
}
double ruu_std_abs_float(double v, const char* file, int32_t line, int32_t col) {
  if (!isfinite(v)) std_value_trap(file, line, col, "math::abs_float: abs_float needs a finite float64 (std::bad_arg)");
  return fabs(v);
}
static inline uint32_t fp_hi(double x) { uint64_t b; memcpy(&b, &x, 8); return (uint32_t)(b >> 32); }
static inline uint32_t fp_lo(double x) { uint64_t b; memcpy(&b, &x, 8); return (uint32_t)b; }
static inline double fp_sethi(double x, uint32_t h) { uint64_t b; memcpy(&b, &x, 8); b = (b & 0xffffffffULL) | ((uint64_t)h << 32); memcpy(&x, &b, 8); return x; }
static inline double fp_setlo(double x, uint32_t l) { uint64_t b; memcpy(&b, &x, 8); b = (b & 0xffffffff00000000ULL) | l; memcpy(&x, &b, 8); return x; }
// z * 2^n for a z in [0.5, 2): the fdlibm scalbn, one rounding when the result is subnormal.
static double fp_scalbn(double z, int n) {
  int32_t hx = (int32_t)fp_hi(z);
  int32_t k = (hx & 0x7ff00000) >> 20;
  k += n;
  if (k > 0x7fe) return (hx < 0 ? -1.0 : 1.0) * __builtin_inf();
  if (k > 0) return fp_sethi(z, (uint32_t)((hx & 0x800fffff) | (k << 20)));
  if (k <= -54) return 1.0e-300 * 1.0e-300 * (hx < 0 ? -1.0 : 1.0);
  k += 54;
  return fp_sethi(z, (uint32_t)((hx & 0x800fffff) | (k << 20))) * 5.55111512312578270212e-17;
}
// fdlibm e_pow.c, the same algorithm as fdPow in std/fdpow.js, with no FMA contraction.
static double fp_pow(double x, double y) {
#pragma clang fp contract(off)
  static const double bp[] = {1.0, 1.5}, dp_h[] = {0.0, 5.84962487220764160156e-01}, dp_l[] = {0.0, 1.35003920212974897128e-08};
  static const double zero = 0.0, one = 1.0, two = 2.0, two53 = 9007199254740992.0, huge = 1.0e300, tiny = 1.0e-300;
  static const double L1 = 5.99999999999994648725e-01, L2 = 4.28571428578550184252e-01, L3 = 3.33333329818377432918e-01,
    L4 = 2.72728123808534006489e-01, L5 = 2.30660745775561754067e-01, L6 = 2.06975017800338417784e-01,
    P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05,
    P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08,
    lg2 = 6.93147180559945286227e-01, lg2_h = 6.93147182464599609375e-01, lg2_l = -1.90465429995776804525e-09,
    ovt = 8.0085662595372944372e-17, cp = 9.61796693925975554329e-01, cp_h = 9.61796700954437255859e-01,
    cp_l = -7.02846165095275826516e-09, ivln2 = 1.44269504088896338700e+00, ivln2_h = 1.44269502162933349609e+00,
    ivln2_l = 1.92596299112661746887e-08;
  double z, ax, z_h, z_l, p_h, p_l, y1, t1, t2, r, s, t, u, v, w;
  int32_t i, j, k, yisint, n, hx, hy, ix, iy;
  uint32_t lx, ly;
  hx = (int32_t)fp_hi(x); lx = fp_lo(x); hy = (int32_t)fp_hi(y); ly = fp_lo(y);
  ix = hx & 0x7fffffff; iy = hy & 0x7fffffff;
  if ((iy | (int32_t)ly) == 0) return one;
  if (ix > 0x7ff00000 || (ix == 0x7ff00000 && lx != 0) || iy > 0x7ff00000 || (iy == 0x7ff00000 && ly != 0)) return x + y;
  yisint = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) yisint = 2;
    else if (iy >= 0x3ff00000) {
      k = (iy >> 20) - 0x3ff;
      if (k > 20) { j = (int32_t)(ly >> (52 - k)); if ((uint32_t)(j << (52 - k)) == ly) yisint = 2 - (j & 1); }
      else if (ly == 0) { j = iy >> (20 - k); if ((j << (20 - k)) == iy) yisint = 2 - (j & 1); }
    }
  }
  if (ly == 0) {
    if (iy == 0x7ff00000) {
      if (((ix - 0x3ff00000) | (int32_t)lx) == 0) return y - y;
      else if (ix >= 0x3ff00000) return (hy >= 0) ? y : zero;
      else return (hy < 0) ? -y : zero;
    }
    if (iy == 0x3ff00000) { if (hy < 0) return one / x; else return x; }
    if (hy == 0x40000000) return x * x;
    if (hy == 0x3fe00000) { if (hx >= 0) return __builtin_sqrt(x); }
  }
  ax = __builtin_fabs(x);
  if (lx == 0) {
    if (ix == 0x7ff00000 || ix == 0 || ix == 0x3ff00000) {
      z = ax;
      if (hy < 0) z = one / z;
      if (hx < 0) {
        if (((ix - 0x3ff00000) | yisint) == 0) { z = (z - z) / (z - z); }
        else if (yisint == 1) z = -z;
      }
      return z;
    }
  }
  n = (int32_t)(((uint32_t)hx >> 31) - 1);
  if ((n | yisint) == 0) return (x - x) / (x - x);
  s = one;
  if ((n | (yisint - 1)) == 0) s = -one;
  if (iy > 0x41e00000) {
    if (iy > 0x43f00000) {
      if (ix <= 0x3fefffff) return (hy < 0) ? huge * huge : tiny * tiny;
      if (ix >= 0x3ff00000) return (hy > 0) ? huge * huge : tiny * tiny;
    }
    if (ix < 0x3fefffff) return (hy < 0) ? s * huge * huge : s * tiny * tiny;
    if (ix > 0x3ff00000) return (hy > 0) ? s * huge * huge : s * tiny * tiny;
    t = ax - one;
    w = (t * t) * (0.5 - t * (0.3333333333333333333333 - t * 0.25));
    u = ivln2_h * t;
    v = t * ivln2_l - w * ivln2;
    t1 = u + v;
    t1 = fp_setlo(t1, 0);
    t2 = v - (t1 - u);
  } else {
    double ss, s2, s_h, s_l, t_h, t_l;
    n = 0;
    if (ix < 0x00100000) { ax *= two53; n -= 53; ix = (int32_t)fp_hi(ax); }
    n += ((ix) >> 20) - 0x3ff;
    j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    if (j <= 0x3988E) k = 0;
    else if (j < 0xBB67A) k = 1;
    else { k = 0; n += 1; ix -= 0x00100000; }
    ax = fp_sethi(ax, (uint32_t)ix);
    u = ax - bp[k];
    v = one / (ax + bp[k]);
    ss = u * v;
    s_h = fp_setlo(ss, 0);
    t_h = fp_sethi(zero, (uint32_t)(((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18)));
    t_l = ax - (t_h - bp[k]);
    s_l = v * ((u - s_h * t_h) - s_h * t_l);
    s2 = ss * ss;
    r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r += s_l * (s_h + ss);
    s2 = s_h * s_h;
    t_h = 3.0 + s2 + r;
    t_h = fp_setlo(t_h, 0);
    t_l = r - ((t_h - 3.0) - s2);
    u = s_h * t_h;
    v = s_l * t_h + t_l * ss;
    p_h = u + v;
    p_h = fp_setlo(p_h, 0);
    p_l = v - (p_h - u);
    z_h = cp_h * p_h;
    z_l = cp_l * p_h + p_l * cp + dp_l[k];
    t = (double)n;
    t1 = (((z_h + z_l) + dp_h[k]) + t);
    t1 = fp_setlo(t1, 0);
    t2 = z_l - (((t1 - t) - dp_h[k]) - z_h);
  }
  y1 = fp_setlo(y, 0);
  p_l = (y - y1) * t1 + y * t2;
  p_h = y1 * t1;
  z = p_l + p_h;
  j = (int32_t)fp_hi(z); i = (int32_t)fp_lo(z);
  if (j >= 0x40900000) {
    if (((j - 0x40900000) | i) != 0) return s * huge * huge;
    else { if (p_l + ovt > z - p_h) return s * huge * huge; }
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    if (((uint32_t)(j - 0xc090cc00u) | (uint32_t)i) != 0) return s * tiny * tiny;
    else { if (p_l <= z - p_h) return s * tiny * tiny; }
  }
  i = j & 0x7fffffff;
  k = (i >> 20) - 0x3ff;
  n = 0;
  if (i > 0x3fe00000) {
    n = j + (0x00100000 >> (k + 1));
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    t = fp_sethi(zero, (uint32_t)(n & ~(0x000fffff >> k)));
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    p_h -= t;
  }
  t = p_l + p_h;
  t = fp_setlo(t, 0);
  u = t * lg2_h;
  v = (p_l - (t - p_h)) * lg2 + t * lg2_l;
  z = u + v;
  w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  r = (z * t1) / (t1 - two) - (w + z * w);
  z = one - (r - z);
  j = (int32_t)fp_hi(z);
  j += (n << 20);
  if ((j >> 20) <= 0) z = fp_scalbn(z, n);
  else z = fp_sethi(z, (uint32_t)((int32_t)fp_hi(z) + (n << 20)));
  return s * z;
}
double ruu_std_pow_float(double b, double e, const char* file, int32_t line, int32_t col) {
  double r = fp_pow(b, e);
  if (!isfinite(r)) std_value_trap(file, line, col, "math::pow_float: pow_float result is not finite (std::range)");
  return r;
}
double ruu_std_sqrt_float(double v, const char* file, int32_t line, int32_t col) {
  if (!isfinite(v) || v < 0) std_value_trap(file, line, col, "math::sqrt_float: sqrt_float needs a non-negative finite float64 (std::bad_arg)");
  return __builtin_sqrt(v);
}
char* ruu_std_str_repeat(const char* s, int64_t k, const char* file, int32_t line, int32_t col) {
  size_t len = strlen(s);
  if ((__int128)ruu_rt_len(s) * (__int128)k > (__int128)(1 << 20)) {
    std_value_trap(file, line, col, "string::repeat: repeated text would be too large (std::out_of_range)");
  }
  char* out = (char*)ruu_rt_alloc((int64_t)(len * (size_t)k + 1));
  for (int64_t i = 0; i < k; i++) memcpy(out + (size_t)i * len, s, len);
  out[len * (size_t)k] = 0;
  return out;
}

// ---- std::string, round two: search, split, parse, order ----
static char* std_opt_i64(int64_t v) { char* b = (char*)ruu_rt_alloc(8); memcpy(b, &v, 8); return b; }
static int64_t std_cp_index(const char* s, const char* at) {
  int64_t n = 0;
  for (const unsigned char* p = (const unsigned char*)s; p < (const unsigned char*)at; p++) if ((*p & 0xC0) != 0x80) n++;
  return n;
}
static void std_vec_push_ptr(char* v, char* p) { char* slot = ruu_rt_vec_push_slot(v); memcpy(slot, &p, 8); }
static void std_vec_push_range(char* v, const char* s, size_t n) { std_vec_push_ptr(v, dup_range(s, n)); }
static size_t std_utf8_len_at(const unsigned char* p) { return p[0] < 0x80 ? 1 : p[0] < 0xE0 ? 2 : p[0] < 0xF0 ? 3 : 4; }

// ---- std::string replace and pad ----
// The interpreter returns an Err in the string slot when the pattern or fill is bad, which it
// then prints as an object; a plain string slot cannot hold that here, so the bad input traps.
static char* std_replace(const char* s, const char* from, const char* to, int all, const char* name, const char* file, int32_t line, int32_t col) {
  size_t lf = strlen(from), lt = strlen(to), ls = strlen(s);
  if (lf == 0) {
    if (all) std_value_trap(file, line, col, "string::replace_all: replace_all needs a non-empty pattern (std::bad_arg)");
    std_value_trap(file, line, col, "string::replace: replace needs a non-empty pattern (std::bad_arg)");
  }
  size_t hits = 0;
  for (const char* p = s; (p = strstr(p, from)) != NULL; p += lf) { hits++; if (!all) break; }
  char* out = (char*)ruu_rt_alloc((int64_t)(ls - hits * lf + hits * lt + 1));
  char* o = out;
  const char* p = s;
  for (size_t i = 0; i < hits; i++) {
    const char* q = strstr(p, from);
    memcpy(o, p, (size_t)(q - p)); o += q - p;
    memcpy(o, to, lt); o += lt;
    p = q + lf;
  }
  size_t rest = strlen(p);
  memcpy(o, p, rest); o[rest] = 0;
  return out;
}
char* ruu_std_str_replace(const char* s, const char* from, const char* to, const char* file, int32_t line, int32_t col) { return std_replace(s, from, to, 0, "replace", file, line, col); }
char* ruu_std_str_replace_all(const char* s, const char* from, const char* to, const char* file, int32_t line, int32_t col) { return std_replace(s, from, to, 1, "replace_all", file, line, col); }
static char* std_pad(const char* s, int64_t w, const char* fill, int left, const char* file, int32_t line, int32_t col) {
  const char* nm = left ? "string::pad_left" : "string::pad_right";
  int fn = 0;
  if (fill[0] == 0 || (fn = (int)std_utf8_len_at((const unsigned char*)fill), fill[fn] != 0)) {
    std_value_trap(file, line, col, left ? "string::pad_left: fill must be exactly one code point (std::bad_arg)" : "string::pad_right: fill must be exactly one code point (std::bad_arg)");
  }
  (void)nm;
  int64_t n = ruu_rt_len(s);
  size_t ls = strlen(s);
  if (w < 0 || w > ((int64_t)1 << 20)) std_value_trap(file, line, col, left ? "string::pad_left: width is too large (std::out_of_range)" : "string::pad_right: width is too large (std::out_of_range)");
  if (n >= w) return dup_range(s, ls);
  size_t k = (size_t)(w - n);
  char* out = (char*)ruu_rt_alloc((int64_t)(ls + k * (size_t)fn + 1));
  char* o = out;
  if (!left) { memcpy(o, s, ls); o += ls; }
  for (size_t i = 0; i < k; i++) { memcpy(o, fill, (size_t)fn); o += fn; }
  if (left) { memcpy(o, s, ls); o += ls; }
  *o = 0;
  return out;
}
// format_int(x, width): zero padded, the width counts the sign. A width past 1 Mi (the same cap
// as string::repeat and the pads) traps with std::out_of_range on every backend.
char* ruu_std_str_format_int(int64_t x, int64_t w, const char* file, int32_t line, int32_t col) {
  int neg = x < 0;
  uint64_t u = neg ? (uint64_t)0 - (uint64_t)x : (uint64_t)x;
  char dig[24]; int nd = 0;
  do { dig[nd++] = (char)('0' + (int)(u % 10)); u /= 10; } while (u);
  if (w < 0 || w > ((int64_t)1 << 20)) std_value_trap(file, line, col, "string::format_int: width is too large (std::out_of_range)");
  int64_t room = neg ? (w > 0 ? w - 1 : 0) : w;
  int64_t digits_len = nd;
  int64_t body = room > digits_len ? room : digits_len;
  char* out = (char*)ruu_rt_alloc(body + (neg ? 1 : 0) + 1);
  char* o = out;
  if (neg) *o++ = '-';
  for (int64_t i = 0; i < body - digits_len; i++) *o++ = '0';
  for (int i = nd - 1; i >= 0; i--) *o++ = dig[i];
  *o = 0;
  return out;
}
char* ruu_std_str_pad_left(const char* s, int64_t w, const char* fill, const char* file, int32_t line, int32_t col) { return std_pad(s, w, fill, 1, file, line, col); }
char* ruu_std_str_pad_right(const char* s, int64_t w, const char* fill, const char* file, int32_t line, int32_t col) { return std_pad(s, w, fill, 0, file, line, col); }

char* ruu_std_str_reverse(const char* s) {
  size_t n = strlen(s);
  char* out = (char*)ruu_rt_alloc((int64_t)n + 1);
  size_t w = n;
  const unsigned char* p = (const unsigned char*)s;
  const unsigned char* end = p + n;
  while (p < end) {
    size_t l = std_utf8_len_at(p);
    w -= l;
    memcpy(out + w, p, l);
    p += l;
  }
  out[n] = 0;
  return out;
}
char* ruu_std_str_find(const char* s, const char* needle) {
  const char* at = strstr(s, needle);
  if (!at) return NULL;
  return std_opt_i64(std_cp_index(s, at));
}
char* ruu_std_str_rfind(const char* s, const char* needle) {
  size_t n = strlen(s), m = strlen(needle);
  if (m > n) return NULL;
  for (size_t i = n - m + 1; i-- > 0;) {
    if (memcmp(s + i, needle, m) == 0) return std_opt_i64(std_cp_index(s, s + i));
  }
  return NULL;
}
char* ruu_std_str_chars(const char* s) {
  char* v = ruu_rt_vec_new();
  const unsigned char* p = (const unsigned char*)s;
  while (*p) { size_t l = std_utf8_len_at(p); std_vec_push_range(v, (const char*)p, l); p += l; }
  return v;
}
char* ruu_std_str_split(const char* s, const char* sep) {
  size_t m = strlen(sep);
  if (m == 0) return ruu_std_str_chars(s);
  char* v = ruu_rt_vec_new();
  const char* p = s;
  for (;;) {
    const char* at = strstr(p, sep);
    if (!at) { std_vec_push_range(v, p, strlen(p)); break; }
    std_vec_push_range(v, p, (size_t)(at - p));
    p = at + m;
  }
  return v;
}
char* ruu_std_str_lines(const char* s) {
  size_t n = strlen(s);
  if (n > 0 && s[n - 1] == '\n') n--;
  char* v = ruu_rt_vec_new();
  if (n == 0) return v;
  size_t start = 0;
  for (size_t i = 0; i <= n; i++) {
    if (i == n || s[i] == '\n') {
      size_t end = i;
      if (end > start && s[end - 1] == '\r') end--;   // the \r of a CRLF is not part of the line
      std_vec_push_range(v, s + start, end - start); start = i + 1;
    }
  }
  return v;
}
// ---- std::json. A JsonValue is the enum block: tag word, payload word, and one hidden
// word (the source text of a float; unused here, always 0). Tags follow the declaration:
// Null 0, Bool 1, Int 2, Float 3, Str 4, Arr 5, Obj 6. Arr and Obj hold a pointer to a
// JsonArray {items} or JsonObject {keys, vals} struct block, one word per field. ----
static char* std_ok_ptr(char* p);
static char* js_new(int64_t tag, int64_t payload) {
  char* b = (char*)ruu_rt_alloc(24);
  memcpy(b, &tag, 8); memcpy(b + 8, &payload, 8);
  int64_t z = 0; memcpy(b + 16, &z, 8);
  return b;
}
static int64_t js_word(const char* b, int i) { int64_t w; memcpy(&w, b + i * 8, 8); return w; }
static char* js_ptr(const char* b, int i) { char* p; memcpy(&p, b + i * 8, 8); return p; }
static char* js_vec_copy(const char* v) {
  int64_t n = vec_len_of(v);
  char* out = ruu_rt_vec_new();
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc(n * 8);
    memcpy(d, vec_data(v), (size_t)n * 8);
    vec_data_set(out, d); vec_cap_set(out, n); vec_len_set(out, n);
  }
  return out;
}
static const char* js_kind_name(int64_t t) {
  switch (t) { case 0: return "null"; case 1: return "bool"; case 2: return "int"; case 3: return "float"; case 4: return "string"; case 5: return "array"; default: return "object"; }
}
char* ruu_std_json_null(void) { return js_new(0, 0); }
char* ruu_std_json_bool(int32_t b) { return js_new(1, b ? 1 : 0); }
char* ruu_std_json_int(int64_t v) { return js_new(2, v); }
char* ruu_std_json_float(double v, const char* file, int32_t line, int32_t col) {
  if (!isfinite(v)) std_value_trap(file, line, col, "json::float: value must be a finite float64 (std::bad_arg)");
  int64_t w; memcpy(&w, &v, 8);
  return js_new(3, w);
}
char* ruu_std_json_str(const char* s) { return js_new(4, (int64_t)(intptr_t)s); }
char* ruu_std_json_arr(const char* items) {
  char* st = (char*)ruu_rt_alloc(8);
  char* c = js_vec_copy(items);
  memcpy(st, &c, 8);
  return js_new(5, (int64_t)(intptr_t)st);
}
typedef struct { char* p; size_t n, cap; } JsBuf;
static void jsb_put(JsBuf* b, const char* s, size_t n) {
  if (b->n + n + 1 > b->cap) { size_t c = b->cap ? b->cap : 64; while (c < b->n + n + 1) c *= 2; char* q = (char*)malloc(c); if (b->n) memcpy(q, b->p, b->n); free(b->p); b->p = q; b->cap = c; }
  memcpy(b->p + b->n, s, n); b->n += n; b->p[b->n] = 0;
}
static void jsb_str(JsBuf* b, const char* s) { jsb_put(b, s, strlen(s)); }
static void jsb_quote(JsBuf* b, const char* s) {
  jsb_put(b, "\"", 1);
  for (const unsigned char* p = (const unsigned char*)s; *p; p++) {
    switch (*p) {
      case '"': jsb_put(b, "\\\"", 2); break;
      case '\\': jsb_put(b, "\\\\", 2); break;
      case '\b': jsb_put(b, "\\b", 2); break;
      case '\f': jsb_put(b, "\\f", 2); break;
      case '\n': jsb_put(b, "\\n", 2); break;
      case '\r': jsb_put(b, "\\r", 2); break;
      case '\t': jsb_put(b, "\\t", 2); break;
      default:
        if (*p < 0x20) { char u[8]; snprintf(u, sizeof u, "\\u%04x", *p); jsb_put(b, u, 6); }
        else jsb_put(b, (const char*)p, 1);
    }
  }
  jsb_put(b, "\"", 1);
}
char* ruu_std_json_obj(const char* keys, const char* vals, const char* file, int32_t line, int32_t col) {
  int64_t n = vec_len_of(keys);
  if (n != vec_len_of(vals)) std_value_trap(file, line, col, "json::obj: keys and values have different lengths (json::bad_value)");
  for (int64_t i = 0; i < n; i++) {
    const char* ki; memcpy(&ki, vec_data(keys) + i * 8, 8);
    for (int64_t j = 0; j < i; j++) {
      const char* kj; memcpy(&kj, vec_data(keys) + j * 8, 8);
      if (strcmp(ki, kj) == 0) {
        JsBuf b = {0}; jsb_str(&b, "json::obj: duplicate key "); jsb_quote(&b, ki); jsb_str(&b, " (json::bad_value)");
        std_value_trap(file, line, col, b.p);
      }
    }
  }
  char* st = (char*)ruu_rt_alloc(16);
  char* k = js_vec_copy(keys); char* v = js_vec_copy(vals);
  memcpy(st, &k, 8); memcpy(st + 8, &v, 8);
  return js_new(6, (int64_t)(intptr_t)st);
}
static void js_write(JsBuf* b, const char* v, int pretty, int64_t indent, int64_t depth, const char** bad) {
  int64_t tag = js_word(v, 0);
  char pad[1] = {0}; (void)pad;
  switch (tag) {
    case 0: jsb_str(b, "null"); return;
    case 1: jsb_str(b, js_word(v, 1) ? "true" : "false"); return;
    case 2: { char t[32]; snprintf(t, sizeof t, "%lld", (long long)js_word(v, 1)); jsb_str(b, t); return; }
    case 3: {
      double f; memcpy(&f, v + 8, 8);
      if (!isfinite(f)) { *bad = "a JSON float must be finite"; return; }
      if (js_ptr(v, 2)) { jsb_str(b, js_ptr(v, 2)); return; }
      jsb_str(b, ruu_rt_f64_to_string(f)); return;
    }
    case 4: jsb_quote(b, js_ptr(v, 1)); return;
    case 5: case 6: {
      const char* st = js_ptr(v, 1);
      const char* items = tag == 5 ? js_ptr(st, 0) : js_ptr(st, 1);
      int64_t n = vec_len_of(items);
      const char* open = tag == 5 ? "[" : "{"; const char* close = tag == 5 ? "]" : "}";
      if (n == 0) { jsb_str(b, open); jsb_str(b, close); return; }
      jsb_str(b, open);
      for (int64_t i = 0; i < n; i++) {
        if (i) jsb_str(b, ",");
        if (pretty) { jsb_str(b, "\n"); for (int64_t k = 0; k < indent * (depth + 1); k++) jsb_str(b, " "); }
        if (tag == 6) { jsb_quote(b, *(const char**)(vec_data(js_ptr(st, 0)) + i * 8)); jsb_str(b, pretty ? ": " : ":"); }
        const char* x; memcpy(&x, vec_data(items) + i * 8, 8);
        js_write(b, x, pretty, indent, depth + 1, bad);
        if (*bad) return;
      }
      if (pretty) { jsb_str(b, "\n"); for (int64_t k = 0; k < indent * depth; k++) jsb_str(b, " "); }
      jsb_str(b, close); return;
    }
  }
}
static char* js_stringify(const char* v, int pretty, int64_t indent) {
  JsBuf b = {0}; const char* bad = NULL;
  jsb_put(&b, "", 0);
  js_write(&b, v, pretty, indent, 0, &bad);
  if (bad) return std_err("json::bad_float", bad);
  return std_ok_ptr(b.p);
}
char* ruu_std_json_stringify(const char* v) { return js_stringify(v, 0, 0); }
char* ruu_std_json_stringify_pretty(const char* v, int64_t indent) {
  if ((uint64_t)indent > 9007199254740991ULL) return std_err("std::bad_arg", "index is too large");
  if (indent > 8) return std_err("std::bad_arg", "indent must be 0..8");
  return js_stringify(v, 1, indent);
}
char* ruu_std_json_kind(const char* v) { const char* k = js_kind_name(js_word(v, 0)); return dup_range(k, strlen(k)); }
int32_t ruu_std_json_is_null(const char* v) { return js_word(v, 0) == 0; }
static char* js_wrong(const char* v, const char* what) {
  char buf[96]; snprintf(buf, sizeof buf, "expected %s, found %s", what, js_kind_name(js_word(v, 0)));
  return std_err("json::wrong_type", buf);
}
char* ruu_std_json_as_int(const char* v) { return js_word(v, 0) == 2 ? std_ok_i64(js_word(v, 1)) : js_wrong(v, "an integer"); }
char* ruu_std_json_as_string(const char* v) { return js_word(v, 0) == 4 ? std_ok_ptr(js_ptr(v, 1)) : js_wrong(v, "a string"); }
char* ruu_std_json_as_bool(const char* v) { return js_word(v, 0) == 1 ? std_ok_i64(js_word(v, 1) ? 1 : 0) : js_wrong(v, "a bool"); }
char* ruu_std_json_as_float(const char* v) {
  int64_t t = js_word(v, 0);
  if (t == 3) { int64_t w = js_word(v, 1); return std_res(0, &w); }
  if (t == 2) { double d = (double)js_word(v, 1); return std_res(0, &d); }
  return js_wrong(v, "a number");
}
char* ruu_std_json_array_len(const char* v) { return js_word(v, 0) == 5 ? std_ok_i64(vec_len_of(js_ptr(js_ptr(v, 1), 0))) : js_wrong(v, "an array"); }
char* ruu_std_json_object_len(const char* v) { return js_word(v, 0) == 6 ? std_ok_i64(vec_len_of(js_ptr(js_ptr(v, 1), 0))) : js_wrong(v, "an object"); }
char* ruu_std_json_object_keys(const char* v) { return js_word(v, 0) == 6 ? std_ok_ptr(js_vec_copy(js_ptr(js_ptr(v, 1), 0))) : js_wrong(v, "an object"); }
// get and at return an optional, which here is null or a one-word box holding the value.
char* ruu_std_json_get(const char* v, const char* key) {
  if (js_word(v, 0) != 6) return NULL; /* the interpreter returns an Err value here; see the delta notes */
  const char* st = js_ptr(v, 1);
  const char* keys = js_ptr(st, 0); const char* vals = js_ptr(st, 1);
  for (int64_t i = 0, n = vec_len_of(keys); i < n; i++) {
    const char* k; memcpy(&k, vec_data(keys) + i * 8, 8);
    if (strcmp(k, key) == 0) { char* x; memcpy(&x, vec_data(vals) + i * 8, 8); return std_opt_i64((int64_t)(intptr_t)x); }
  }
  return NULL;
}
char* ruu_std_json_at(const char* v, int64_t i) {
  if (js_word(v, 0) != 5) return NULL;
  const char* items = js_ptr(js_ptr(v, 1), 0);
  if ((uint64_t)i >= (uint64_t)vec_len_of(items)) return NULL;
  char* x; memcpy(&x, vec_data(items) + i * 8, 8);
  return std_opt_i64((int64_t)(intptr_t)x);
}

// ---- json::parse. Mirrors std/json.js: strict RFC 8259, errors worded the same, offsets
// counted in UTF-16 code units as the interpreter counts them. A float whose source text
// a float64 would lose ("79.50") keeps that text in the hidden third word, as the
// interpreter does. A string that would hold a NUL or a lone surrogate cannot be a C
// string here, so those parse to an Err (json::unsupported) instead of a changed value. ----
static int crypto_hexval(unsigned char c);
typedef struct { const char* t; size_t n, i; const char* err; char* msg_extra; } JsP;
static int64_t js_u16_off(const JsP* p) {
  int64_t o = 0;
  for (size_t k = 0; k < p->i && k < p->n; k++) { unsigned char c = (unsigned char)p->t[k]; if ((c & 0xC0) != 0x80) o += c >= 0xF0 ? 2 : 1; }
  return o;
}
static char* js_fail(JsP* p, const char* msg) {
  if (!p->err) { p->err = msg; }
  return NULL;
}
static char* js_failf_str(JsP* p, char* heap_msg) { if (!p->err) { p->err = heap_msg; } return NULL; }
static void js_ws(JsP* p) { while (p->i < p->n && (p->t[p->i] == ' ' || p->t[p->i] == '\t' || p->t[p->i] == '\n' || p->t[p->i] == '\r')) p->i++; }
static void js_utf8_put(JsBuf* b, uint32_t cp) {
  char u[4]; size_t k;
  if (cp < 0x80) { u[0] = (char)cp; k = 1; }
  else if (cp < 0x800) { u[0] = (char)(0xC0 | (cp >> 6)); u[1] = (char)(0x80 | (cp & 63)); k = 2; }
  else if (cp < 0x10000) { u[0] = (char)(0xE0 | (cp >> 12)); u[1] = (char)(0x80 | ((cp >> 6) & 63)); u[2] = (char)(0x80 | (cp & 63)); k = 3; }
  else { u[0] = (char)(0xF0 | (cp >> 18)); u[1] = (char)(0x80 | ((cp >> 12) & 63)); u[2] = (char)(0x80 | ((cp >> 6) & 63)); u[3] = (char)(0x80 | (cp & 63)); k = 4; }
  jsb_put(b, u, k);
}
static int js_hex4(const char* s, uint32_t* out) {
  uint32_t v = 0;
  for (int k = 0; k < 4; k++) { int h = crypto_hexval((unsigned char)s[k]); if (h < 0) return 0; v = v * 16 + (uint32_t)h; }
  *out = v; return 1;
}
// Returns the decoded string (heap) or NULL with p->err set.
static char* js_string(JsP* p) {
  p->i++;
  JsBuf b = {0}; jsb_put(&b, "", 0);
  for (;;) {
    if (p->i >= p->n) return js_fail(p, "unterminated string");
    unsigned char c = (unsigned char)p->t[p->i];
    if (c == '"') { p->i++; return b.p; }
    if (c == '\\') {
      p->i++;
      if (p->i >= p->n) return js_fail(p, "unterminated escape");
      char e = p->t[p->i];
      if (e == '"' || e == '\\' || e == '/') { jsb_put(&b, &e, 1); p->i++; continue; }
      if (e == 'b') { jsb_put(&b, "\b", 1); p->i++; continue; }
      if (e == 'f') { jsb_put(&b, "\f", 1); p->i++; continue; }
      if (e == 'n') { jsb_put(&b, "\n", 1); p->i++; continue; }
      if (e == 'r') { jsb_put(&b, "\r", 1); p->i++; continue; }
      if (e == 't') { jsb_put(&b, "\t", 1); p->i++; continue; }
      if (e == 'u') {
        uint32_t u;
        if (p->i + 5 > p->n) return js_fail(p, "bad \\u escape");
        if (!js_hex4(p->t + p->i + 1, &u)) return js_fail(p, "bad \\u escape");
        p->i += 5;
        if (u >= 0xD800 && u <= 0xDBFF && p->i + 6 <= p->n && p->t[p->i] == '\\' && p->t[p->i + 1] == 'u') {
          uint32_t lo;
          if (js_hex4(p->t + p->i + 2, &lo) && lo >= 0xDC00 && lo <= 0xDFFF) { u = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00); p->i += 6; }
        }
        if (u == 0) return js_fail(p, "unsupported: a NUL character in a string is not in the llvm and wasm backends");
        if (u >= 0xD800 && u <= 0xDFFF) return js_fail(p, "unsupported: a lone surrogate in a string is not in the llvm and wasm backends");
        js_utf8_put(&b, u);
        continue;
      }
      {
        char* m = (char*)malloc(32); snprintf(m, 32, "unknown escape \\%c", e);
        if ((unsigned char)e >= 0x80) { size_t k = 1; while (p->i + k < p->n && ((unsigned char)p->t[p->i + k] & 0xC0) == 0x80) k++; free(m); m = (char*)malloc(32 + k); memcpy(m, "unknown escape \\", 16); memcpy(m + 16, p->t + p->i, k); m[16 + k] = 0; }
        return js_failf_str(p, m);
      }
    }
    if (c < 0x20) return js_fail(p, "raw control character in string");
    jsb_put(&b, (const char*)&c, 1);
    p->i++;
  }
}
typedef struct { int neg; char* d; size_t nd; int64_t scale; int err; } JsDec; // err: 1 not a JSON number, 2 scale past 38, 3 too many digits
static int js_num_dec(const char* raw, size_t n, JsDec* o) {
  size_t k = 0; o->neg = 0; o->err = 1;
  if (k < n && raw[k] == '-') { o->neg = 1; k++; }
  size_t ip = k; while (k < n && raw[k] >= '0' && raw[k] <= '9') k++;
  if (k == ip) return 0;
  size_t ie = k, fp = k, fe = k;
  if (k < n && raw[k] == '.') { k++; fp = k; while (k < n && raw[k] >= '0' && raw[k] <= '9') k++; fe = k; if (fe == fp) return 0; }
  int64_t ex = 0; int exneg = 0;
  if (k < n && (raw[k] == 'e' || raw[k] == 'E')) {
    k++; if (k < n && (raw[k] == '+' || raw[k] == '-')) { exneg = raw[k] == '-'; k++; }
    size_t es = k;
    while (k < n && raw[k] >= '0' && raw[k] <= '9') { if (ex < 100000000) ex = ex * 10 + (raw[k] - '0'); k++; }
    if (k == es) return 0;
    if (exneg) ex = -ex;
  }
  if (k != n) return 0;
  int64_t scale = (int64_t)(fe - fp) - ex;
  size_t di = ie - ip, df = fe - fp;
  int64_t pad = scale < 0 ? -scale : 0;
  if (scale < 0) scale = 0;
  if (scale > 38) { o->err = 2; return 0; }
  if ((int64_t)(di + df) + pad > 200) { o->err = 3; return 0; }
  char* d = (char*)malloc(di + df + (size_t)pad + 1);
  memcpy(d, raw + ip, di); memcpy(d + di, raw + fp, df); memset(d + di + df, '0', (size_t)pad);
  size_t nd = di + df + (size_t)pad; d[nd] = 0;
  size_t z = 0; while (z + 1 < nd && d[z] == '0') z++;
  o->d = d + z; o->nd = nd - z; o->scale = scale;
  if (o->nd == 1 && o->d[0] == '0') o->neg = 0;
  o->err = 0;
  return 1;
}
static int js_keep_raw(const char* raw, size_t n, double f) {
  JsDec a, b;
  if (!js_num_dec(raw, n, &a)) return 1;
  char* s = ruu_rt_f64_to_string(f);
  size_t sl = strlen(s);
  if (sl > 2 && s[sl - 2] == '.' && s[sl - 1] == '0') s[sl - 2] = 0;
  if (strcmp(s, "0.0") == 0) strcpy(s, "0");
  if (!js_num_dec(s, strlen(s), &b)) return 1;
  return !(a.neg == b.neg && a.nd == b.nd && memcmp(a.d, b.d, a.nd) == 0 && a.scale == b.scale);
}
static char* js_number(JsP* p) {
  size_t start = p->i;
  if (p->t[p->i] == '-') p->i++;
  if (p->i < p->n && p->t[p->i] == '0') p->i++;
  else if (p->i < p->n && p->t[p->i] >= '1' && p->t[p->i] <= '9') { while (p->i < p->n && p->t[p->i] >= '0' && p->t[p->i] <= '9') p->i++; }
  else return js_fail(p, "bad number");
  int isf = 0;
  if (p->i < p->n && p->t[p->i] == '.') {
    isf = 1; p->i++;
    if (!(p->i < p->n && p->t[p->i] >= '0' && p->t[p->i] <= '9')) return js_fail(p, "a fraction needs digits after \".\"");
    while (p->i < p->n && p->t[p->i] >= '0' && p->t[p->i] <= '9') p->i++;
  }
  if (p->i < p->n && (p->t[p->i] == 'e' || p->t[p->i] == 'E')) {
    isf = 1; p->i++;
    if (p->i < p->n && (p->t[p->i] == '+' || p->t[p->i] == '-')) p->i++;
    if (!(p->i < p->n && p->t[p->i] >= '0' && p->t[p->i] <= '9')) return js_fail(p, "an exponent needs digits");
    while (p->i < p->n && p->t[p->i] >= '0' && p->t[p->i] <= '9') p->i++;
  }
  size_t len = p->i - start;
  char* raw = dup_range(p->t + start, len);
  if (isf) {
    double f = strtod(raw, NULL);
    if (!isfinite(f)) return js_fail(p, "number is not finite");
    int64_t w; memcpy(&w, &f, 8);
    char* v = js_new(3, w);
    if (js_keep_raw(raw, len, f)) { int64_t rp = (int64_t)(intptr_t)raw; memcpy(v + 16, &rp, 8); }
    return v;
  }
  // an integer: fits int64 or is refused
  int neg = raw[0] == '-';
  const char* dg = raw + neg;
  unsigned __int128 u = 0;
  for (const char* q = dg; *q; q++) { u = u * 10 + (unsigned)(*q - '0'); if (u > ((unsigned __int128)1 << 64)) break; }
  int fits = neg ? u <= ((unsigned __int128)1 << 63) : u <= (((unsigned __int128)1 << 63) - 1);
  if (!fits) return js_fail(p, "integer does not fit in int64");
  int64_t iv = neg ? (int64_t)(0 - (uint64_t)u) : (int64_t)u;
  return js_new(2, iv);
}
// json::decimal: a float whose hidden third word is the decimal's exact text, so it prints
// back digit for digit; the double beside it is that text read with strtod, as Number() does.
char* ruu_std_json_decimal(const char* d) {
  char* text = ruu_rt_dec_to_string(d);
  double f = strtod(text, NULL);
  int64_t w; memcpy(&w, &f, 8);
  char* v = js_new(3, w);
  int64_t rp = (int64_t)(intptr_t)text; memcpy(v + 16, &rp, 8);
  return v;
}
// json::as_decimal: Int is exact; a Float reads its source text, or String(f) when it has none.
char* ruu_std_json_as_decimal(const char* v, const char* file, int32_t line, int32_t col) {
  int64_t t = js_word(v, 0);
  if (t == 2) return std_ok_ptr(dec_new((__int128)js_word(v, 1), 0, 0));
  if (t != 3) return js_wrong(v, "a number");
  const char* raw = js_ptr(v, 2);
  if (!raw) {
    double f; memcpy(&f, v + 8, 8);
    char* s = ruu_rt_f64_to_string(f);
    size_t sl = strlen(s);
    if (sl > 2 && s[sl - 2] == '.' && s[sl - 1] == '0') s[sl - 2] = 0;
    if (strcmp(s, "0.0") == 0) strcpy(s, "0");
    raw = s;
  }
  JsDec a;
  if (!js_num_dec(raw, strlen(raw), &a)) {
    if (a.err == 2) return std_err("json::bad_decimal", "the number has more than 38 fractional digits");
    if (a.err == 3) return std_err("json::bad_decimal", "the number has too many digits");
    char buf[512]; snprintf(buf, sizeof buf, "\"%s\" is not a JSON number", raw);
    return std_err("json::bad_value", buf);
  }
  (void)file; (void)line; (void)col;
  Big u; big_init(&u);
  big_set_digits(&u, a.d, a.nd, a.neg);
  char* res = dec_make(&u, a.scale, 0);
  big_free(&u);
  return std_ok_ptr(res);
}
static char* js_value(JsP* p, int depth);
static char* js_literal(JsP* p, const char* w, int64_t tag, int64_t pay) {
  size_t l = strlen(w);
  if (p->i + l <= p->n && memcmp(p->t + p->i, w, l) == 0) { p->i += l; return js_new(tag, pay); }
  char* m = (char*)malloc(48); snprintf(m, 48, "expected \"%s\"", w);
  return js_failf_str(p, m);
}
static char* js_value(JsP* p, int depth) {
  if (depth > 200) return js_fail(p, "document is nested too deeply");
  js_ws(p);
  if (p->i >= p->n) return js_fail(p, "unexpected end of input");
  unsigned char c = (unsigned char)p->t[p->i];
  if (c == '{') {
    p->i++;
    char* keys = ruu_rt_vec_new(); char* vals = ruu_rt_vec_new();
    char* st = (char*)ruu_rt_alloc(16); memcpy(st, &keys, 8); memcpy(st + 8, &vals, 8);
    js_ws(p);
    if (p->i < p->n && p->t[p->i] == '}') { p->i++; return js_new(6, (int64_t)(intptr_t)st); }
    for (;;) {
      js_ws(p);
      if (!(p->i < p->n && p->t[p->i] == '"')) return js_fail(p, "expected a string key");
      char* k = js_string(p); if (!k) return NULL;
      for (int64_t j = 0, nk = vec_len_of(keys); j < nk; j++) {
        const char* kj; memcpy(&kj, vec_data(keys) + j * 8, 8);
        if (strcmp(kj, k) == 0) { JsBuf b = {0}; jsb_str(&b, "duplicate key "); jsb_quote(&b, k); return js_failf_str(p, b.p); }
      }
      js_ws(p);
      if (!(p->i < p->n && p->t[p->i] == ':')) return js_fail(p, "expected \":\"");
      p->i++;
      std_vec_push_ptr(keys, k);
      char* v = js_value(p, depth + 1); if (!v) return NULL;
      std_vec_push_ptr(vals, v);
      js_ws(p);
      if (p->i < p->n && p->t[p->i] == ',') { p->i++; continue; }
      if (p->i < p->n && p->t[p->i] == '}') { p->i++; return js_new(6, (int64_t)(intptr_t)st); }
      return js_fail(p, "expected \",\" or \"}\"");
    }
  }
  if (c == '[') {
    p->i++;
    char* items = ruu_rt_vec_new();
    char* st = (char*)ruu_rt_alloc(8); memcpy(st, &items, 8);
    js_ws(p);
    if (p->i < p->n && p->t[p->i] == ']') { p->i++; return js_new(5, (int64_t)(intptr_t)st); }
    for (;;) {
      char* v = js_value(p, depth + 1); if (!v) return NULL;
      std_vec_push_ptr(items, v);
      js_ws(p);
      if (p->i < p->n && p->t[p->i] == ',') { p->i++; continue; }
      if (p->i < p->n && p->t[p->i] == ']') { p->i++; return js_new(5, (int64_t)(intptr_t)st); }
      return js_fail(p, "expected \",\" or \"]\"");
    }
  }
  if (c == '"') { char* s = js_string(p); return s ? js_new(4, (int64_t)(intptr_t)s) : NULL; }
  if (c == 't') return js_literal(p, "true", 1, 1);
  if (c == 'f') return js_literal(p, "false", 1, 0);
  if (c == 'n') return js_literal(p, "null", 0, 0);
  if (c == '-' || (c >= '0' && c <= '9')) return js_number(p);
  {
    // JSON.stringify of the one UTF-16 unit the interpreter sees here
    JsBuf b = {0}; jsb_str(&b, "unexpected character ");
    if (c < 0x80) { char one[2] = {(char)c, 0}; jsb_quote(&b, one); }
    else {
      size_t k = 1; while (p->i + k < p->n && ((unsigned char)p->t[p->i + k] & 0xC0) == 0x80) k++;
      if (c >= 0xF0) {
        uint32_t cp = ((c & 7u) << 18) | (((unsigned char)p->t[p->i + 1] & 63u) << 12) | (((unsigned char)p->t[p->i + 2] & 63u) << 6) | ((unsigned char)p->t[p->i + 3] & 63u);
        char u[16]; snprintf(u, sizeof u, "\"\\u%04x\"", 0xD800 + ((cp - 0x10000) >> 10)); jsb_str(&b, u);
      } else { jsb_put(&b, "\"", 1); jsb_put(&b, p->t + p->i, k); jsb_put(&b, "\"", 1); }
    }
    return js_failf_str(p, b.p);
  }
}
char* ruu_std_json_parse(const char* text) {
  JsP p = { text, strlen(text), 0, NULL, NULL };
  char* v = js_value(&p, 0);
  if (v) { js_ws(&p); if (p.i != p.n) { v = js_fail(&p, "trailing content after the document"); } }
  if (!v) {
    const char* code = strncmp(p.err, "unsupported:", 12) == 0 ? "json::unsupported" : "json::bad_value";
    char tail[40]; snprintf(tail, sizeof tail, " at offset %lld", (long long)js_u16_off(&p));
    JsBuf b = {0}; jsb_str(&b, p.err); jsb_str(&b, tail);
    return std_err(code, b.p);
  }
  return std_ok_ptr(v);
}

// Result<string> from slice: a code point range, errors worded as std/string.js words them.
static char* std_ok_ptr(char* p) { return std_res(0, &p); }
static char* std_err_fmt(const char* code, const char* fmt, long long a, long long b) {
  char buf[200];
  snprintf(buf, sizeof buf, fmt, a, b);
  return std_err(code, buf);
}
char* ruu_std_str_slice(const char* s, int64_t start, int64_t end) {
  const uint64_t MAXS = 9007199254740991ULL;
  if ((uint64_t)start > MAXS) return std_err("std::out_of_range", "start is too large");
  if ((uint64_t)end > MAXS) return std_err("std::out_of_range", "end is too large");
  if (start > end) return std_err_fmt("std::out_of_range", "start %lld is after end %lld", start, end);
  int64_t len = ruu_rt_len(s);
  if (end > len) return std_err_fmt("std::out_of_range", "end %lld is past the end of the string (%lld)", end, len);
  const unsigned char* p = (const unsigned char*)s;
  for (int64_t i = 0; i < start; i++) p += std_utf8_len_at(p);
  const unsigned char* q = p;
  for (int64_t i = start; i < end; i++) q += std_utf8_len_at(q);
  return std_ok_ptr(dup_range((const char*)p, (size_t)(q - p)));
}
static char* std_quoted_err(const char* code, const char* before, const char* s, const char* after) {
  size_t n = strlen(before) + strlen(s) + strlen(after) + 3;
  char* b = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(b, n, "%s\"%s\"%s", before, s, after);
  // before is always empty here: the message is "<s>" followed by the tail
  char* r = std_err(code, b);
  return r;
}
char* ruu_std_str_parse_int(const char* s) {
  char* t = std_trim(s, 1, 1);
  const char* p = t;
  int neg = 0;
  if (*p == '+' || *p == '-') { neg = *p == '-'; p++; }
  if (*p == 0) return std_quoted_err("std::bad_number", "", s, " is not an integer");
  unsigned __int128 acc = 0;
  int over = 0;
  for (const char* q = p; *q; q++) {
    if (*q < '0' || *q > '9') return std_quoted_err("std::bad_number", "", s, " is not an integer");
    if (!over) {
      acc = acc * 10 + (unsigned)(*q - '0');
      if (acc > ((unsigned __int128)1 << 64)) over = 1;
    }
  }
  unsigned __int128 lim = neg ? ((unsigned __int128)1 << 63) : (((unsigned __int128)1 << 63) - 1);
  if (over || acc > lim) return std_quoted_err("std::overflow", "", s, " does not fit in int64");
  int64_t v = neg ? (int64_t)(0 - (uint64_t)acc) : (int64_t)acc;
  return std_ok_i64(v);
}
char* ruu_std_str_parse_float(const char* s) {
  char* t = std_trim(s, 1, 1);
  const char* p = t;
  if (*p == '+' || *p == '-') p++;
  int digits = 0;
  while (*p >= '0' && *p <= '9') { p++; digits++; }
  if (digits > 0) {
    if (*p == '.') { p++; while (*p >= '0' && *p <= '9') p++; }
  } else {
    if (*p != '.') return std_quoted_err("std::bad_number", "", s, " is not a decimal float");
    p++;
    int fd = 0;
    while (*p >= '0' && *p <= '9') { p++; fd++; }
    if (fd == 0) return std_quoted_err("std::bad_number", "", s, " is not a decimal float");
  }
  if (*p == 'e' || *p == 'E') {
    p++;
    if (*p == '+' || *p == '-') p++;
    int ed = 0;
    while (*p >= '0' && *p <= '9') { p++; ed++; }
    if (ed == 0) return std_quoted_err("std::bad_number", "", s, " is not a decimal float");
  }
  if (*p != 0) return std_quoted_err("std::bad_number", "", s, " is not a decimal float");
  double v = strtod(t, NULL);
  if (!isfinite(v)) return std_quoted_err("std::range", "", s, " is not finite");
  int64_t bits;
  memcpy(&bits, &v, 8);
  return std_res(0, &bits);
}
// JavaScript's less-than on strings compares UTF-16 code units. In UTF-8 order, an astral
// code point (U+10000 and up) sorts above U+E000-U+FFFF; in UTF-16 its leading
// surrogate sorts below them. This compares the way the interpreter does.
static uint32_t std_u16_key(uint32_t cp) { return cp >= 0x10000 ? 0xD800 + ((cp - 0x10000) >> 10) : cp; }
int64_t ruu_std_str_compare(const char* a, const char* b) {
  const unsigned char* p = (const unsigned char*)a;
  const unsigned char* q = (const unsigned char*)b;
  for (;;) {
    if (!*p || !*q) return (*p ? 1 : 0) - (*q ? 1 : 0);
    // ASCII code units have the same order in UTF-8 and UTF-16.
    if (*p < 0x80 && *q < 0x80) {
      if (*p != *q) return *p < *q ? -1 : 1;
      p++; q++; continue;
    }
    int na, nb;
    uint32_t ca = std_decode(p, &na), cb = std_decode(q, &nb);
    if (ca != cb) {
      uint32_t ka = std_u16_key(ca), kb = std_u16_key(cb);
      if (ka != kb) return ka < kb ? -1 : 1;
      return ca < cb ? -1 : 1;
    }
    p += na; q += nb;
  }
}

char* ruu_rt_vec_clone(char* v, char* (*f)(char*)) {
  int64_t n = vec_len_of(v);
  char* out = ruu_rt_vec_new();
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc(n * 8);
    memcpy(d, vec_data(v), (size_t)n * 8);
    if (f) {
      for (int64_t i = 0; i < n; i++) {
        char* e; memcpy(&e, d + i * 8, 8);
        char* ce = f(e);
        memcpy(d + i * 8, &ce, 8);
      }
    }
    vec_data_set(out, d); vec_cap_set(out, n); vec_len_set(out, n);
  }
  return out;
}

// error_code / error_message of a Result (Ok has no error: empty string) or of a bare StdError.
char* ruu_std_error_field(const char* v, int64_t field, int64_t is_result) {
  const char* err = v;
  if (is_result) {
    int64_t tag; memcpy(&tag, v, 8);
    if (tag == 0) return dup_range("", 0);
    memcpy(&err, v + 8, 8);
  }
  const char* s; memcpy(&s, err + field * 8, 8);
  return dup_range(s, strlen(s));
}

// ---- std::collections, round two (scalar and string elements only) ----
static char* std_vec_copy_slots(const char* v, int64_t from, int64_t to) {
  char* out = ruu_rt_vec_new();
  int64_t n = to - from;
  if (n > 0) {
    char* d = (char*)ruu_rt_alloc(n * 8);
    memcpy(d, vec_data(v) + from * 8, (size_t)n * 8);
    vec_data_set(out, d); vec_cap_set(out, n); vec_len_set(out, n);
  }
  return out;
}
char* ruu_std_vec_reverse(const char* v) {
  int64_t n = vec_len_of(v);
  char* out = std_vec_copy_slots(v, 0, n);
  int64_t* a = (int64_t*)vec_data(out);
  for (int64_t i = 0, j = n - 1; i < j; i++, j--) { int64_t t = a[i]; a[i] = a[j]; a[j] = t; }
  return out;
}
char* ruu_std_vec_concat(const char* a, const char* b) {
  int64_t na = vec_len_of(a), nb = vec_len_of(b);
  char* out = ruu_rt_vec_new();
  if (na + nb > 0) {
    char* d = (char*)ruu_rt_alloc((na + nb) * 8);
    if (na) memcpy(d, vec_data(a), (size_t)na * 8);
    if (nb) memcpy(d + na * 8, vec_data(b), (size_t)nb * 8);
    vec_data_set(out, d); vec_cap_set(out, na + nb); vec_len_set(out, na + nb);
  }
  return out;
}
char* ruu_std_vec_get(const char* v, int64_t i) {
  if ((uint64_t)i > 9007199254740991ULL) return std_err("std::out_of_range", "index is too large");
  int64_t len = vec_len_of(v);
  if (i >= len) return std_err_fmt("std::out_of_range", "index %lld is out of range for length %lld", i, len);
  int64_t w; memcpy(&w, vec_data(v) + i * 8, 8);
  return std_res(0, &w);
}
char* ruu_std_vec_index_of_int(const char* v, int64_t x) {
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) if (vec_i64_at(v, i) == x) return std_opt_i64(i);
  return NULL;
}
char* ruu_std_vec_index_of_string(const char* v, const char* x) {
  for (int64_t i = 0, n = vec_len_of(v); i < n; i++) {
    const char* e; memcpy(&e, vec_data(v) + i * 8, 8);
    if (strcmp(e, x) == 0) return std_opt_i64(i);
  }
  return NULL;
}
char* ruu_std_vec_min_int(const char* v) {
  int64_t n = vec_len_of(v);
  if (n == 0) return NULL;
  int64_t m = vec_i64_at(v, 0);
  for (int64_t i = 1; i < n; i++) if (vec_i64_at(v, i) < m) m = vec_i64_at(v, i);
  return std_opt_i64(m);
}
char* ruu_std_vec_max_int(const char* v) {
  int64_t n = vec_len_of(v);
  if (n == 0) return NULL;
  int64_t m = vec_i64_at(v, 0);
  for (int64_t i = 1; i < n; i++) if (vec_i64_at(v, i) > m) m = vec_i64_at(v, i);
  return std_opt_i64(m);
}
static const char* std_slot_get(const uint64_t* a, int64_t i) { return (const char*)(uintptr_t)a[i]; }
static void std_slot_set(uint64_t* a, int64_t i, const char* p) { a[i] = (uint64_t)(uintptr_t)p; }
static char* std_sorted_strings(const char* v) {
  char* out = std_vec_copy_slots(v, 0, vec_len_of(v));
  int64_t n = vec_len_of(out);
  uint64_t* a = (uint64_t*)vec_data(out);
  for (int64_t gap = n / 2; gap > 0; gap /= 2) {
    for (int64_t i = gap; i < n; i++) {
      const char* t = std_slot_get(a, i); int64_t j = i;
      while (j >= gap && ruu_std_str_compare(std_slot_get(a, j - gap), t) > 0) { a[j] = a[j - gap]; j -= gap; }
      std_slot_set(a, j, t);
    }
  }
  return out;
}
char* ruu_std_vec_sort_string(const char* v) { return std_sorted_strings(v); }
char* ruu_std_vec_unique_string(const char* v) {
  char* s = std_sorted_strings(v);
  int64_t n = vec_len_of(s), k = 0;
  uint64_t* a = (uint64_t*)vec_data(s);
  for (int64_t i = 0; i < n; i++) if (i == 0 || strcmp(std_slot_get(a, i), std_slot_get(a, i - 1)) != 0) a[k++] = a[i];
  vec_len_set(s, k);
  return s;
}

// ---- string::to_upper / to_lower: tables generated from the JavaScript engine ----
${UNICODE_CASE_C}
static int std_in_ranges(const uint32_t* r, int n, uint32_t cp) {
  int lo = 0, hi = n - 1;
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    if (cp < r[2 * mid]) hi = mid - 1;
    else if (cp > r[2 * mid + 1]) lo = mid + 1;
    else return 1;
  }
  return 0;
}
static int std_map_lookup(const uint32_t* k, int n, uint32_t cp) {
  int lo = 0, hi = n - 1;
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    if (cp < k[mid]) hi = mid - 1;
    else if (cp > k[mid]) lo = mid + 1;
    else return mid;
  }
  return -1;
}
static char* std_put_cp(char* o, uint32_t c) {
  if (c < 0x80) { *o++ = (char)c; }
  else if (c < 0x800) { *o++ = (char)(0xC0 | (c >> 6)); *o++ = (char)(0x80 | (c & 0x3F)); }
  else if (c < 0x10000) { *o++ = (char)(0xE0 | (c >> 12)); *o++ = (char)(0x80 | ((c >> 6) & 0x3F)); *o++ = (char)(0x80 | (c & 0x3F)); }
  else { *o++ = (char)(0xF0 | (c >> 18)); *o++ = (char)(0x80 | ((c >> 12) & 0x3F)); *o++ = (char)(0x80 | ((c >> 6) & 0x3F)); *o++ = (char)(0x80 | (c & 0x3F)); }
  return o;
}
static char* std_case(const char* s, int upper) {
  size_t n = strlen(s);
  // Decode once so the final-sigma rule can look both ways.
  uint32_t* cp = (uint32_t*)ruu_rt_alloc((int64_t)(n + 1) * 4);
  size_t m = 0;
  for (const unsigned char* p = (const unsigned char*)s; *p;) { int l; cp[m++] = std_decode(p, &l); p += l; }
  char* out = (char*)ruu_rt_alloc((int64_t)(n * 12 + 1));
  char* o = out;
  for (size_t i = 0; i < m; i++) {
    uint32_t c = cp[i];
    if (!upper && c == 0x3A3) {
      size_t b = i;
      int before = 0;
      while (b > 0) {
        uint32_t x = cp[--b];
        if (std_in_ranges(ruu_ign_R, ruu_ign_N, x)) continue;
        before = std_in_ranges(ruu_cased_R, ruu_cased_N, x);
        break;
      }
      int after = 0;
      for (size_t a = i + 1; a < m; a++) {
        uint32_t x = cp[a];
        if (std_in_ranges(ruu_ign_R, ruu_ign_N, x)) continue;
        after = std_in_ranges(ruu_cased_R, ruu_cased_N, x);
        break;
      }
      o = std_put_cp(o, (before && !after) ? 0x3C2 : 0x3C3);
      continue;
    }
    int at = upper ? std_map_lookup(ruu_up_K, ruu_up_N, c) : std_map_lookup(ruu_low_K, ruu_low_N, c);
    if (at < 0) { o = std_put_cp(o, c); continue; }
    uint32_t off = (upper ? ruu_up_O[at] : ruu_low_O[at]);
    uint32_t cnt = off & 3, base = off >> 2;
    for (uint32_t k = 0; k < cnt; k++) o = std_put_cp(o, upper ? ruu_up_V[base + k] : ruu_low_V[base + k]);
  }
  *o = 0;
  return out;
}
char* ruu_std_str_to_upper(const char* s) { return std_case(s, 1); }
char* ruu_std_str_to_lower(const char* s) { return std_case(s, 0); }
// string::split_whitespace and string::trim_matches. Both use std_is_ws, the same predicate
// string::trim uses, so the native backends and the js backend accept exactly the same characters.
char* ruu_std_str_split_whitespace(const char* s) {
  char* v = ruu_rt_vec_new();
  const unsigned char* p = (const unsigned char*)s;
  while (*p) {
    int l; uint32_t c = std_decode(p, &l);
    if (!std_is_ws(c)) break;
    p += l;
  }
  while (*p) {
    const unsigned char* start = p;
    while (*p) { int l; uint32_t c = std_decode(p, &l); if (std_is_ws(c)) break; p += l; }
    std_vec_push_range(v, (const char*)start, (size_t)(p - start));
    while (*p) { int l; uint32_t c = std_decode(p, &l); if (!std_is_ws(c)) break; p += l; }
  }
  return v;
}
char* ruu_std_str_insert(const char* s, int64_t at, const char* ins) {
  int64_t len = ruu_rt_len(s);
  if (at < 0 || at > len) return std_err_fmt("std::out_of_range", "index %lld is past the end of the string (%lld)", at, len);
  const unsigned char* p = (const unsigned char*)s;
  for (int64_t i = 0; i < at; i++) p += std_utf8_len_at(p);
  size_t head = (size_t)(p - (const unsigned char*)s);
  size_t insn = strlen(ins);
  size_t tail = strlen((const char*)p);
  char* out = (char*)ruu_rt_alloc((int64_t)(head + insn + tail + 1));
  memcpy(out, s, head);
  memcpy(out + head, ins, insn);
  memcpy(out + head + insn, p, tail + 1);
  return std_ok_ptr(out);
}
char* ruu_std_str_remove(const char* s, int64_t at, int64_t count) {
  int64_t len = ruu_rt_len(s);
  if (at < 0 || at > len) return std_err_fmt("std::out_of_range", "index %lld is past the end of the string (%lld)", at, len);
  if (count < 0) return std_err_fmt("std::out_of_range", "count %lld is negative in a string of %lld", count, len);
  if (count > len - at) return std_err_fmt("std::out_of_range", "removing %lld from %lld runs past the end", count, at);
  const unsigned char* p = (const unsigned char*)s;
  for (int64_t i = 0; i < at; i++) p += std_utf8_len_at(p);
  const unsigned char* q = p;
  for (int64_t i = 0; i < count; i++) q += std_utf8_len_at(q);
  size_t head = (size_t)(p - (const unsigned char*)s);
  size_t tail = strlen((const char*)q);
  char* out = (char*)ruu_rt_alloc((int64_t)(head + tail + 1));
  memcpy(out, s, head);
  memcpy(out + head, q, tail + 1);
  return std_ok_ptr(out);
}
char* ruu_std_str_trim_matches(const char* s, const char* set) {
  // The set is short (a handful of characters), so a linear scan beats building a hash.
  size_t n = 0;
  for (const unsigned char* p = (const unsigned char*)set; *p;) { int l; std_decode(p, &l); p += l; n++; }
  uint32_t* t = (uint32_t*)ruu_rt_alloc((int64_t)(n + 1) * 4);
  size_t k = 0;
  for (const unsigned char* p = (const unsigned char*)set; *p;) { int l; t[k++] = std_decode(p, &l); p += l; }
  const unsigned char* b = (const unsigned char*)s;
  const unsigned char* e = b + strlen(s);
  while (b < e) {
    int l; uint32_t c = std_decode(b, &l);
    size_t i = 0; int hit = 0;
    while (i < k) { if (t[i] == c) { hit = 1; break; } i++; }
    if (!hit) break;
    b += l;
  }
  while (e > b) {
    const unsigned char* q = e - 1;
    while (q > b && (*q & 0xC0) == 0x80) q--;
    int l; uint32_t c = std_decode(q, &l);
    size_t i = 0; int hit = 0;
    while (i < k) { if (t[i] == c) { hit = 1; break; } i++; }
    if (!hit) break;
    e = q;
  }
  return dup_range((const char*)b, (size_t)(e - b));
}
// The is_* tests: a non-empty string whose every code point is in the class, as the
// interpreter's /^[\p{...}]+$/u tests are.
static int32_t std_all_in(const char* s, const uint32_t* r, int n, const uint32_t* r2, int n2) {
  if (!*s) return 0;
  for (const unsigned char* p = (const unsigned char*)s; *p;) {
    int l; uint32_t c = std_decode(p, &l); p += l;
    if (!(std_in_ranges(r, n, c) || (r2 && std_in_ranges(r2, n2, c)))) return 0;
  }
  return 1;
}
int32_t ruu_std_str_is_alphabetic(const char* s) { return std_all_in(s, ruu_alpha_R, ruu_alpha_N, 0, 0); }
int32_t ruu_std_str_is_ascii(const char* s) { for (; *s; s++) if ((unsigned char)*s >= 0x80) return 0; return 1; }
int32_t ruu_std_str_is_ident(const char* s) {
  if (!*s) return 0;
  for (size_t i = 0; s[i]; i++) {
    unsigned char c = (unsigned char)s[i];
    int alpha = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
    int digit = c >= '0' && c <= '9';
    if (!(alpha || (i > 0 && digit))) return 0;
  }
  return 1;
}
int32_t ruu_std_str_is_numtext(const char* s) {
  if (*s == '+' || *s == '-') s++;
  if (!*s) return 0;
  for (; *s; s++) if (*s < '0' || *s > '9') return 0;
  return 1;
}
int32_t ruu_std_str_has_ctl(const char* s) {
  for (; *s; s++) { unsigned char c = (unsigned char)*s; if ((c < 0x20 && c != 9 && c != 10 && c != 13) || c == 0x7f) return 1; }
  return 0;
}
int32_t ruu_std_str_max_len_ok(const char* s, int64_t n, const char* file, int32_t line, int32_t col) {
  if (n < 0) std_value_trap(file, line, col, "string::max_len_ok: limit must not be negative (std::bad_arg)");
  int64_t cnt = 0;
  for (; *s; s++) if (((unsigned char)*s & 0xC0) != 0x80) cnt++;
  return cnt <= n;
}
int32_t ruu_std_str_is_digit(const char* s) { return std_all_in(s, ruu_nd_R, ruu_nd_N, 0, 0); }
int32_t ruu_std_str_is_alphanumeric(const char* s) { return std_all_in(s, ruu_alpha_R, ruu_alpha_N, ruu_nd_R, ruu_nd_N); }
int32_t ruu_std_str_is_whitespace(const char* s) { return std_all_in(s, ruu_ws_R, ruu_ws_N, 0, 0); }
int32_t ruu_std_str_is_uppercase(const char* s) { return std_all_in(s, ruu_upper_R, ruu_upper_N, 0, 0); }
int32_t ruu_std_str_is_lowercase(const char* s) { return std_all_in(s, ruu_lower_R, ruu_lower_N, 0, 0); }
int32_t ruu_std_str_is_punctuation(const char* s) { return std_all_in(s, ruu_punct_R, ruu_punct_N, 0, 0); }

// ---- std::math decimals. Arbitrary precision, like the interpreter's BigInts. ----
static char* dec_abs_of(const char* a) {
  if (!dec_is_neg(a)) return (char*)a;
  return ruu_rt_dec_neg(a);
}
char* ruu_std_dec_abs(const char* a) { return dec_abs_of(a); }
char* ruu_std_dec_min(const char* a, const char* b) { return ruu_rt_dec_cmp(a, b) <= 0 ? (char*)a : (char*)b; }
char* ruu_std_dec_max(const char* a, const char* b) { return ruu_rt_dec_cmp(a, b) >= 0 ? (char*)a : (char*)b; }
int64_t ruu_std_dec_compare(const char* a, const char* b) { return ruu_rt_dec_cmp(a, b); }
// decimal_mul: the product keeps both scales, so it is refused past 38 fractional digits.
char* ruu_std_dec_mul(const char* a, const char* b, const char* file, int32_t line, int32_t col) {
  if (dec_s(a) + dec_s(b) > 38) std_value_trap(file, line, col, "math::decimal_mul: product scale is too large (max 38) (std::bad_scale)");
  return ruu_rt_dec_op(2, a, b, file, line, col);
}
char* ruu_std_math_rounding_modes(void) {
  static const char* const m[] = { "down", "up", "floor", "ceil", "half_up", "half_down", "half_even" };
  char* v = ruu_rt_vec_new();
  for (int i = 0; i < 7; i++) std_vec_push_ptr(v, dup_range(m[i], strlen(m[i])));
  return v;
}
// A stable merge sort over the decimal pointers, ordered by value; equal values keep
// their order, like Array.prototype.sort does for the interpreter.
char* ruu_std_vec_sort_decimal(const char* v) {
  int64_t n = vec_len_of(v);
  char* out = ruu_rt_vec_new();
  if (n > 0) {
    uint64_t* a = (uint64_t*)ruu_rt_alloc(n * 8);
    uint64_t* b = (uint64_t*)ruu_rt_alloc(n * 8);
    memcpy(a, vec_data(v), (size_t)n * 8);
    for (int64_t w = 1; w < n; w *= 2) {
      for (int64_t lo = 0; lo < n; lo += 2 * w) {
        int64_t mid = lo + w < n ? lo + w : n, hi = lo + 2 * w < n ? lo + 2 * w : n;
        int64_t i = lo, j = mid, k = lo;
        while (i < mid && j < hi) b[k++] = ruu_rt_dec_cmp((const char*)(uintptr_t)a[j], (const char*)(uintptr_t)a[i]) < 0 ? a[j++] : a[i++];
        while (i < mid) b[k++] = a[i++];
        while (j < hi) b[k++] = a[j++];
      }
      uint64_t* t = a; a = b; b = t;
    }
    vec_data_set(out, (char*)a); vec_cap_set(out, n); vec_len_set(out, n);
  }
  return out;
}
char* ruu_std_dec_add(const char* a, const char* b, const char* file, int32_t line, int32_t col) { return ruu_rt_dec_op(0, a, b, file, line, col); }
char* ruu_std_dec_sub(const char* a, const char* b, const char* file, int32_t line, int32_t col) { return ruu_rt_dec_op(1, a, b, file, line, col); }
char* ruu_std_dec_abs_diff(const char* a, const char* b, const char* file, int32_t line, int32_t col) {
  return dec_abs_of(ruu_rt_dec_op(1, a, b, file, line, col));
}
static char* std_scale_err(int64_t scale) {
  if (scale < 0) return std_err("std::out_of_range", "scale must not be negative");
  if (scale > 9007199254740991LL) return std_err("std::out_of_range", "scale is too large");
  if (scale > 38) return std_err("std::bad_scale", "scale is too large (max 38)");
  return 0;
}
static int std_mode_ok(const char* m) {
  static const char* ok[] = {"down", "up", "floor", "ceil", "half_up", "half_down", "half_even"};
  for (int i = 0; i < 7; i++) if (strcmp(m, ok[i]) == 0) return 1;
  return 0;
}
static char* std_bad_mode(const char* m) {
  size_t n = strlen(m) + 40;
  char* b = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(b, n, "unknown rounding mode \"%s\"", m);
  return std_err("std::bad_rounding_mode", b);
}
char* ruu_std_dec_rescale(const char* v, int64_t scale, const char* mode, const char* file, int32_t line, int32_t col) {
  if (!std_mode_ok(mode)) return std_bad_mode(mode);
  char* se = std_scale_err(scale);
  if (se) return se;
  int64_t s = dec_s(v);
  Big u, out; big_init(&u); big_init(&out);
  dec_load(&u, v);
  if (scale >= s) dec_scale_big(&out, &u, scale - s);
  else {
    Big p; big_init(&p);
    big_pow10(&p, s - scale);
    round_div_big(&out, &u, &p, mode, file, line, col);
    big_free(&p);
  }
  char* res = dec_make(&out, scale, dec_m(v));
  big_free(&u); big_free(&out);
  return std_ok_ptr(res);
}
char* ruu_std_dec_round(const char* v, int64_t scale, const char* mode, const char* file, int32_t line, int32_t col) { return ruu_std_dec_rescale(v, scale, mode, file, line, col); }
char* ruu_std_dec_trunc(const char* v) {
  Big u, p, q; big_init(&u); big_init(&p); big_init(&q);
  dec_load(&u, v);
  big_pow10(&p, dec_s(v));
  big_divmod(&q, NULL, &u, &p);
  char* res = dec_make(&q, 0, dec_m(v));
  big_free(&u); big_free(&p); big_free(&q);
  return std_ok_ptr(res);
}
char* ruu_std_dec_div(const char* a, const char* b, int64_t scale, const char* mode, const char* file, int32_t line, int32_t col) {
  char* se = std_scale_err(scale);
  if (se) return se;
  if (!std_mode_ok(mode)) return std_bad_mode(mode);
  if (dec_is_zero(b)) return std_err("std::div_zero", "division by zero");
  return std_ok_ptr(dec_div_to_scale(a, b, scale, mode, file, line, col));
}
char* ruu_std_dec_parse(const char* text, const char* file, int32_t line, int32_t col) {
  (void)file; (void)line; (void)col;
  char* t = std_trim(text, 1, 1);
  const char* p = t;
  int neg = 0;
  if (*p == '+' || *p == '-') { neg = *p == '-'; p++; }
  const char* ip = p;
  int id = 0;
  while (*p >= '0' && *p <= '9') { p++; id++; }
  const char* fp = p;
  int fd = 0;
  if (id > 0) {
    if (*p == '.') { p++; fp = p; while (*p >= '0' && *p <= '9') { p++; fd++; } }
  } else {
    if (*p != '.') return std_quoted_err("std::bad_decimal", "", text, " is not a decimal number");
    p++; fp = p;
    while (*p >= '0' && *p <= '9') { p++; fd++; }
    if (fd == 0) return std_quoted_err("std::bad_decimal", "", text, " is not a decimal number");
  }
  if (*p != 0) return std_quoted_err("std::bad_decimal", "", text, " is not a decimal number");
  if (fd > 38) return std_err("std::bad_scale", "more than 38 fractional digits");
  char* all = (char*)malloc((size_t)(id + fd) + 1);
  memcpy(all, ip, (size_t)id); memcpy(all + id, fp, (size_t)fd);
  Big u; big_init(&u);
  big_set_digits(&u, all, (size_t)(id + fd), neg);
  char* res = dec_make(&u, fd, 0);
  big_free(&u); free(all);
  return std_ok_ptr(res);
}

// ---- std::crypto bytes and secret. A bytes or secret value is one heap block: an 8-byte
// length, then the data. Both are immutable, so sharing the pointer is a copy. ----
static char* crypto_block(int64_t n) {
  char* b = (char*)ruu_rt_alloc(8 + n + 1);
  memcpy(b, &n, 8);
  return b;
}
static int64_t crypto_len(const char* b) { int64_t n; memcpy(&n, b, 8); return n; }
void ruu_rt_wipe_secret(char* b) { if (!b) return; int64_t n = crypto_len(b); volatile unsigned char* d = (volatile unsigned char*)b + 8; for (int64_t i = 0; i < n; i++) d[i] = (unsigned char)0; }
static unsigned char* crypto_data(const char* b) { return (unsigned char*)b + 8; }
// JavaScript's \s: ASCII whitespace plus these code points. from_hex removes them first.
static int crypto_is_js_space(uint32_t c) {
  return c == 9 || c == 10 || c == 11 || c == 12 || c == 13 || c == 32 || c == 0xa0 || c == 0x1680 ||
         (c >= 0x2000 && c <= 0x200a) || c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f ||
         c == 0x3000 || c == 0xfeff;
}
static int crypto_hexval(unsigned char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}
char* ruu_std_crypto_from_hex(const char* s, const char* file, int32_t line, int32_t col) {
  size_t n = strlen(s);
  unsigned char* digits = (unsigned char*)ruu_rt_alloc((int64_t)n + 1);
  size_t k = 0;
  const unsigned char* p = (const unsigned char*)s;
  while (*p) {
    uint32_t c = *p;
    size_t w = 1;
    if (c >= 0xf0) { w = 4; c = ((c & 7) << 18) | ((p[1] & 63) << 12) | ((p[2] & 63) << 6) | (p[3] & 63); }
    else if (c >= 0xe0) { w = 3; c = ((c & 15) << 12) | ((p[1] & 63) << 6) | (p[2] & 63); }
    else if (c >= 0xc0) { w = 2; c = ((c & 31) << 6) | (p[1] & 63); }
    if (!crypto_is_js_space(c)) {
      if (w != 1 || crypto_hexval((unsigned char)c) < 0) ruu_rt_trap(file, line, col, "crypto", "invalid hex string");
      digits[k++] = (unsigned char)c;
    }
    p += w;
  }
  if (k % 2) ruu_rt_trap(file, line, col, "crypto", "invalid hex string");
  char* out = crypto_block((int64_t)(k / 2));
  for (size_t i = 0; i < k / 2; i++) crypto_data(out)[i] = (unsigned char)(crypto_hexval(digits[2 * i]) * 16 + crypto_hexval(digits[2 * i + 1]));
  return out;
}
int32_t ruu_std_bytes_eq(const char* a, const char* b) {
  int64_t n = crypto_len(a);
  return n == crypto_len(b) && memcmp(a + 8, b + 8, (size_t)n) == 0;
}
char* ruu_std_crypto_to_hex(const char* b) {
  int64_t n = crypto_len(b);
  char* out = (char*)ruu_rt_alloc(2 * n + 1);
  static const char H[] = "0123456789abcdef";
  const unsigned char* d = (const unsigned char*)b + 8;
  for (int64_t i = 0; i < n; i++) { out[2 * i] = H[d[i] >> 4]; out[2 * i + 1] = H[d[i] & 15]; }
  out[2 * n] = 0;
  return out;
}
// ---- binary::*. Same block shape as crypto bytes. Messages follow std/binary.js. ----
static char* bin_new(int64_t n) { return crypto_block(n); }
static char* bin_from(const unsigned char* d, int64_t n) { char* b = crypto_block(n); if (n) memcpy(b + 8, d, (size_t)n); b[8 + n] = 0; return b; }
int64_t ruu_std_bin_len(const char* b) { return crypto_len(b); }
char* ruu_std_core_ok_i64(int64_t v) { return std_ok_i64(v); }
char* ruu_std_core_ok_f(double v) { return std_res(0, &v); }
char* ruu_std_core_ok_f_i(int64_t v) { double d = (double)v; return std_res(0, &d); }
char* ruu_std_core_ok_f_u(int64_t v) { double d = (double)(uint64_t)v; return std_res(0, &d); }
char* ruu_std_core_bad_arg(const char* msg) { return std_err("std::bad_arg", msg); }
char* ruu_std_core_to_int_u(int64_t v) {
  if (v >= 0) return std_ok_i64(v);
  char b[64]; snprintf(b, sizeof b, "%llu does not fit in int64", (unsigned long long)(uint64_t)v);
  return std_err("std::overflow", b);
}
// JavaScript's String(v) for a finite |v| >= 2^63: shortest digits that round-trip, then
// the integer form up to 21 digits and d.ddde+N after that.
static const char* core_js_big(double v) {
  char buf[40]; int prec = 0;
  for (; prec < 17; prec++) { snprintf(buf, sizeof buf, "%.*e", prec, v); if (strtod(buf, NULL) == v) break; }
  snprintf(buf, sizeof buf, "%.*e", prec, v);
  char digits[24]; int k = 0; const char* p = buf; int neg = 0;
  if (*p == '-') { neg = 1; p++; }
  for (; *p && *p != 'e'; p++) if (*p != '.') digits[k++] = *p;
  digits[k] = 0;
  int ex = atoi(p + 1), n = ex + 1;
  char* o = (char*)ruu_rt_alloc(64);
  size_t q = 0;
  if (neg) o[q++] = '-';
  if (n <= 21) {
    for (int i = 0; i < n; i++) o[q++] = i < k ? digits[i] : '0';
  } else {
    o[q++] = digits[0];
    if (k > 1) { o[q++] = '.'; for (int i = 1; i < k; i++) o[q++] = digits[i]; }
    q += (size_t)snprintf(o + q, 12, "e+%d", n - 1);
  }
  o[q] = 0;
  return o;
}
char* ruu_std_core_to_int_f(double v) {
  if (v != v || v == 1.0 / 0.0 || v == -1.0 / 0.0) return std_err("std::bad_arg", "cannot convert a non-finite float to int64");
  double t = v < 0 ? -floor(-v) : floor(v);
  if (t < -9223372036854775808.0 || t >= 9223372036854775808.0) {
    const char* s = core_js_big(v);
    size_t n = strlen(s) + 32;
    char* m = (char*)ruu_rt_alloc((int64_t)n);
    snprintf(m, n, "%s does not fit in int64", s);
    return std_err("std::overflow", m);
  }
  return std_ok_i64((int64_t)t);
}
char* ruu_std_core_err(const char* c, const char* m) { return std_err(c, m); }
char* ruu_std_bin_concat0(const char* a) { return (char*)a; }
char* ruu_std_bin_get(const char* b, int64_t i) {
  if ((uint64_t)i > 9007199254740991ULL) return std_err("std::out_of_range", "index is too large");
  int64_t n = crypto_len(b);
  if (i >= n) return std_err_fmt("std::out_of_range", "index %lld is out of range for length %lld", i, n);
  return std_ok_i64((int64_t)((const unsigned char*)b)[8 + i]);
}
char* ruu_std_bin_slice(const char* b, int64_t lo, int64_t hi) {
  if ((uint64_t)lo > 9007199254740991ULL) return std_err("std::out_of_range", "start is too large");
  if ((uint64_t)hi > 9007199254740991ULL) return std_err("std::out_of_range", "end is too large");
  if (lo > hi) return std_err_fmt("std::out_of_range", "start %lld is after end %lld", lo, hi);
  int64_t n = crypto_len(b);
  if (hi > n) return std_err_fmt("std::out_of_range", "end %lld is past the end of the buffer (%lld)", hi, n);
  return std_ok_ptr(bin_from((const unsigned char*)b + 8 + lo, hi - lo));
}
char* ruu_std_bin_concat(const char* a, const char* b) {
  int64_t x = crypto_len(a), y = crypto_len(b);
  char* o = bin_new(x + y);
  if (x) memcpy(o + 8, a + 8, (size_t)x);
  if (y) memcpy(o + 8 + x, b + 8, (size_t)y);
  o[8 + x + y] = 0;
  return o;
}
char* ruu_std_bin_repeat(const char* b, int64_t k, const char* file, int32_t line, int32_t col) {
  int64_t n = crypto_len(b);
  if (n > 0 && (uint64_t)k > (uint64_t)(16777216 / n)) ruu_rt_trap(file, line, col, "std", "binary::repeat: the repeated buffer would be too large");
  if (n == 0) k = 0;
  char* o = bin_new(n * k);
  for (int64_t i = 0; i < k; i++) memcpy(o + 8 + i * n, b + 8, (size_t)n);
  o[8 + n * k] = 0;
  return o;
}
char* ruu_std_bin_zero(int64_t n, const char* file, int32_t line, int32_t col) {
  if ((uint64_t)n > 1073741824ULL) ruu_rt_trap(file, line, col, "std", "binary::zero: length is too large on this backend (max 1073741824)");
  char* o = bin_new(n);
  memset(o + 8, 0, (size_t)n + 1);
  return o;
}
char* ruu_std_bin_from_utf8(const char* s) { return bin_from((const unsigned char*)s, (int64_t)strlen(s)); }
char* ruu_std_bin_to_utf8(const char* b, const char* file, int32_t line, int32_t col) {
  int64_t n = crypto_len(b);
  const unsigned char* p = (const unsigned char*)b + 8;
  int64_t i = 0;
  while (i < n) {
    unsigned c = p[i];
    int w = 0; uint32_t cp = 0, mn = 0;
    if (c < 0x80) { w = 1; cp = c; }
    else if (c >= 0xc2 && c < 0xe0) { w = 2; cp = c & 31; mn = 0x80; }
    else if (c >= 0xe0 && c < 0xf0) { w = 3; cp = c & 15; mn = 0x800; }
    else if (c >= 0xf0 && c < 0xf5) { w = 4; cp = c & 7; mn = 0x10000; }
    else return std_err("binary::bad_utf8", "the bytes are not valid UTF-8");
    if (i + w > n) return std_err("binary::bad_utf8", "the bytes are not valid UTF-8");
    for (int k = 1; k < w; k++) { if ((p[i + k] & 0xc0) != 0x80) return std_err("binary::bad_utf8", "the bytes are not valid UTF-8"); cp = (cp << 6) | (p[i + k] & 63); }
    if (w > 1 && (cp < mn || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff))) return std_err("binary::bad_utf8", "the bytes are not valid UTF-8");
    if (cp == 0) ruu_rt_trap(file, line, col, "std", "binary::to_utf8: a NUL character in a string is not supported on this backend");
    i += w;
  }
  return std_ok_ptr(dup_range((const char*)p, n));
}
char* ruu_std_bin_hex_encode(const char* b) { return ruu_std_crypto_to_hex(b); }
char* ruu_std_bin_hex_decode(const char* s) {
  size_t n = strlen(s);
  unsigned char* digits = (unsigned char*)ruu_rt_alloc((int64_t)n + 1);
  size_t k = 0, units = 0; int bad = 0;
  const unsigned char* p = (const unsigned char*)s;
  while (*p) {
    uint32_t c = *p; size_t w = 1;
    if (c >= 0xf0) { w = 4; c = ((c & 7) << 18) | ((p[1] & 63) << 12) | ((p[2] & 63) << 6) | (p[3] & 63); }
    else if (c >= 0xe0) { w = 3; c = ((c & 15) << 12) | ((p[1] & 63) << 6) | (p[2] & 63); }
    else if (c >= 0xc0) { w = 2; c = ((c & 31) << 6) | (p[1] & 63); }
    if (!crypto_is_js_space(c)) {
      units += (w == 4) ? 2 : 1;
      if (w != 1 || crypto_hexval((unsigned char)c) < 0) bad = 1; else digits[k++] = (unsigned char)c;
    }
    p += w;
  }
  if (units % 2) return std_err("binary::bad_hex", "hex text must have an even number of digits");
  if (bad) return std_err("binary::bad_hex", "hex text has a character that is not a hex digit");
  char* out = bin_new((int64_t)(k / 2));
  for (size_t i = 0; i < k / 2; i++) crypto_data(out)[i] = (unsigned char)(crypto_hexval(digits[2 * i]) * 16 + crypto_hexval(digits[2 * i + 1]));
  out[8 + k / 2] = 0;
  return std_ok_ptr(out);
}
char* ruu_std_bin_b64_encode(const char* b) {
  static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  int64_t n = crypto_len(b);
  const unsigned char* d = (const unsigned char*)b + 8;
  char* o = (char*)ruu_rt_alloc(((n + 2) / 3) * 4 + 1);
  int64_t q = 0;
  for (int64_t i = 0; i < n; i += 3) {
    unsigned b0 = d[i], b1 = i + 1 < n ? d[i + 1] : 0, b2 = i + 2 < n ? d[i + 2] : 0;
    o[q++] = T[b0 >> 2];
    o[q++] = T[((b0 & 3) << 4) | (b1 >> 4)];
    o[q++] = i + 1 < n ? T[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    o[q++] = i + 2 < n ? T[b2 & 63] : '=';
  }
  o[q] = 0;
  return o;
}
char* ruu_std_bin_b64_decode(const char* s) {
  size_t n = strlen(s);
  char* t = (char*)ruu_rt_alloc((int64_t)n + 1);
  size_t k = 0;
  const unsigned char* p = (const unsigned char*)s;
  while (*p) {
    uint32_t c = *p; size_t w = 1;
    if (c >= 0xf0) { w = 4; c = ((c & 7) << 18) | ((p[1] & 63) << 12) | ((p[2] & 63) << 6) | (p[3] & 63); }
    else if (c >= 0xe0) { w = 3; c = ((c & 15) << 12) | ((p[1] & 63) << 6) | (p[2] & 63); }
    else if (c >= 0xc0) { w = 2; c = ((c & 31) << 6) | (p[1] & 63); }
    if (!crypto_is_js_space(c)) {
      if (w != 1 || !(c == '+' || c == '/' || c == '=' || (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')))
        return std_err("binary::bad_base64", "text has a character that is not base64");
      t[k++] = (char)c;
    }
    p += w;
  }
  if (k % 4 != 0) return std_err("binary::bad_base64", "base64 text must have a length that is a multiple of 4");
  size_t pad = (k >= 2 && t[k - 1] == '=' && t[k - 2] == '=') ? 2 : (k >= 1 && t[k - 1] == '=') ? 1 : 0;
  size_t bl = k - pad;
  for (size_t i = 0; i < bl; i++) if (t[i] == '=') return std_err("binary::bad_base64", "padding is only allowed at the end");
  char* out = bin_new((int64_t)((bl * 3) >> 2));
  uint32_t acc = 0; int bits = 0; size_t o = 0;
  for (size_t i = 0; i < bl; i++) {
    char ch = t[i]; uint32_t v;
    if (ch >= 'A' && ch <= 'Z') v = ch - 'A'; else if (ch >= 'a' && ch <= 'z') v = ch - 'a' + 26;
    else if (ch >= '0' && ch <= '9') v = ch - '0' + 52; else if (ch == '+') v = 62; else v = 63;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; crypto_data(out)[o++] = (unsigned char)((acc >> bits) & 0xff); }
  }
  if (bits > 0 && (acc & ((1u << bits) - 1)) != 0) return std_err("binary::bad_base64", "the padding bits are not zero");
  out[8 + o] = 0;
  return std_ok_ptr(out);
}
char* ruu_std_bin_xor(const char* a, const char* b) {
  int64_t x = crypto_len(a), y = crypto_len(b);
  if (x != y) return std_err_fmt("binary::length", "cannot xor %lld and %lld bytes", x, y);
  char* o = bin_new(x);
  for (int64_t i = 0; i < x; i++) crypto_data(o)[i] = ((const unsigned char*)a)[8 + i] ^ ((const unsigned char*)b)[8 + i];
  o[8 + x] = 0;
  return std_ok_ptr(o);
}
int64_t ruu_std_bin_compare(const char* a, const char* b) {
  int64_t x = crypto_len(a), y = crypto_len(b), n = x < y ? x : y;
  int c = n ? memcmp(a + 8, b + 8, (size_t)n) : 0;
  if (c) return c < 0 ? -1 : 1;
  return x == y ? 0 : x < y ? -1 : 1;
}
int32_t ruu_std_bin_equal_ct(const char* a, const char* b) {
  int64_t x = crypto_len(a), y = crypto_len(b);
  if (x != y) return 0;
  unsigned char d = 0;
  for (int64_t i = 0; i < x; i++) d |= ((const unsigned char*)a)[8 + i] ^ ((const unsigned char*)b)[8 + i];
  return d == 0;
}
char* ruu_std_bin_u8(int64_t v) {
  unsigned char d[1];
  d[0] = (unsigned char)((uint64_t)v & 0xff);
  return bin_from(d, 1);
}
char* ruu_std_bin_u32_be(int64_t v) {
  unsigned char d[4];
  for (int i = 0; i < 4; i++) d[i] = (unsigned char)((uint64_t)v >> (8 * (3 - i)));
  return bin_from(d, 4);
}
char* ruu_std_bin_u64_be(int64_t v) {
  unsigned char d[8];
  for (int i = 0; i < 8; i++) d[i] = (unsigned char)((uint64_t)v >> (8 * (7 - i)));
  return bin_from(d, 8);
}
char* ruu_std_bin_u32_from_be(const char* b) {
  if (crypto_len(b) != 4) return std_err("binary::length", "u32_from_be needs exactly 4 bytes");
  const unsigned char* d = (const unsigned char*)b + 8;
  return std_ok_i64((int64_t)(((uint64_t)d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]));
}
char* ruu_std_bin_u64_from_be(const char* b) {
  if (crypto_len(b) != 8) return std_err("binary::length", "u64_from_be needs exactly 8 bytes");
  const unsigned char* d = (const unsigned char*)b + 8;
  uint64_t v = 0;
  for (int i = 0; i < 8; i++) v = (v << 8) | d[i];
  return std_ok_i64((int64_t)v);
}
// ---- testing::*. Messages follow std/testing.js; a string is shown like JSON.stringify. ----
static char* tst_json(const char* s) {
  size_t n = strlen(s);
  char* o = (char*)ruu_rt_alloc((int64_t)(n * 6 + 3));
  size_t q = 0;
  o[q++] = '"';
  for (const unsigned char* p = (const unsigned char*)s; *p; p++) {
    unsigned c = *p;
    if (c == '"') { o[q++] = '\\'; o[q++] = '"'; }
    else if (c == '\\') { o[q++] = '\\'; o[q++] = '\\'; }
    else if (c == 8) { o[q++] = '\\'; o[q++] = 'b'; }
    else if (c == 12) { o[q++] = '\\'; o[q++] = 'f'; }
    else if (c == 10) { o[q++] = '\\'; o[q++] = 'n'; }
    else if (c == 13) { o[q++] = '\\'; o[q++] = 'r'; }
    else if (c == 9) { o[q++] = '\\'; o[q++] = 't'; }
    else if (c < 32) { q += (size_t)snprintf(o + q, 8, "\\u%04x", c); }
    else o[q++] = (char)c;
  }
  o[q++] = '"';
  o[q] = 0;
  return o;
}
static char* tst_fail(const char* what, const char* expected, const char* found) {
  size_t n = strlen(what) + strlen(expected) + strlen(found) + 40;
  char* m = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(m, n, "%s: expected %s, found %s", what, expected, found);
  return std_err("test::failed", m);
}
static char* tst_ok(void) { return std_ok_i64(0); }
char* ruu_std_testing_eq_int(int64_t a, int64_t e, const char* what) {
  if (a == e) return tst_ok();
  char x[32], y[32]; snprintf(x, sizeof x, "%lld", (long long)e); snprintf(y, sizeof y, "%lld", (long long)a);
  return tst_fail(what, x, y);
}
char* ruu_std_testing_eq_string(const char* a, const char* e, const char* what) {
  if (strcmp(a, e) == 0) return tst_ok();
  return tst_fail(what, tst_json(e), tst_json(a));
}
char* ruu_std_testing_eq_bool(int32_t a, int32_t e, const char* what) {
  if ((a != 0) == (e != 0)) return tst_ok();
  return tst_fail(what, e ? "true" : "false", a ? "true" : "false");
}
static char* tst_hex(const char* b) {
  char* h = ruu_std_crypto_to_hex(b);
  char* o = (char*)ruu_rt_alloc((int64_t)strlen(h) + 3);
  strcpy(o, "0x"); strcpy(o + 2, h);
  return o;
}
char* ruu_std_testing_eq_bytes(const char* a, const char* e, const char* what) {
  if (ruu_std_bytes_eq(a, e)) return tst_ok();
  return tst_fail(what, tst_hex(e), tst_hex(a));
}
char* ruu_std_testing_eq_decimal(const char* a, const char* e, const char* what) {
  if (ruu_rt_dec_cmp(a, e) == 0) return tst_ok();
  return tst_fail(what, ruu_rt_dec_to_string(e), ruu_rt_dec_to_string(a));
}
char* ruu_std_testing_ok(void) { return tst_ok(); }
char* ruu_std_testing_fail3(const char* what, const char* expected, const char* found) { return tst_fail(what, expected, found); }
char* ruu_std_testing_show_str(const char* s) { return tst_json(s); }
char* ruu_std_testing_show_bytes(const char* b) { return tst_hex(b); }
// A float as JavaScript's String(v) writes it (the shortest text that reads back; no ".0" and no
// exact expansion of a large whole number, unlike to_string's toFixed(1)).
char* ruu_std_testing_show_float(double f) {
  if (f != f || f == HUGE_VAL || f == -HUGE_VAL) return ruu_rt_f64_to_string(f);
  if (f == 0) return dup_range("0", 1);
  char* body = js_f64(f < 0 ? -f : f);
  if (f > 0) return body;
  size_t n = strlen(body);
  char* out = (char*)malloc(n + 2);
  out[0] = '-'; memcpy(out + 1, body, n + 1);
  return out;
}
char* ruu_std_testing_check(int32_t c, const char* what) {
  if (c) return tst_ok();
  size_t n = strlen(what) + 32;
  char* m = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(m, n, "%s: condition is false", what);
  return std_err("test::failed", m);
}
char* ruu_std_testing_fail(const char* what) { return std_err("test::failed", what); }
char* ruu_std_testing_describe(const char* r) {
  int64_t tag; memcpy(&tag, r, 8);
  if (tag != 1) return dup_range("ok", 2);
  const char* e; memcpy(&e, r + 8, 8);
  const char* code; const char* msg;
  memcpy(&code, e, 8); memcpy(&msg, e + 8, 8);
  size_t n = strlen(code) + strlen(msg) + 3;
  char* o = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(o, n, "%s: %s", code, msg);
  return o;
}
int32_t ruu_std_testing_passed(const char* r) { int64_t tag; memcpy(&tag, r, 8); return tag != 1; }
void ruu_std_testing_require(const char* r, const char* what, const char* file, int32_t line, int32_t col) {
  int64_t tag; memcpy(&tag, r, 8);
  if (tag != 1) return;
  const char* e; memcpy(&e, r + 8, 8);
  const char* code; const char* msg;
  memcpy(&code, e, 8); memcpy(&msg, e + 8, 8);
  size_t n = strlen(what) + strlen(code) + strlen(msg) + 8;
  char* m = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(m, n, "%s: %s: %s", what, code, msg);
  ruu_rt_trap(file, line, col, "test", m);
}
char* ruu_std_crypto_utf8(const char* s) {
  int64_t n = (int64_t)strlen(s);
  char* out = crypto_block(n);
  memcpy(crypto_data(out), s, (size_t)n);
  return out;
}
char* ruu_std_crypto_copy_block(const char* b) {
  int64_t n = crypto_len(b);
  char* out = crypto_block(n);
  memcpy(crypto_data(out), b + 8, (size_t)n);
  return out;
}
char* ruu_std_crypto_secret_copy(const char* b) { return ruu_std_crypto_copy_block(b); }
char* ruu_std_crypto_reveal(const char* b) { return ruu_std_crypto_copy_block(b); }
int64_t ruu_std_crypto_secret_len(const char* b) { return crypto_len(b); }
int32_t ruu_std_crypto_secret_eq(const char* a, const char* b) {
  int64_t n = crypto_len(a);
  if (n != crypto_len(b)) return 0;
  unsigned char acc = 0;
  for (int64_t i = 0; i < n; i++) acc |= (unsigned char)(a[8 + i] ^ b[8 + i]);
  return acc == 0;
}
// SHA-256 (FIPS 180-4). The round constants and initial hash are the first 32 bits of the
// fractional parts of the cube and square roots of the first primes; they are computed
// here with exact integer roots rather than typed in.
static uint32_t g_sha_k[64], g_sha_h[8];
static int g_sha_ready = 0;
static uint32_t sha_root_frac(uint32_t p, int cube) {
  unsigned __int128 lo = 0, hi = (unsigned __int128)1 << 40, target;
  if (cube) target = (unsigned __int128)p << 96; else target = (unsigned __int128)p << 64;
  while (lo < hi) {
    unsigned __int128 mid = (lo + hi + 1) >> 1;
    unsigned __int128 pw = cube ? mid * mid * mid : mid * mid;
    if (pw <= target) lo = mid; else hi = mid - 1;
  }
  return (uint32_t)lo;
}
static void sha_init(void) {
  if (__atomic_load_n(&g_sha_ready, __ATOMIC_ACQUIRE)) return;
  uint32_t found = 0;
  for (uint32_t c = 2; found < 64; c++) {
    int prime = 1;
    for (uint32_t d = 2; d * d <= c; d++) if (c % d == 0) { prime = 0; break; }
    if (!prime) continue;
    g_sha_k[found] = sha_root_frac(c, 1);
    if (found < 8) g_sha_h[found] = sha_root_frac(c, 0);
    found++;
  }
  __atomic_store_n(&g_sha_ready, 1, __ATOMIC_RELEASE);
}
static uint32_t sha_rotr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
#if defined(__x86_64__) && !defined(__wasm__)
#include <immintrin.h>
#include <cpuid.h>
static int sha_has_instructions(void) {
#ifdef RUU_FORCE_PORTABLE_SHA256
  return 0;
#endif
  const char* portable = getenv("RUU_FORCE_PORTABLE_SHA256");
  if (portable && strcmp(portable, "1") == 0) return 0;
  unsigned int a,b,c,d;
  return __get_cpuid_max(0,NULL)>=7 && __get_cpuid_count(7,0,&a,&b,&c,&d) && (b & (1u<<29));
}
__attribute__((target("sha,sse2")))
static void sha_block_x86(uint32_t* h, const unsigned char* m) {
  __m128i words[4];
  for(int j=0;j<4;j++){
    uint32_t w[4];
    for(int k=0;k<4;k++){int i=4*j+k;w[k]=((uint32_t)m[4*i]<<24)|((uint32_t)m[4*i+1]<<16)|((uint32_t)m[4*i+2]<<8)|m[4*i+3];}
    words[j]=_mm_loadu_si128((const __m128i*)w);
  }
  __m128i abef=_mm_set_epi32(h[0],h[1],h[4],h[5]);
  __m128i cdgh=_mm_set_epi32(h[2],h[3],h[6],h[7]);
  const __m128i save0=abef,save1=cdgh;
  #pragma clang loop unroll(full)
  for(int i=0;i<64;i+=4){
    int j=(i/4)&3;
    if(i>=16){
      __m128i t=_mm_or_si128(_mm_srli_si128(words[(j+2)&3],4),_mm_slli_si128(words[(j+3)&3],12));
      words[j]=_mm_sha256msg1_epu32(words[j],words[(j+1)&3]);
      words[j]=_mm_add_epi32(words[j],t);
      words[j]=_mm_sha256msg2_epu32(words[j],words[(j+3)&3]);
    }
    __m128i msg=_mm_add_epi32(words[j],_mm_loadu_si128((const __m128i*)(g_sha_k+i)));
    cdgh=_mm_sha256rnds2_epu32(cdgh,abef,msg);
    msg=_mm_shuffle_epi32(msg,0x0e);
    abef=_mm_sha256rnds2_epu32(abef,cdgh,msg);
  }
  abef=_mm_add_epi32(abef,save0);cdgh=_mm_add_epi32(cdgh,save1);
  uint32_t x[4],y[4];_mm_storeu_si128((__m128i*)x,abef);_mm_storeu_si128((__m128i*)y,cdgh);
  h[0]=x[3];h[1]=x[2];h[2]=y[3];h[3]=y[2];h[4]=x[1];h[5]=x[0];h[6]=y[1];h[7]=y[0];
}
#endif
static void sha_block(uint32_t* h, const unsigned char* m) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = ((uint32_t)m[4*i] << 24) | ((uint32_t)m[4*i+1] << 16) | ((uint32_t)m[4*i+2] << 8) | m[4*i+3];
  #pragma clang loop unroll(full)
  for (int i = 16; i < 64; i++) {
    uint32_t s0 = sha_rotr(w[i-15], 7) ^ sha_rotr(w[i-15], 18) ^ (w[i-15] >> 3);
    uint32_t s1 = sha_rotr(w[i-2], 17) ^ sha_rotr(w[i-2], 19) ^ (w[i-2] >> 10);
    w[i] = w[i-16] + s0 + w[i-7] + s1;
  }
  uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
  #pragma clang loop unroll(full)
  for (int i = 0; i < 64; i++) {
    uint32_t S1 = sha_rotr(e, 6) ^ sha_rotr(e, 11) ^ sha_rotr(e, 25);
    uint32_t ch = (e & f) ^ (~e & g);
    uint32_t t1 = hh + S1 + ch + g_sha_k[i] + w[i];
    uint32_t S0 = sha_rotr(a, 2) ^ sha_rotr(a, 13) ^ sha_rotr(a, 22);
    uint32_t mj = (a & b) ^ (a & c) ^ (b & c);
    uint32_t t2 = S0 + mj;
    hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
}
char* ruu_std_crypto_sha256(const char* b) {
  sha_init();
  int64_t n = crypto_len(b);
  const unsigned char* d = (const unsigned char*)b + 8;
  uint32_t h[8];
  for (int i = 0; i < 8; i++) h[i] = g_sha_h[i];
  void (*compress)(uint32_t*,const unsigned char*)=sha_block;
#if defined(__x86_64__) && !defined(__wasm__)
  if(sha_has_instructions())compress=sha_block_x86;
#endif
  int64_t full = n / 64;
  for (int64_t i = 0; i < full; i++) compress(h, d + i * 64);
  unsigned char tail[128];
  int64_t rem = n - full * 64;
  memset(tail, 0, sizeof tail);
  memcpy(tail, d + full * 64, (size_t)rem);
  tail[rem] = 0x80;
  int64_t tl = rem < 56 ? 64 : 128;
  uint64_t bits = (uint64_t)n * 8;
  for (int i = 0; i < 8; i++) tail[tl - 1 - i] = (unsigned char)(bits >> (8 * i));
  compress(h, tail);
  if (tl == 128) compress(h, tail + 64);
  char* out = crypto_block(32);
  for (int i = 0; i < 8; i++) { crypto_data(out)[4*i] = h[i] >> 24; crypto_data(out)[4*i+1] = h[i] >> 16; crypto_data(out)[4*i+2] = h[i] >> 8; crypto_data(out)[4*i+3] = h[i]; }
  return out;
}

// SHA-512 (FIPS 180-4). The round constants and initial hash are the first 64 bits of the
// fractional parts of the cube and square roots of the first 80 and 8 primes, typed in:
// deriving them needs 192-bit intermediates, which this runtime does not have.
static const uint64_t G_SHA512_H[8] = {
  0x6a09e667f3bcc908ULL, 0xbb67ae8584caa73bULL, 0x3c6ef372fe94f82bULL, 0xa54ff53a5f1d36f1ULL,
  0x510e527fade682d1ULL, 0x9b05688c2b3e6c1fULL, 0x1f83d9abfb41bd6bULL, 0x5be0cd19137e2179ULL,
};
static const uint64_t G_SHA512_K[80] = {
  0x428a2f98d728ae22ULL, 0x7137449123ef65cdULL, 0xb5c0fbcfec4d3b2fULL, 0xe9b5dba58189dbbcULL,
  0x3956c25bf348b538ULL, 0x59f111f1b605d019ULL, 0x923f82a4af194f9bULL, 0xab1c5ed5da6d8118ULL,
  0xd807aa98a3030242ULL, 0x12835b0145706fbeULL, 0x243185be4ee4b28cULL, 0x550c7dc3d5ffb4e2ULL,
  0x72be5d74f27b896fULL, 0x80deb1fe3b1696b1ULL, 0x9bdc06a725c71235ULL, 0xc19bf174cf692694ULL,
  0xe49b69c19ef14ad2ULL, 0xefbe4786384f25e3ULL, 0x0fc19dc68b8cd5b5ULL, 0x240ca1cc77ac9c65ULL,
  0x2de92c6f592b0275ULL, 0x4a7484aa6ea6e483ULL, 0x5cb0a9dcbd41fbd4ULL, 0x76f988da831153b5ULL,
  0x983e5152ee66dfabULL, 0xa831c66d2db43210ULL, 0xb00327c898fb213fULL, 0xbf597fc7beef0ee4ULL,
  0xc6e00bf33da88fc2ULL, 0xd5a79147930aa725ULL, 0x06ca6351e003826fULL, 0x142929670a0e6e70ULL,
  0x27b70a8546d22ffcULL, 0x2e1b21385c26c926ULL, 0x4d2c6dfc5ac42aedULL, 0x53380d139d95b3dfULL,
  0x650a73548baf63deULL, 0x766a0abb3c77b2a8ULL, 0x81c2c92e47edaee6ULL, 0x92722c851482353bULL,
  0xa2bfe8a14cf10364ULL, 0xa81a664bbc423001ULL, 0xc24b8b70d0f89791ULL, 0xc76c51a30654be30ULL,
  0xd192e819d6ef5218ULL, 0xd69906245565a910ULL, 0xf40e35855771202aULL, 0x106aa07032bbd1b8ULL,
  0x19a4c116b8d2d0c8ULL, 0x1e376c085141ab53ULL, 0x2748774cdf8eeb99ULL, 0x34b0bcb5e19b48a8ULL,
  0x391c0cb3c5c95a63ULL, 0x4ed8aa4ae3418acbULL, 0x5b9cca4f7763e373ULL, 0x682e6ff3d6b2b8a3ULL,
  0x748f82ee5defb2fcULL, 0x78a5636f43172f60ULL, 0x84c87814a1f0ab72ULL, 0x8cc702081a6439ecULL,
  0x90befffa23631e28ULL, 0xa4506cebde82bde9ULL, 0xbef9a3f7b2c67915ULL, 0xc67178f2e372532bULL,
  0xca273eceea26619cULL, 0xd186b8c721c0c207ULL, 0xeada7dd6cde0eb1eULL, 0xf57d4f7fee6ed178ULL,
  0x06f067aa72176fbaULL, 0x0a637dc5a2c898a6ULL, 0x113f9804bef90daeULL, 0x1b710b35131c471bULL,
  0x28db77f523047d84ULL, 0x32caab7b40c72493ULL, 0x3c9ebe0a15c9bebcULL, 0x431d67c49c100d4cULL,
  0x4cc5d4becb3e42b6ULL, 0x597f299cfc657e2aULL, 0x5fcb6fab3ad6faecULL, 0x6c44198c4a475817ULL,
};
static uint64_t sha512_rotr(uint64_t x, int n) { return (x >> n) | (x << (64 - n)); }
static void sha512_block(uint64_t* h, const unsigned char* m) {
  uint64_t w[80];
  for (int i = 0; i < 16; i++)
    w[i] = ((uint64_t)m[8*i] << 56) | ((uint64_t)m[8*i+1] << 48) | ((uint64_t)m[8*i+2] << 40) | ((uint64_t)m[8*i+3] << 32)
         | ((uint64_t)m[8*i+4] << 24) | ((uint64_t)m[8*i+5] << 16) | ((uint64_t)m[8*i+6] << 8) | m[8*i+7];
  for (int i = 16; i < 80; i++) {
    uint64_t s0 = sha512_rotr(w[i-15], 1) ^ sha512_rotr(w[i-15], 8) ^ (w[i-15] >> 7);
    uint64_t s1 = sha512_rotr(w[i-2], 19) ^ sha512_rotr(w[i-2], 61) ^ (w[i-2] >> 6);
    w[i] = w[i-16] + s0 + w[i-7] + s1;
  }
  uint64_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
  for (int i = 0; i < 80; i++) {
    uint64_t S1 = sha512_rotr(e, 14) ^ sha512_rotr(e, 18) ^ sha512_rotr(e, 41);
    uint64_t t1 = hh + S1 + ((e & f) ^ (~e & g)) + G_SHA512_K[i] + w[i];
    uint64_t S0 = sha512_rotr(a, 28) ^ sha512_rotr(a, 34) ^ sha512_rotr(a, 39);
    uint64_t t2 = S0 + ((a & b) ^ (a & c) ^ (b & c));
    hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
}
char* ruu_std_crypto_sha512(const char* b) {
  int64_t n = crypto_len(b);
  const unsigned char* d = (const unsigned char*)b + 8;
  uint64_t h[8];
  for (int i = 0; i < 8; i++) h[i] = G_SHA512_H[i];
  int64_t full = n / 128;
  for (int64_t i = 0; i < full; i++) sha512_block(h, d + i * 128);
  unsigned char tail[256];
  int64_t rem = n - full * 128;
  memset(tail, 0, sizeof tail);
  memcpy(tail, d + full * 128, (size_t)rem);
  tail[rem] = 0x80;
  int64_t tl = rem < 112 ? 128 : 256;
  // The length is 128-bit big-endian; the high half is zero for any input this runtime can hold.
  uint64_t bits = (uint64_t)n * 8;
  for (int i = 0; i < 8; i++) tail[tl - 1 - i] = (unsigned char)(bits >> (8 * i));
  sha512_block(h, tail);
  if (tl == 256) sha512_block(h, tail + 128);
  char* out = crypto_block(64);
  for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) crypto_data(out)[8 * i + j] = (unsigned char)(h[i] >> (56 - 8 * j));
  return out;
}

// HMAC-SHA-256 (RFC 2104) over the one-shot SHA-256 above. Keys and messages are the
// length-prefixed blocks every crypto native takes; a secret is the same layout.
char* ruu_std_crypto_hmac_sha256(const char* kb, const char* mb) {
  int64_t kn = crypto_len(kb);
  int64_t mn = crypto_len(mb);
  unsigned char k[64];
  memset(k, 0, sizeof k);
  if (kn > 64) {
    char* kh = ruu_std_crypto_sha256(kb);
    memcpy(k, crypto_data(kh), 32);
  } else {
    memcpy(k, (const unsigned char*)kb + 8, (size_t)kn);
  }
  char* inner = crypto_block(64 + mn);
  unsigned char* id = crypto_data(inner);
  for (int i = 0; i < 64; i++) id[i] = k[i] ^ 0x36;
  memcpy(id + 64, (const unsigned char*)mb + 8, (size_t)mn);
  char* ih = ruu_std_crypto_sha256(inner);
  char* outer = crypto_block(64 + 32);
  unsigned char* od = crypto_data(outer);
  for (int i = 0; i < 64; i++) od[i] = k[i] ^ 0x5c;
  memcpy(od + 64, crypto_data(ih), 32);
  return ruu_std_crypto_sha256(outer);
}

static const uint64_t ARGON2_IV[8] = {
  0x6a09e667f3bcc908ULL, 0xbb67ae8584caa73bULL, 0x3c6ef372fe94f82bULL, 0xa54ff53a5f1d36f1ULL,
  0x510e527fade682d1ULL, 0x9b05688c2b3e6c1fULL, 0x1f83d9abfb41bd6bULL, 0x5be0cd19137e2179ULL,
};
static const unsigned char ARGON2_SIGMA[10][16] = {
  {0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15},
  {14,10,4,8,9,15,13,6,1,12,0,2,11,7,5,3},
  {11,8,12,0,5,2,15,13,10,14,3,6,7,1,9,4},
  {7,9,3,1,13,12,11,14,2,6,5,10,4,0,15,8},
  {9,0,5,7,2,4,10,15,14,1,11,12,6,8,3,13},
  {2,12,6,10,0,11,8,3,4,13,7,5,15,14,1,9},
  {12,5,1,15,14,13,4,10,0,7,6,3,9,2,8,11},
  {13,11,7,14,12,1,3,9,5,0,15,4,8,6,2,10},
  {6,15,14,9,11,3,0,8,12,2,13,7,1,4,10,5},
  {10,2,8,4,7,6,1,5,15,11,9,14,3,12,13,0},
};
static uint64_t argon2_rotr(uint64_t x, int n) { return (x >> n) | (x << (64 - n)); }

#define ARGON2_B2G(a,b,c,d,x,y) do { \
  v[a] = v[a] + v[b] + (uint64_t)(x); v[d] = argon2_rotr(v[d] ^ v[a], 32); \
  v[c] = v[c] + v[d];                 v[b] = argon2_rotr(v[b] ^ v[c], 24); \
  v[a] = v[a] + v[b] + (uint64_t)(y); v[d] = argon2_rotr(v[d] ^ v[a], 16); \
  v[c] = v[c] + v[d];                 v[b] = argon2_rotr(v[b] ^ v[c], 63); \
} while (0)

static void argon2_b2b_compress(uint64_t* h, const unsigned char* block, uint64_t t, int last) {
  uint64_t m[16], v[16];
  for (int i = 0; i < 16; i++) {
    uint64_t x = 0;
    for (int j = 7; j >= 0; j--) x = (x << 8) | block[8 * i + j];
    m[i] = x;
  }
  for (int i = 0; i < 8; i++) { v[i] = h[i]; v[i + 8] = ARGON2_IV[i]; }
  v[12] ^= t;
  if (last) v[14] = ~v[14];
  for (int r = 0; r < 12; r++) {
    const unsigned char* s = ARGON2_SIGMA[r % 10];
    ARGON2_B2G(0, 4,  8, 12, m[s[0]],  m[s[1]]);
    ARGON2_B2G(1, 5,  9, 13, m[s[2]],  m[s[3]]);
    ARGON2_B2G(2, 6, 10, 14, m[s[4]],  m[s[5]]);
    ARGON2_B2G(3, 7, 11, 15, m[s[6]],  m[s[7]]);
    ARGON2_B2G(0, 5, 10, 15, m[s[8]],  m[s[9]]);
    ARGON2_B2G(1, 6, 11, 12, m[s[10]], m[s[11]]);
    ARGON2_B2G(2, 7,  8, 13, m[s[12]], m[s[13]]);
    ARGON2_B2G(3, 4,  9, 14, m[s[14]], m[s[15]]);
  }
  for (int i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
}

// Unkeyed BLAKE2b, outLen 1..64, any input length (argon2 never uses a key).
static void argon2_b2b(unsigned char* out, int outLen, const unsigned char* in, int64_t inLen) {
  uint64_t h[8];
  for (int i = 0; i < 8; i++) h[i] = ARGON2_IV[i];
  h[0] ^= (uint64_t)(0x01010000 ^ outLen);
  int64_t blocks = inLen <= 0 ? 1 : (inLen + 127) / 128;
  for (int64_t b = 0; b < blocks; b++) {
    unsigned char chunk[128];
    memset(chunk, 0, sizeof chunk);
    int64_t off = b * 128, rem = inLen - off;
    if (rem < 0) rem = 0;
    if (rem > 128) rem = 128;
    memcpy(chunk, in + off, (size_t)rem);
    uint64_t t = (uint64_t)((b + 1) * 128 < inLen ? (b + 1) * 128 : inLen);
    argon2_b2b_compress(h, chunk, t, b == blocks - 1);
  }
  unsigned char full[64];
  for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) full[8 * i + j] = (unsigned char)(h[i] >> (8 * j));
  memcpy(out, full, (size_t)outLen);
}

static void argon2_put_le32(unsigned char* p, uint32_t v) {
  p[0] = (unsigned char)v; p[1] = (unsigned char)(v >> 8);
  p[2] = (unsigned char)(v >> 16); p[3] = (unsigned char)(v >> 24);
}

// H' from RFC 9106 3.3.
static void argon2_hprime(unsigned char* out, int64_t outLen, const unsigned char* in, int64_t inLen) {
  unsigned char* buf = (unsigned char*)malloc((size_t)inLen + 4);
  argon2_put_le32(buf, (uint32_t)outLen);
  if (inLen) memcpy(buf + 4, in, (size_t)inLen);
  if (outLen <= 64) { argon2_b2b(out, (int)outLen, buf, inLen + 4); free(buf); return; }
  int64_t r = (outLen + 31) / 32 - 2;
  unsigned char v[64];
  argon2_b2b(v, 64, buf, inLen + 4);
  memcpy(out, v, 32);
  for (int64_t i = 1; i < r; i++) { argon2_b2b(v, 64, v, 64); memcpy(out + 32 * i, v, 32); }
  argon2_b2b(v, (int)(outLen - 32 * r), v, 64);
  memcpy(out + 32 * r, v, (size_t)(outLen - 32 * r));
  free(buf);
}

#define ARGON2_BLA(x,y) ((x) + (y) + 2ULL * ((x) & 0xffffffffULL) * ((y) & 0xffffffffULL))
#define ARGON2_G(a,b,c,d) do { \
  v[a] = ARGON2_BLA(v[a], v[b]); v[d] = argon2_rotr(v[d] ^ v[a], 32); \
  v[c] = ARGON2_BLA(v[c], v[d]); v[b] = argon2_rotr(v[b] ^ v[c], 24); \
  v[a] = ARGON2_BLA(v[a], v[b]); v[d] = argon2_rotr(v[d] ^ v[a], 16); \
  v[c] = ARGON2_BLA(v[c], v[d]); v[b] = argon2_rotr(v[b] ^ v[c], 63); \
} while (0)

static void argon2_permute(uint64_t* v, const int* idx) {
  ARGON2_G(idx[0],  idx[4],  idx[8],  idx[12]);
  ARGON2_G(idx[1],  idx[5],  idx[9],  idx[13]);
  ARGON2_G(idx[2],  idx[6],  idx[10], idx[14]);
  ARGON2_G(idx[3],  idx[7],  idx[11], idx[15]);
  ARGON2_G(idx[0],  idx[5],  idx[10], idx[15]);
  ARGON2_G(idx[1],  idx[6],  idx[11], idx[12]);
  ARGON2_G(idx[2],  idx[7],  idx[8],  idx[13]);
  ARGON2_G(idx[3],  idx[4],  idx[9],  idx[14]);
}

static void argon2_fill(uint64_t* prev, uint64_t* ref, uint64_t* next, int withXor) {
  uint64_t R[128], tmp[128];
  for (int i = 0; i < 128; i++) { R[i] = ref[i] ^ prev[i]; tmp[i] = withXor ? (R[i] ^ next[i]) : R[i]; }
  int idx[16];
  for (int i = 0; i < 8; i++) {
    for (int k = 0; k < 16; k++) idx[k] = 16 * i + k;
    argon2_permute(R, idx);
  }
  for (int i = 0; i < 8; i++) {
    for (int k = 0; k < 16; k++) idx[k] = 2 * i + 16 * (k >> 1) + (k & 1);
    argon2_permute(R, idx);
  }
  for (int i = 0; i < 128; i++) next[i] = tmp[i] ^ R[i];
}

static void argon2_load_block(uint64_t* dst, const unsigned char* b) {
  for (int i = 0; i < 128; i++) {
    uint64_t x = 0;
    for (int j = 7; j >= 0; j--) x = (x << 8) | b[8 * i + j];
    dst[i] = x;
  }
}

static void argon2_store_block(unsigned char* out, const uint64_t* src) {
  for (int i = 0; i < 128; i++) for (int j = 0; j < 8; j++) out[8 * i + j] = (unsigned char)(src[i] >> (8 * j));
}

// Returns 0 on success, or 1 and fills err with the reference implementation's message.
static int argon2_validate(int64_t saltLen, uint32_t t, uint32_t m, uint32_t p, uint32_t tagLen, const char** err) {
  if (saltLen < 8) { *err = "argon2 salt must be at least 8 bytes"; return 1; }
  if (t < 1) { *err = "argon2 passes (t) must be >= 1"; return 1; }
  if (p < 1 || p > 0xffffff) { *err = "argon2 lanes (p) out of range"; return 1; }
  if (m < 8 * p) { *err = "argon2 memory (m, KiB) must be >= 8 * p"; return 1; }
  if (m > (1u << 20)) { *err = "argon2 memory (m, KiB) must be at most 1048576"; return 1; }
  if (tagLen < 4) { *err = "argon2 tag length must be >= 4"; return 1; }
  if (tagLen > 1024) { *err = "argon2 tag length must be at most 1024"; return 1; }
  return 0;
}

static int argon2_core(unsigned char* tag, uint32_t tagLen,
                  const unsigned char* pw, int64_t pwLen,
                  const unsigned char* salt, int64_t saltLen,
                  uint32_t t, uint32_t m, uint32_t p, const char** err) {
  int64_t hlen = 6 * 4 + 4 + pwLen + 4 + saltLen + 8;
  unsigned char* hbuf = (unsigned char*)malloc((size_t)hlen);
  unsigned char* w = hbuf;
  argon2_put_le32(w, p); w += 4;
  argon2_put_le32(w, tagLen); w += 4;
  argon2_put_le32(w, m); w += 4;
  argon2_put_le32(w, t); w += 4;
  argon2_put_le32(w, 0x13); w += 4;
  argon2_put_le32(w, 2); w += 4;
  argon2_put_le32(w, (uint32_t)pwLen); w += 4;
  if (pwLen) memcpy(w, pw, (size_t)pwLen);
  w += pwLen;
  argon2_put_le32(w, (uint32_t)saltLen); w += 4;
  if (saltLen) memcpy(w, salt, (size_t)saltLen);
  w += saltLen;
  argon2_put_le32(w, 0); w += 4;
  argon2_put_le32(w, 0); w += 4;
  unsigned char h0[64];
  argon2_b2b(h0, 64, hbuf, hlen);
  free(hbuf);

  uint64_t mPrime = 4ULL * p * (uint64_t)(m / (4 * p));
  uint64_t q = mPrime / p;
  uint64_t seg = q / 4;
  size_t memBytes = (size_t)((uint64_t)p * q * 128) * sizeof(uint64_t);
  uint64_t* mem = (uint64_t*)malloc(memBytes);
  if (!mem) { *err = "argon2 could not allocate its memory matrix"; return 1; }
  memset(mem, 0, memBytes);

  unsigned char seed[72], blk[1024];
  memcpy(seed, h0, 64);
  for (uint32_t lane = 0; lane < p; lane++) {
    for (uint32_t col = 0; col < 2; col++) {
      argon2_put_le32(seed + 64, col);
      argon2_put_le32(seed + 68, lane);
      argon2_hprime(blk, 1024, seed, 72);
      argon2_load_block(mem + ((uint64_t)lane * q + col) * 128, blk);
    }
  }

  uint64_t zero[128], input[128], addr[128];
  memset(zero, 0, sizeof zero);
  for (uint32_t pass = 0; pass < t; pass++) {
    for (uint32_t slice = 0; slice < 4; slice++) {
      for (uint32_t lane = 0; lane < p; lane++) {
        int independent = pass == 0 && slice < 2;
        memset(input, 0, sizeof input);
        memset(addr, 0, sizeof addr);
        if (independent) {
          input[0] = pass; input[1] = lane; input[2] = slice;
          input[3] = mPrime; input[4] = t; input[5] = 2;
        }
        uint64_t start = 0;
        if (pass == 0 && slice == 0) {
          start = 2;
          if (independent) {
            input[6]++;
            argon2_fill(zero, input, addr, 0);
            argon2_fill(zero, addr, addr, 0);
          }
        }
        for (uint64_t i = start; i < seg; i++) {
          uint64_t cur = (uint64_t)lane * q + slice * seg + i;
          uint64_t prevIdx = (cur % q == 0) ? cur + q - 1 : cur - 1;
          uint64_t rand;
          if (independent) {
            if (i % 128 == 0) {
              input[6]++;
              argon2_fill(zero, input, addr, 0);
              argon2_fill(zero, addr, addr, 0);
            }
            rand = addr[i % 128];
          } else {
            rand = mem[prevIdx * 128];
          }
          uint64_t refLane = (rand >> 32) % p;
          if (pass == 0 && slice == 0) refLane = lane;
          int same = refLane == lane;
          uint64_t area;
          if (pass == 0) {
            if (slice == 0) area = i - 1;
            else area = same ? (uint64_t)slice * seg + i - 1 : (uint64_t)slice * seg + (i == 0 ? (uint64_t)-1 : 0);
          } else {
            area = same ? q - seg + i - 1 : q - seg + (i == 0 ? (uint64_t)-1 : 0);
          }
          uint64_t r32 = rand & 0xffffffffULL;
          uint64_t rel = (r32 * r32) >> 32;
          rel = area - 1 - ((area * rel) >> 32);
          uint64_t startPos = pass == 0 ? 0 : (slice == 3 ? 0 : (uint64_t)(slice + 1) * seg);
          uint64_t refIdx = (startPos + rel) % q;
          argon2_fill(mem + prevIdx * 128, mem + (refLane * q + refIdx) * 128, mem + cur * 128, pass != 0);
        }
      }
    }
  }

  uint64_t fin[128];
  memcpy(fin, mem + (q - 1) * 128, sizeof fin);
  for (uint32_t lane = 1; lane < p; lane++)
    for (int i = 0; i < 128; i++) fin[i] ^= mem[((uint64_t)lane * q + q - 1) * 128 + i];
  unsigned char bytes[1024];
  argon2_store_block(bytes, fin);
  argon2_hprime(tag, tagLen, bytes, 1024);
  free(mem);
  return 0;
}

// Argon2id (RFC 9106, version 0x13). The password arrives as a secret block, the salt as a
// bytes block; both are the same length-prefixed layout. Validation matches the reference
// implementation message for message, and a bad parameter is a crypto trap at the call site.
char* ruu_std_crypto_argon2id(const char* pw, const char* salt, int64_t t, int64_t m, int64_t p, int64_t n,
                              const char* file, int32_t line, int32_t col) {
  const char* err = 0;
  int64_t saltLen = crypto_len(salt);
  if (argon2_validate(saltLen, (uint32_t)t, (uint32_t)m, (uint32_t)p, (uint32_t)n, &err))
    ruu_rt_trap(file, line, col, "crypto", err);
  char* out = crypto_block(n);
  if (argon2_core(crypto_data(out), (uint32_t)n, (const unsigned char*)pw + 8, crypto_len(pw),
                  (const unsigned char*)salt + 8, saltLen, (uint32_t)t, (uint32_t)m, (uint32_t)p, &err))
    ruu_rt_trap(file, line, col, "crypto", err);
  return out;
}

// ---- ChaCha20-Poly1305 (RFC 8439) and the OS entropy source. The nonce is supplied by the
// caller; a bad key or nonce length is a crypto trap, a failed tag is none. ----
static uint32_t cc_rotl(uint32_t x, int n) { return (x << n) | (x >> (32 - n)); }
static uint32_t cc_le32(const unsigned char* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
static void cc_put32(unsigned char* p, uint32_t v) { p[0] = (unsigned char)v; p[1] = (unsigned char)(v >> 8); p[2] = (unsigned char)(v >> 16); p[3] = (unsigned char)(v >> 24); }
#define CC_QR(a,b,c,d) do { x[a] += x[b]; x[d] = cc_rotl(x[d] ^ x[a], 16); x[c] += x[d]; x[b] = cc_rotl(x[b] ^ x[c], 12); \
  x[a] += x[b]; x[d] = cc_rotl(x[d] ^ x[a], 8); x[c] += x[d]; x[b] = cc_rotl(x[b] ^ x[c], 7); } while (0)
static void cc_block(unsigned char* out, const unsigned char* key, uint32_t counter, const unsigned char* nonce) {
  uint32_t init[16], x[16];
  init[0] = 0x61707865; init[1] = 0x3320646e; init[2] = 0x79622d32; init[3] = 0x6b206574;
  for (int i = 0; i < 8; i++) init[4 + i] = cc_le32(key + 4 * i);
  init[12] = counter;
  for (int i = 0; i < 3; i++) init[13 + i] = cc_le32(nonce + 4 * i);
  for (int i = 0; i < 16; i++) x[i] = init[i];
  for (int i = 0; i < 10; i++) {
    CC_QR(0, 4, 8, 12); CC_QR(1, 5, 9, 13); CC_QR(2, 6, 10, 14); CC_QR(3, 7, 11, 15);
    CC_QR(0, 5, 10, 15); CC_QR(1, 6, 11, 12); CC_QR(2, 7, 8, 13); CC_QR(3, 4, 9, 14);
  }
  for (int i = 0; i < 16; i++) cc_put32(out + 4 * i, x[i] + init[i]);
}
static void cc_xor(unsigned char* out, const unsigned char* key, const unsigned char* nonce, uint32_t counter, const unsigned char* in, int64_t n) {
  unsigned char ks[64];
  for (int64_t off = 0; off < n; off += 64, counter++) {
    cc_block(ks, key, counter, nonce);
    int64_t m = n - off < 64 ? n - off : 64;
    for (int64_t i = 0; i < m; i++) out[off + i] = in[off + i] ^ ks[i];
  }
}
typedef struct { uint32_t h[5], r[5], pad[4]; } Poly1305;
static void poly_init(Poly1305* st, const unsigned char* k) {
  st->r[0] = cc_le32(k) & 0x3ffffff;
  st->r[1] = (cc_le32(k + 3) >> 2) & 0x3ffff03;
  st->r[2] = (cc_le32(k + 6) >> 4) & 0x3ffc0ff;
  st->r[3] = (cc_le32(k + 9) >> 6) & 0x3f03fff;
  st->r[4] = (cc_le32(k + 12) >> 8) & 0x00fffff;
  for (int i = 0; i < 5; i++) st->h[i] = 0;
  for (int i = 0; i < 4; i++) st->pad[i] = cc_le32(k + 16 + 4 * i);
}
static void poly_block(Poly1305* st, const unsigned char* m, uint32_t hibit) {
  uint32_t r0 = st->r[0], r1 = st->r[1], r2 = st->r[2], r3 = st->r[3], r4 = st->r[4];
  uint32_t s1 = r1 * 5, s2 = r2 * 5, s3 = r3 * 5, s4 = r4 * 5;
  uint32_t h0 = st->h[0] + (cc_le32(m) & 0x3ffffff);
  uint32_t h1 = st->h[1] + ((cc_le32(m + 3) >> 2) & 0x3ffffff);
  uint32_t h2 = st->h[2] + ((cc_le32(m + 6) >> 4) & 0x3ffffff);
  uint32_t h3 = st->h[3] + ((cc_le32(m + 9) >> 6) & 0x3ffffff);
  uint32_t h4 = st->h[4] + ((cc_le32(m + 12) >> 8) | hibit);
  uint64_t d0 = (uint64_t)h0 * r0 + (uint64_t)h1 * s4 + (uint64_t)h2 * s3 + (uint64_t)h3 * s2 + (uint64_t)h4 * s1;
  uint64_t d1 = (uint64_t)h0 * r1 + (uint64_t)h1 * r0 + (uint64_t)h2 * s4 + (uint64_t)h3 * s3 + (uint64_t)h4 * s2;
  uint64_t d2 = (uint64_t)h0 * r2 + (uint64_t)h1 * r1 + (uint64_t)h2 * r0 + (uint64_t)h3 * s4 + (uint64_t)h4 * s3;
  uint64_t d3 = (uint64_t)h0 * r3 + (uint64_t)h1 * r2 + (uint64_t)h2 * r1 + (uint64_t)h3 * r0 + (uint64_t)h4 * s4;
  uint64_t d4 = (uint64_t)h0 * r4 + (uint64_t)h1 * r3 + (uint64_t)h2 * r2 + (uint64_t)h3 * r1 + (uint64_t)h4 * r0;
  uint32_t c;
  c = (uint32_t)(d0 >> 26); h0 = (uint32_t)d0 & 0x3ffffff; d1 += c;
  c = (uint32_t)(d1 >> 26); h1 = (uint32_t)d1 & 0x3ffffff; d2 += c;
  c = (uint32_t)(d2 >> 26); h2 = (uint32_t)d2 & 0x3ffffff; d3 += c;
  c = (uint32_t)(d3 >> 26); h3 = (uint32_t)d3 & 0x3ffffff; d4 += c;
  c = (uint32_t)(d4 >> 26); h4 = (uint32_t)d4 & 0x3ffffff;
  h0 += c * 5; c = h0 >> 26; h0 &= 0x3ffffff; h1 += c;
  st->h[0] = h0; st->h[1] = h1; st->h[2] = h2; st->h[3] = h3; st->h[4] = h4;
}
static void poly_update(Poly1305* st, const unsigned char* m, int64_t n) {
  while (n >= 16) { poly_block(st, m, 1u << 24); m += 16; n -= 16; }
  if (n > 0) {
    unsigned char b[16];
    memset(b, 0, 16); memcpy(b, m, (size_t)n); b[n] = 1;
    poly_block(st, b, 0);
  }
}
static void poly_finish(Poly1305* st, unsigned char* tag) {
  uint32_t h0 = st->h[0], h1 = st->h[1], h2 = st->h[2], h3 = st->h[3], h4 = st->h[4], c;
  c = h1 >> 26; h1 &= 0x3ffffff; h2 += c;
  c = h2 >> 26; h2 &= 0x3ffffff; h3 += c;
  c = h3 >> 26; h3 &= 0x3ffffff; h4 += c;
  c = h4 >> 26; h4 &= 0x3ffffff; h0 += c * 5;
  c = h0 >> 26; h0 &= 0x3ffffff; h1 += c;
  uint32_t g0 = h0 + 5; c = g0 >> 26; g0 &= 0x3ffffff;
  uint32_t g1 = h1 + c; c = g1 >> 26; g1 &= 0x3ffffff;
  uint32_t g2 = h2 + c; c = g2 >> 26; g2 &= 0x3ffffff;
  uint32_t g3 = h3 + c; c = g3 >> 26; g3 &= 0x3ffffff;
  uint32_t g4 = h4 + c - (1u << 26);
  uint32_t mask = (g4 >> 31) - 1;
  g0 &= mask; g1 &= mask; g2 &= mask; g3 &= mask; g4 &= mask;
  mask = ~mask;
  h0 = (h0 & mask) | g0; h1 = (h1 & mask) | g1; h2 = (h2 & mask) | g2; h3 = (h3 & mask) | g3; h4 = (h4 & mask) | g4;
  uint32_t o0 = h0 | (h1 << 26), o1 = (h1 >> 6) | (h2 << 20), o2 = (h2 >> 12) | (h3 << 14), o3 = (h3 >> 18) | (h4 << 8);
  uint64_t f = (uint64_t)o0 + st->pad[0]; cc_put32(tag, (uint32_t)f);
  f = (uint64_t)o1 + st->pad[1] + (f >> 32); cc_put32(tag + 4, (uint32_t)f);
  f = (uint64_t)o2 + st->pad[2] + (f >> 32); cc_put32(tag + 8, (uint32_t)f);
  f = (uint64_t)o3 + st->pad[3] + (f >> 32); cc_put32(tag + 12, (uint32_t)f);
}
static void cc_tag(unsigned char* tag, const unsigned char* key, const unsigned char* nonce,
                   const unsigned char* aad, int64_t an, const unsigned char* ct, int64_t cn) {
  unsigned char otk[64], pad[16], lens[16];
  cc_block(otk, key, 0, nonce);
  Poly1305 st; poly_init(&st, otk);
  memset(pad, 0, 16);
  // The AEAD construction zero-pads each part to 16 bytes and feeds it as whole blocks.
  poly_update(&st, aad, an - an % 16); if (an % 16) { memset(pad, 0, 16); memcpy(pad, aad + an - an % 16, (size_t)(an % 16)); poly_block(&st, pad, 1u << 24); }
  poly_update(&st, ct, cn - cn % 16); if (cn % 16) { memset(pad, 0, 16); memcpy(pad, ct + cn - cn % 16, (size_t)(cn % 16)); poly_block(&st, pad, 1u << 24); }
  for (int i = 0; i < 8; i++) { lens[i] = (unsigned char)((uint64_t)an >> (8 * i)); lens[8 + i] = (unsigned char)((uint64_t)cn >> (8 * i)); }
  poly_update(&st, lens, 16);
  poly_finish(&st, tag);
}
static void cc_check(const char* key, const char* nonce, const char* file, int32_t line, int32_t col) {
  if (crypto_len(key) != 32) ruu_rt_trap(file, line, col, "crypto", "ChaCha20-Poly1305 key must be 32 bytes");
  if (crypto_len(nonce) != 12) ruu_rt_trap(file, line, col, "crypto", "ChaCha20-Poly1305 nonce must be 12 bytes");
}
char* ruu_std_crypto_aead_seal(const char* key, const char* nonce, const char* pt, const char* aad,
                               const char* file, int32_t line, int32_t col) {
  cc_check(key, nonce, file, line, col);
  int64_t n = crypto_len(pt), an = crypto_len(aad);
  char* out = crypto_block(n + 16);
  unsigned char* od = crypto_data(out);
  const unsigned char* k = (const unsigned char*)key + 8;
  const unsigned char* nn = (const unsigned char*)nonce + 8;
  cc_xor(od, k, nn, 1, (const unsigned char*)pt + 8, n);
  cc_tag(od + n, k, nn, (const unsigned char*)aad + 8, an, od, n);
  return out;
}
// none (NULL) when the tag does not verify; some is a one-slot box holding the bytes pointer.
char* ruu_std_crypto_aead_open(const char* key, const char* nonce, const char* sealed, const char* aad,
                               const char* file, int32_t line, int32_t col) {
  cc_check(key, nonce, file, line, col);
  int64_t sn = crypto_len(sealed), an = crypto_len(aad);
  if (sn < 16) return NULL;
  int64_t n = sn - 16;
  const unsigned char* k = (const unsigned char*)key + 8;
  const unsigned char* nn = (const unsigned char*)nonce + 8;
  const unsigned char* ct = (const unsigned char*)sealed + 8;
  unsigned char tag[16];
  cc_tag(tag, k, nn, (const unsigned char*)aad + 8, an, ct, n);
  unsigned char diff = 0;
  for (int i = 0; i < 16; i++) diff |= (unsigned char)(tag[i] ^ ct[n + i]);
  if (diff) return NULL;
  char* out = crypto_block(n);
  cc_xor(crypto_data(out), k, nn, 1, ct, n);
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, &out, 8);
  return box;
}
static const unsigned char AES_SBOX[256] = {
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
};
static unsigned char aes_xt(unsigned char x) { return (unsigned char)((x << 1) ^ ((x & 0x80) ? 0x1b : 0)); }
static void aes_expand(unsigned char* w, const unsigned char* key) {
  memcpy(w, key, 32);
  unsigned char rcon = 1;
  for (int i = 8; i < 60; i++) {
    unsigned char t[4];
    memcpy(t, w + 4 * (i - 1), 4);
    if (i % 8 == 0) {
      unsigned char a = t[0];
      t[0] = (unsigned char)(AES_SBOX[t[1]] ^ rcon); t[1] = AES_SBOX[t[2]]; t[2] = AES_SBOX[t[3]]; t[3] = AES_SBOX[a];
      rcon = aes_xt(rcon);
    } else if (i % 8 == 4) {
      for (int j = 0; j < 4; j++) t[j] = AES_SBOX[t[j]];
    }
    for (int j = 0; j < 4; j++) w[4 * i + j] = (unsigned char)(w[4 * (i - 8) + j] ^ t[j]);
  }
}
static void aes_block(unsigned char* out, const unsigned char* rk, const unsigned char* in) {
  unsigned char s[16], t[16];
  for (int i = 0; i < 16; i++) s[i] = (unsigned char)(in[i] ^ rk[i]);
  for (int r = 1; r <= 14; r++) {
    for (int i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    memcpy(t, s, 16);
    for (int c = 0; c < 4; c++) for (int row = 0; row < 4; row++) s[4 * c + row] = t[4 * ((c + row) % 4) + row];
    if (r < 14) {
      for (int c = 0; c < 4; c++) {
        unsigned char a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
        unsigned char all = (unsigned char)(a0 ^ a1 ^ a2 ^ a3);
        s[4 * c] = (unsigned char)(a0 ^ all ^ aes_xt((unsigned char)(a0 ^ a1)));
        s[4 * c + 1] = (unsigned char)(a1 ^ all ^ aes_xt((unsigned char)(a1 ^ a2)));
        s[4 * c + 2] = (unsigned char)(a2 ^ all ^ aes_xt((unsigned char)(a2 ^ a3)));
        s[4 * c + 3] = (unsigned char)(a3 ^ all ^ aes_xt((unsigned char)(a3 ^ a0)));
      }
    }
    for (int i = 0; i < 16; i++) s[i] = (unsigned char)(s[i] ^ rk[16 * r + i]);
  }
  memcpy(out, s, 16);
}
static uint64_t gc_be64(const unsigned char* p) { uint64_t v = 0; for (int i = 0; i < 8; i++) v = (v << 8) | p[i]; return v; }
static void gc_put64(unsigned char* p, uint64_t v) { for (int i = 7; i >= 0; i--) { p[i] = (unsigned char)v; v >>= 8; } }
// y = (y xor block) * h in GF(2^128), bit by bit as in SP 800-38D (not constant time).
static void gc_mul(uint64_t* yh, uint64_t* yl, const unsigned char* blk, uint64_t hh, uint64_t hl) {
  uint64_t xh = *yh ^ gc_be64(blk), xl = *yl ^ gc_be64(blk + 8);
  uint64_t zh = 0, zl = 0, vh = hh, vl = hl;
  for (int i = 127; i >= 0; i--) {
    uint64_t bit = i >= 64 ? (xh >> (i - 64)) & 1 : (xl >> i) & 1;
    if (bit) { zh ^= vh; zl ^= vl; }
    uint64_t lsb = vl & 1;
    vl = (vl >> 1) | (vh << 63); vh >>= 1;
    if (lsb) vh ^= 0xe100000000000000ULL;
  }
  *yh = zh; *yl = zl;
}
static void gc_feed(uint64_t* yh, uint64_t* yl, const unsigned char* d, int64_t n, uint64_t hh, uint64_t hl) {
  unsigned char pad[16];
  int64_t full = n - n % 16;
  for (int64_t o = 0; o < full; o += 16) gc_mul(yh, yl, d + o, hh, hl);
  if (n % 16) { memset(pad, 0, 16); memcpy(pad, d + full, (size_t)(n % 16)); gc_mul(yh, yl, pad, hh, hl); }
}
static void gc_tag(unsigned char* tag, const unsigned char* rk, const unsigned char* nonce,
                   const unsigned char* aad, int64_t an, const unsigned char* ct, int64_t cn) {
  unsigned char z[16], hb[16], j0[16], e[16], lens[16];
  memset(z, 0, 16);
  aes_block(hb, rk, z);
  uint64_t hh = gc_be64(hb), hl = gc_be64(hb + 8), yh = 0, yl = 0;
  gc_feed(&yh, &yl, aad, an, hh, hl);
  gc_feed(&yh, &yl, ct, cn, hh, hl);
  gc_put64(lens, (uint64_t)an * 8); gc_put64(lens + 8, (uint64_t)cn * 8);
  gc_mul(&yh, &yl, lens, hh, hl);
  memcpy(j0, nonce, 12); j0[12] = 0; j0[13] = 0; j0[14] = 0; j0[15] = 1;
  aes_block(e, rk, j0);
  gc_put64(tag, yh); gc_put64(tag + 8, yl);
  for (int i = 0; i < 16; i++) tag[i] = (unsigned char)(tag[i] ^ e[i]);
}
static void gc_ctr(unsigned char* out, const unsigned char* rk, const unsigned char* nonce, const unsigned char* in, int64_t n) {
  unsigned char cb[16], ks[16];
  memcpy(cb, nonce, 12); cb[12] = 0; cb[13] = 0; cb[14] = 0; cb[15] = 1;
  for (int64_t o = 0; o < n; o += 16) {
    for (int i = 15; i >= 12; i--) { if (++cb[i] != 0) break; }
    aes_block(ks, rk, cb);
    int64_t m = n - o < 16 ? n - o : 16;
    for (int64_t i = 0; i < m; i++) out[o + i] = (unsigned char)(in[o + i] ^ ks[i]);
  }
}
static void gc_check(const char* key, const char* nonce, const char* file, int32_t line, int32_t col) {
  if (crypto_len(key) != 32) ruu_rt_trap(file, line, col, "crypto", "AES-256-GCM key must be 32 bytes");
  if (crypto_len(nonce) != 12) ruu_rt_trap(file, line, col, "crypto", "AES-256-GCM nonce must be 12 bytes");
}
char* ruu_std_crypto_aes_gcm_seal(const char* key, const char* nonce, const char* pt, const char* aad,
                                  const char* file, int32_t line, int32_t col) {
  gc_check(key, nonce, file, line, col);
  int64_t n = crypto_len(pt), an = crypto_len(aad);
  unsigned char rk[240];
  aes_expand(rk, (const unsigned char*)key + 8);
  char* out = crypto_block(n + 16);
  unsigned char* od = crypto_data(out);
  const unsigned char* nn = (const unsigned char*)nonce + 8;
  gc_ctr(od, rk, nn, (const unsigned char*)pt + 8, n);
  gc_tag(od + n, rk, nn, (const unsigned char*)aad + 8, an, od, n);
  return out;
}
char* ruu_std_crypto_aes_gcm_open(const char* key, const char* nonce, const char* sealed, const char* aad,
                                  const char* file, int32_t line, int32_t col) {
  gc_check(key, nonce, file, line, col);
  int64_t sn = crypto_len(sealed), an = crypto_len(aad);
  if (sn < 16) return NULL;
  int64_t n = sn - 16;
  unsigned char rk[240], tag[16];
  aes_expand(rk, (const unsigned char*)key + 8);
  const unsigned char* nn = (const unsigned char*)nonce + 8;
  const unsigned char* ct = (const unsigned char*)sealed + 8;
  gc_tag(tag, rk, nn, (const unsigned char*)aad + 8, an, ct, n);
  unsigned char diff = 0;
  for (int i = 0; i < 16; i++) diff |= (unsigned char)(tag[i] ^ ct[n + i]);
  if (diff) return NULL;
  char* out = crypto_block(n);
  gc_ctr(crypto_data(out), rk, nn, ct, n);
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, &out, 8);
  return box;
}
static const int64_t ED_D[16] = {0x78a3,0x1359,0x4dca,0x75eb,0xd8ab,0x4141,0x0a4d,0x0070,0xe898,0x7779,0x4079,0x8cc7,0xfe73,0x2b6f,0x6cee,0x5203};
static const int64_t ED_D2[16] = {0xf159,0x26b2,0x9b94,0xebd6,0xb156,0x8283,0x149a,0x00e0,0xd130,0xeef3,0x80f2,0x198e,0xfce7,0x56df,0xd9dc,0x2406};
static const int64_t ED_X[16] = {0xd51a,0x8f25,0x2d60,0xc956,0xa7b2,0x9525,0xc760,0x692c,0xdc5c,0xfdd6,0xe231,0xc0a4,0x53fe,0xcd6e,0x36d3,0x2169};
static const int64_t ED_Y[16] = {0x6658,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666,0x6666};
static const int64_t ED_I[16] = {0xa0b0,0x4a0e,0x1b27,0xc4ee,0xe478,0xad2f,0x1806,0x2f43,0xd7a7,0x3dfb,0x0099,0x2b4d,0xdf0b,0x4fc1,0x2480,0x2b83};
static const int64_t ED_L[32] = {237,211,245,92,26,99,18,88,214,156,247,162,222,249,222,20,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,16};
typedef int64_t edgf[16];
static void ed_set(edgf r, const int64_t* a) { for (int i = 0; i < 16; i++) r[i] = a[i]; }
static void ed_car(edgf o) {
  for (int i = 0; i < 16; i++) {
    o[i] += (int64_t)1 << 16;
    int64_t c = o[i] >> 16;
    o[(i + 1) * (i < 15)] += c - 1 + 37 * (c - 1) * (i == 15);
    o[i] -= c * ((int64_t)1 << 16);
  }
}
static void ed_sel(edgf p, edgf q, int64_t b) {
  int64_t c = ~(b - 1);
  for (int i = 0; i < 16; i++) { int64_t t = c & (p[i] ^ q[i]); p[i] ^= t; q[i] ^= t; }
}
static void ed_pack(unsigned char* o, const edgf n) {
  edgf m, t;
  for (int i = 0; i < 16; i++) t[i] = n[i];
  ed_car(t); ed_car(t); ed_car(t);
  for (int j = 0; j < 2; j++) {
    m[0] = t[0] - 0xffed;
    for (int i = 1; i < 15; i++) { m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1); m[i - 1] &= 0xffff; }
    m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
    int64_t b = (m[15] >> 16) & 1;
    m[14] &= 0xffff;
    ed_sel(t, m, 1 - b);
  }
  for (int i = 0; i < 16; i++) { o[2 * i] = (unsigned char)(t[i] & 0xff); o[2 * i + 1] = (unsigned char)(t[i] >> 8); }
}
static int ed_neq(const edgf a, const edgf b) { unsigned char c[32], d[32]; ed_pack(c, a); ed_pack(d, b); return memcmp(c, d, 32) != 0; }
static int ed_par(const edgf a) { unsigned char d[32]; ed_pack(d, a); return d[0] & 1; }
static void ed_unpack(edgf o, const unsigned char* n) { for (int i = 0; i < 16; i++) o[i] = n[2 * i] + ((int64_t)n[2 * i + 1] << 8); o[15] &= 0x7fff; }
static void ed_A(edgf o, const edgf a, const edgf b) { for (int i = 0; i < 16; i++) o[i] = a[i] + b[i]; }
static void ed_Z(edgf o, const edgf a, const edgf b) { for (int i = 0; i < 16; i++) o[i] = a[i] - b[i]; }
static void ed_M(edgf o, const edgf a, const edgf b) {
  int64_t t[31];
  for (int i = 0; i < 31; i++) t[i] = 0;
  for (int i = 0; i < 16; i++) for (int j = 0; j < 16; j++) t[i + j] += a[i] * b[j];
  for (int i = 0; i < 15; i++) t[i] += 38 * t[i + 16];
  for (int i = 0; i < 16; i++) o[i] = t[i];
  ed_car(o); ed_car(o);
}
static void ed_S(edgf o, const edgf a) { ed_M(o, a, a); }
static void ed_inv(edgf o, const edgf i) {
  edgf c; ed_set(c, i);
  for (int a = 253; a >= 0; a--) { ed_S(c, c); if (a != 2 && a != 4) ed_M(c, c, i); }
  ed_set(o, c);
}
static void ed_pow2523(edgf o, const edgf i) {
  edgf c; ed_set(c, i);
  for (int a = 250; a >= 0; a--) { ed_S(c, c); if (a != 1) ed_M(c, c, i); }
  ed_set(o, c);
}
static void ed_add(edgf p[4], edgf q[4]) {
  edgf a, b, c, d, t, e, f, g, h;
  ed_Z(a, p[1], p[0]); ed_Z(t, q[1], q[0]); ed_M(a, a, t);
  ed_A(b, p[0], p[1]); ed_A(t, q[0], q[1]); ed_M(b, b, t);
  ed_M(c, p[3], q[3]); ed_M(c, c, ED_D2);
  ed_M(d, p[2], q[2]); ed_A(d, d, d);
  ed_Z(e, b, a); ed_Z(f, d, c); ed_A(g, d, c); ed_A(h, b, a);
  ed_M(p[0], e, f); ed_M(p[1], h, g); ed_M(p[2], g, f); ed_M(p[3], e, h);
}
static void ed_cswap(edgf p[4], edgf q[4], unsigned char b) { for (int i = 0; i < 4; i++) ed_sel(p[i], q[i], b); }
static void ed_pack_pt(unsigned char* r, edgf p[4]) {
  edgf tx, ty, zi;
  ed_inv(zi, p[2]); ed_M(tx, p[0], zi); ed_M(ty, p[1], zi);
  ed_pack(r, ty);
  r[31] ^= (unsigned char)(ed_par(tx) << 7);
}
static void ed_scalarmult(edgf p[4], edgf q[4], const unsigned char* s) {
  for (int i = 0; i < 16; i++) { p[0][i] = 0; p[1][i] = i == 0; p[2][i] = i == 0; p[3][i] = 0; }
  for (int i = 255; i >= 0; i--) {
    unsigned char b = (s[i / 8] >> (i & 7)) & 1;
    ed_cswap(p, q, b); ed_add(q, p); ed_add(p, p); ed_cswap(p, q, b);
  }
}
static void ed_scalarbase(edgf p[4], const unsigned char* s) {
  edgf q[4];
  ed_set(q[0], ED_X); ed_set(q[1], ED_Y);
  for (int i = 0; i < 16; i++) q[2][i] = i == 0;
  ed_M(q[3], ED_X, ED_Y);
  ed_scalarmult(p, q, s);
}
static void ed_modL(unsigned char* r, int64_t x[64]) {
  int64_t carry; int i, j;
  for (i = 63; i >= 32; --i) {
    carry = 0;
    for (j = i - 32; j < i - 12; ++j) {
      x[j] += carry - 16 * x[i] * ED_L[j - (i - 32)];
      carry = (x[j] + 128) >> 8;
      x[j] -= carry * 256;
    }
    x[j] += carry;
    x[i] = 0;
  }
  carry = 0;
  for (j = 0; j < 32; j++) { x[j] += carry - (x[31] >> 4) * ED_L[j]; carry = x[j] >> 8; x[j] &= 255; }
  for (j = 0; j < 32; j++) x[j] -= carry * ED_L[j];
  for (i = 0; i < 32; i++) { x[i + 1] += x[i] >> 8; r[i] = (unsigned char)(x[i] & 255); }
}
static void ed_reduce(unsigned char* r) { int64_t x[64]; for (int i = 0; i < 64; i++) x[i] = (int64_t)r[i]; for (int i = 0; i < 64; i++) r[i] = 0; ed_modL(r, x); }
static char* ed_sha512_of(const unsigned char* d, int64_t n) {
  char* b = crypto_block(n); if (n) memcpy(crypto_data(b), d, (size_t)n);
  return ruu_std_crypto_sha512(b);
}
static void ed_expand(unsigned char d[64], const char* seed) {
  char* h = ruu_std_crypto_sha512(seed);
  memcpy(d, crypto_data(h), 64);
  d[0] &= 248; d[31] &= 127; d[31] |= 64;
}
static void ed_check_seed(const char* seed, const char* file, int32_t line, int32_t col) {
  if (crypto_len(seed) != 32) ruu_rt_trap(file, line, col, "crypto", "Ed25519 seed must be 32 bytes");
}
char* ruu_std_crypto_ed25519_public(const char* seed, const char* file, int32_t line, int32_t col) {
  ed_check_seed(seed, file, line, col);
  unsigned char d[64]; edgf p[4];
  ed_expand(d, seed);
  ed_scalarbase(p, d);
  char* out = crypto_block(32);
  ed_pack_pt(crypto_data(out), p);
  return out;
}
char* ruu_std_crypto_ed25519_sign(const char* seed, const char* msg, const char* file, int32_t line, int32_t col) {
  ed_check_seed(seed, file, line, col);
  int64_t n = crypto_len(msg);
  unsigned char d[64], pk[32], r[64], h[64]; edgf p[4];
  ed_expand(d, seed);
  ed_scalarbase(p, d); ed_pack_pt(pk, p);
  unsigned char* buf = (unsigned char*)malloc((size_t)(64 + n));
  memcpy(buf, d + 32, 32);
  if (n) memcpy(buf + 32, (const unsigned char*)msg + 8, (size_t)n);
  memcpy(r, crypto_data(ed_sha512_of(buf, 32 + n)), 64);
  ed_reduce(r);
  char* out = crypto_block(64);
  unsigned char* sm = crypto_data(out);
  ed_scalarbase(p, r); ed_pack_pt(sm, p);                    /* R */
  memcpy(buf, sm, 32); memcpy(buf + 32, pk, 32);
  if (n) memcpy(buf + 64, (const unsigned char*)msg + 8, (size_t)n);
  memcpy(h, crypto_data(ed_sha512_of(buf, 64 + n)), 64);
  ed_reduce(h);
  int64_t x[64];
  for (int i = 0; i < 64; i++) x[i] = 0;
  for (int i = 0; i < 32; i++) x[i] = (int64_t)r[i];
  for (int i = 0; i < 32; i++) for (int j = 0; j < 32; j++) x[i + j] += (int64_t)h[i] * (int64_t)d[j];
  ed_modL(sm + 32, x);
  free(buf);
  return out;
}
/* Decode a point the way std/ed25519.js does: y must be below p, x must exist, and a sign bit
   on x = 0 is refused. Returns 0 on success. */
static int ed_decode(edgf r[4], const unsigned char* b) {
  edgf num, den, den2, den4, den6, t, chk, y;
  unsigned char yb[32], pk[32];
  memcpy(yb, b, 32); yb[31] &= 0x7f;
  ed_unpack(y, yb); ed_pack(pk, y);
  if (memcmp(pk, yb, 32) != 0) return -1;            /* y >= p */
  int sign = b[31] >> 7;
  ed_set(r[1], y);
  for (int i = 0; i < 16; i++) r[2][i] = i == 0;
  ed_S(num, r[1]); ed_M(den, num, ED_D); ed_Z(num, num, r[2]); ed_A(den, r[2], den);
  ed_S(den2, den); ed_S(den4, den2); ed_M(den6, den4, den2);
  ed_M(t, den6, num); ed_M(t, t, den);
  ed_pow2523(t, t);
  ed_M(t, t, num); ed_M(t, t, den); ed_M(t, t, den);
  ed_M(r[0], t, den);
  ed_S(chk, r[0]); ed_M(chk, chk, den);
  if (ed_neq(chk, num)) ed_M(r[0], r[0], ED_I);
  ed_S(chk, r[0]); ed_M(chk, chk, den);
  if (ed_neq(chk, num)) return -1;
  edgf zero; for (int i = 0; i < 16; i++) zero[i] = 0;
  if (!ed_neq(r[0], zero)) { if (sign) return -1; }
  else if (ed_par(r[0]) != sign) ed_Z(r[0], zero, r[0]);
  ed_M(r[3], r[0], r[1]);
  return 0;
}
static int ed_small_order(edgf p[4]) {
  edgf q[4], c[4];
  for (int i = 0; i < 4; i++) ed_set(q[i], p[i]);
  for (int k = 0; k < 3; k++) { for (int i = 0; i < 4; i++) ed_set(c[i], q[i]); ed_add(q, c); }
  edgf zero; for (int i = 0; i < 16; i++) zero[i] = 0;
  return !ed_neq(q[0], zero) && !ed_neq(q[1], q[2]);
}
static int ed_proj_eq(edgf p[4], edgf q[4]) {
  edgf a, b;
  ed_M(a, p[0], q[2]); ed_M(b, q[0], p[2]); if (ed_neq(a, b)) return 0;
  ed_M(a, p[1], q[2]); ed_M(b, q[1], p[2]); return !ed_neq(a, b);
}
int32_t ruu_std_crypto_ed25519_verify(const char* pkb, const char* msg, const char* sigb) {
  if (crypto_len(pkb) != 32 || crypto_len(sigb) != 64) return 0;
  const unsigned char* pk = (const unsigned char*)pkb + 8;
  const unsigned char* sig = (const unsigned char*)sigb + 8;
  edgf A[4], R[4];
  if (ed_decode(A, pk) != 0 || ed_decode(R, sig) != 0) return 0;
  for (int i = 31; i >= 0; i--) {                      /* S must be below L */
    if (sig[32 + i] < ED_L[i]) break;
    if (sig[32 + i] > ED_L[i] || i == 0) return 0;
  }
  if (ed_small_order(A) || ed_small_order(R)) return 0;
  int64_t n = crypto_len(msg);
  unsigned char* buf = (unsigned char*)malloc((size_t)(64 + n));
  memcpy(buf, sig, 32); memcpy(buf + 32, pk, 32);
  if (n) memcpy(buf + 64, (const unsigned char*)msg + 8, (size_t)n);
  unsigned char h[64];
  memcpy(h, crypto_data(ed_sha512_of(buf, 64 + n)), 64);
  free(buf);
  ed_reduce(h);
  edgf lhs[4], rhs[4], base[4], kA[4];
  ed_scalarbase(lhs, sig + 32);
  ed_scalarmult(kA, A, h);
  ed_set(rhs[0], R[0]); ed_set(rhs[1], R[1]); ed_set(rhs[2], R[2]); ed_set(rhs[3], R[3]);
  ed_add(rhs, kA);
  (void)base;
  return ed_proj_eq(lhs, rhs);
}
// HKDF-SHA-256 (RFC 5869) over the HMAC above: an empty salt is 32 zero bytes, the output
// is a secret, and a length past 255 * 32 traps like the interpreter's CryptoError.
char* ruu_std_crypto_hkdf_sha256(const char* ikm, const char* salt, const char* info, int64_t len, const char* file, int32_t line, int32_t col) {
  if ((uint64_t)len > 255u * 32u) ruu_rt_trap(file, line, col, "crypto", "HKDF output length out of range");
  const char* s = salt;
  if (crypto_len(salt) == 0) { s = crypto_block(32); memset(crypto_data(s), 0, 32); }
  char* prk = ruu_std_crypto_hmac_sha256(s, ikm);
  int64_t in = crypto_len(info);
  char* out = crypto_block(len);
  unsigned char t[32]; int64_t tl = 0, o = 0;
  for (int i = 1; o < len; i++) {
    char* m = crypto_block(tl + in + 1);
    unsigned char* md = crypto_data(m);
    memcpy(md, t, (size_t)tl);
    if (in) memcpy(md + tl, (const unsigned char*)info + 8, (size_t)in);
    md[tl + in] = (unsigned char)i;
    char* h = ruu_std_crypto_hmac_sha256(prk, m);
    memcpy(t, crypto_data(h), 32); tl = 32;
    int64_t take = len - o < 32 ? len - o : 32;
    memcpy(crypto_data(out) + o, t, (size_t)take);
    o += take;
  }
  return out;
}
#if defined(__wasi__)
int getentropy(void*, size_t);
#endif
static void crypto_entropy_fail(void) {
#if defined(RUU_ANDROID)
  ruu_rt_trap("", 0, 0, "crypto", "entropy source failed"); // logs and unwinds to ruu_run
  __builtin_trap();
#else
  fputs("entropy source failed\n", stderr); exit(1);
#endif
}
static void crypto_entropy(unsigned char* p, int64_t n) {
#if defined(__wasi__)
  if (n > 0 && getentropy(p, (size_t)n) != 0) crypto_entropy_fail();
#elif defined(_WIN32)
  if (n > 0 && BCryptGenRandom(NULL, p, (unsigned long)n, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) crypto_entropy_fail();
#else // Linux, macOS and Android all have /dev/urandom
  FILE* f = fopen("/dev/urandom", "rb");
  if (!f || (n > 0 && fread(p, 1, (size_t)n, f) != (size_t)n)) crypto_entropy_fail();
  fclose(f);
#endif
}
char* ruu_std_crypto_random_bytes(int64_t n, const char* file, int32_t line, int32_t col) {
  if (n < 0 || n > 65536) ruu_rt_trap(file, line, col, "crypto", "randomBytes: length must be 0..65536");
  char* out = crypto_block(n);
  crypto_entropy(crypto_data(out), n);
  return out;
}

char* ruu_std_crypto_random_secret(int64_t n, const char* file, int32_t line, int32_t col) { return ruu_std_crypto_random_bytes(n, file, line, col); }
// proof = RUU-SEAL, le32 7, ed25519, le32 context length, context, le64 payload length, payload,
// 64-byte signature. verified = the payload block. Same layout as std/crypto.js.
static const unsigned char PROOF_PREFIX[19] = {'R','U','U','-','S','E','A','L',7,0,0,0,'e','d','2','5','5','1','9'};
static int proof_parse(const char* b, int64_t* cl, int64_t* ps) {
  int64_t n = crypto_len(b);
  const unsigned char* d = (const unsigned char*)b + 8;
  if (n < 19 + 4 + 8 + 64) return 0;
  for (int i = 0; i < 19; i++) if (d[i] != PROOF_PREFIX[i]) return 0;
  uint32_t c32; memcpy(&c32, d + 19, 4);
  int64_t start = 19 + 4 + (int64_t)c32 + 8;
  if (start + 64 > n) return 0;
  uint64_t plen; memcpy(&plen, d + start - 8, 8);
  if (plen != (uint64_t)(n - start - 64)) return 0;
  *cl = (int64_t)c32; *ps = start;
  return 1;
}
char* ruu_std_crypto_prove(const char* key, const char* ctx, const char* payload, const char* file, int32_t line, int32_t col) {
  int64_t cl = 0;
  while (ctx[cl]) cl++;
  if (cl == 0) ruu_rt_trap(file, line, col, "crypto", "seal requires a non-empty context");
  int64_t pn = crypto_len(payload);
  int64_t mn = 19 + 4 + cl + 8 + pn;
  char* msg = crypto_block(mn);
  unsigned char* m = crypto_data(msg);
  memcpy(m, PROOF_PREFIX, 19);
  uint32_t c32 = (uint32_t)cl; memcpy(m + 19, &c32, 4);
  memcpy(m + 23, ctx, (size_t)cl);
  uint64_t p64 = (uint64_t)pn; memcpy(m + 23 + cl, &p64, 8);
  if (pn) memcpy(m + 31 + cl, (const unsigned char*)payload + 8, (size_t)pn);
  msg[8 + mn] = 0;
  char* sig = ruu_std_crypto_ed25519_sign(key, msg, file, line, col);
  char* out = crypto_block(mn + 64);
  memcpy(crypto_data(out), m, (size_t)mn);
  memcpy(crypto_data(out) + mn, (const unsigned char*)sig + 8, 64);
  out[8 + mn + 64] = 0;
  return out;
}
char* ruu_std_crypto_verify_proof(const char* pub, const char* ctx, const char* proof) {
  int64_t cl = 0, ps = 0;
  if (!proof_parse(proof, &cl, &ps)) return NULL;
  int64_t n = crypto_len(proof);
  const unsigned char* d = (const unsigned char*)proof + 8;
  int64_t wl = 0;
  while (ctx[wl]) wl++;
  if (wl != cl || memcmp(d + 23, ctx, (size_t)cl) != 0) return NULL;
  char* msg = crypto_block(n - 64);
  memcpy(crypto_data(msg), d, (size_t)(n - 64));
  msg[8 + n - 64] = 0;
  char* sig = crypto_block(64);
  memcpy(crypto_data(sig), d + n - 64, 64);
  sig[8 + 64] = 0;
  if (!ruu_std_crypto_ed25519_verify(pub, msg, sig)) return NULL;
  int64_t pn = n - ps - 64;
  char* pay = crypto_block(pn);
  if (pn) memcpy(crypto_data(pay), d + ps, (size_t)pn);
  pay[8 + pn] = 0;
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, &pay, 8);
  return box;
}
char* ruu_std_crypto_verified_payload(const char* v) { return (char*)v; }
char* ruu_std_crypto_proof_to_bytes(const char* v) { return (char*)v; }
char* ruu_std_crypto_proof_from_bytes(const char* b) {
  int64_t cl = 0, ps = 0;
  if (!proof_parse(b, &cl, &ps)) return NULL;
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, &b, 8);
  return box;
}
char* ruu_std_crypto_secure_id(void) {
  unsigned char r[16];
  crypto_entropy(r, 16);
  char* out = (char*)ruu_rt_alloc(33);
  static const char H[] = "0123456789abcdef";
  for (int i = 0; i < 16; i++) { out[2 * i] = H[r[i] >> 4]; out[2 * i + 1] = H[r[i] & 15]; }
  out[32] = 0;
  return out;
}
char* ruu_std_crypto_secure_id_parse(const char* s) {
  int64_t n = 0;
  while (s[n]) n++;
  if (n != 32) return NULL;
  for (int i = 0; i < 32; i++) { char c = s[i]; if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return NULL; }
  char* out = (char*)ruu_rt_alloc(33);
  for (int i = 0; i < 33; i++) out[i] = s[i];
  char* box = (char*)ruu_rt_alloc(8);
  memcpy(box, &out, 8);
  return box;
}
char* ruu_std_crypto_ed25519_generate(const char* file, int32_t line, int32_t col) { return ruu_std_crypto_random_bytes(32, file, line, col); }

// ---- SHA3-256 (FIPS 202): Keccak-f[1600], rate 136, domain suffix 0x06 ----
static const uint64_t KECCAK_RC[24] = {
  0x0000000000000001ULL, 0x0000000000008082ULL, 0x800000000000808aULL, 0x8000000080008000ULL,
  0x000000000000808bULL, 0x0000000080000001ULL, 0x8000000080008081ULL, 0x8000000000008009ULL,
  0x000000000000008aULL, 0x0000000000000088ULL, 0x0000000080008009ULL, 0x000000008000000aULL,
  0x000000008000808bULL, 0x800000000000008bULL, 0x8000000000008089ULL, 0x8000000000008003ULL,
  0x8000000000008002ULL, 0x8000000000000080ULL, 0x000000000000800aULL, 0x800000008000000aULL,
  0x8000000080008081ULL, 0x8000000000008080ULL, 0x0000000080000001ULL, 0x8000000080008008ULL,
};
static uint64_t keccak_rotl(uint64_t v, int n) { return n == 0 ? v : (v << n) | (v >> (64 - n)); }
static void keccak_f(uint64_t* A) {
  int rot[25];
  for (int i = 0; i < 25; i++) rot[i] = 0;
  for (int t = 0, x = 1, y = 0; t < 24; t++) {
    rot[x + 5 * y] = ((t + 1) * (t + 2) / 2) % 64;
    int nx = y, ny = (2 * x + 3 * y) % 5;
    x = nx; y = ny;
  }
  uint64_t C[5], B[25];
  for (int round = 0; round < 24; round++) {
    for (int x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (int x = 0; x < 5; x++) {
      uint64_t D = C[(x + 4) % 5] ^ keccak_rotl(C[(x + 1) % 5], 1);
      for (int y = 0; y < 5; y++) A[x + 5 * y] ^= D;
    }
    for (int x = 0; x < 5; x++)
      for (int y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = keccak_rotl(A[x + 5 * y], rot[x + 5 * y]);
    for (int y = 0; y < 5; y++)
      for (int x = 0; x < 5; x++) A[x + 5 * y] = B[x + 5 * y] ^ (~B[((x + 1) % 5) + 5 * y] & B[((x + 2) % 5) + 5 * y]);
    A[0] ^= KECCAK_RC[round];
  }
}
char* ruu_std_crypto_sha3_256(const char* b) {
  const int64_t rate = 136;
  int64_t n = crypto_len(b);
  const unsigned char* d = (const unsigned char*)b + 8;
  int64_t total = (n / rate + 1) * rate;
  unsigned char* buf = (unsigned char*)ruu_rt_alloc(total);
  memset(buf, 0, (size_t)total);
  if (n) memcpy(buf, d, (size_t)n);
  buf[n] ^= 0x06;
  buf[total - 1] ^= 0x80;
  uint64_t A[25];
  for (int i = 0; i < 25; i++) A[i] = 0;
  for (int64_t off = 0; off < total; off += rate) {
    for (int i = 0; i < rate / 8; i++) {
      uint64_t w = 0;
      for (int j = 7; j >= 0; j--) w = (w << 8) | buf[off + 8 * i + j];
      A[i] ^= w;
    }
    keccak_f(A);
  }
  char* out = crypto_block(32);
  for (int i = 0; i < 4; i++) for (int j = 0; j < 8; j++) crypto_data(out)[8 * i + j] = (unsigned char)(A[i] >> (8 * j));
  free(buf);
  return out;
}

// Unkeyed BLAKE2b-512; the primitive behind argon2id above.
char* ruu_std_crypto_blake2b(const char* b) {
  char* out = crypto_block(64);
  argon2_b2b(crypto_data(out), 64, (const unsigned char*)b + 8, crypto_len(b));
  return out;
}

#if defined(RUU_ANDROID) && defined(RUU_GFX)
// ---- Android GLES2 spike (built with --android-gfx): hand-declared EGL/GLES2/libandroid
// entry points, like the bionic block above. All opaque pointers and ints; no structs cross
// except struct timespec, which the bionic block above already declares.
typedef unsigned int ruu_egl_bool; typedef int ruu_egl_int;
void* eglGetDisplay(void*);
ruu_egl_bool eglInitialize(void*, ruu_egl_int*, ruu_egl_int*);
ruu_egl_bool eglChooseConfig(void*, const ruu_egl_int*, void**, ruu_egl_int, ruu_egl_int*);
void* eglCreateContext(void*, void*, void*, const ruu_egl_int*);
void* eglCreateWindowSurface(void*, void*, void*, const ruu_egl_int*);
ruu_egl_bool eglMakeCurrent(void*, void*, void*, void*);
ruu_egl_bool eglSwapBuffers(void*, void*);
ruu_egl_bool eglSwapInterval(void*, ruu_egl_int);
ruu_egl_bool eglDestroySurface(void*, void*);
ruu_egl_bool eglQuerySurface(void*, void*, ruu_egl_int, ruu_egl_int*);
void* ANativeWindow_fromSurface(void*, void*);
void ANativeWindow_release(void*);
void glViewport(int, int, int, int);
void glClearColor(float, float, float, float);
void glClear(unsigned int);
void glEnable(unsigned int);
void glDisable(unsigned int);
void glScissor(int, int, int, int);
void glReadPixels(int, int, int, int, unsigned int, unsigned int, void*);
unsigned int glCreateShader(unsigned int);
void glShaderSource(unsigned int, int, const char* const*, const int*);
void glCompileShader(unsigned int);
void glGetShaderiv(unsigned int, unsigned int, int*);
void glGetShaderInfoLog(unsigned int, int, int*, char*);
unsigned int glCreateProgram(void);
void glAttachShader(unsigned int, unsigned int);
void glLinkProgram(unsigned int);
void glGetProgramiv(unsigned int, unsigned int, int*);
void glUseProgram(unsigned int);
int glGetAttribLocation(unsigned int, const char*);
int glGetUniformLocation(unsigned int, const char*);
void glUniform2f(int, float, float);
void glUniform3f(int, float, float, float);
void glEnableVertexAttribArray(unsigned int);
void glDisableVertexAttribArray(unsigned int);
void glVertexAttribPointer(unsigned int, int, unsigned int, unsigned char, int, const void*);
void glDrawArrays(unsigned int, int, int);
void glDeleteShader(unsigned int);
void glGenTextures(int, unsigned int*);
void glBindTexture(unsigned int, unsigned int);
void glTexImage2D(unsigned int, int, int, int, int, int, unsigned int, unsigned int, const void*);
void glTexSubImage2D(unsigned int, int, int, int, int, int, unsigned int, unsigned int, const void*);
void glTexParameteri(unsigned int, unsigned int, int);
void glPixelStorei(unsigned int, int);
void glUniform1i(int, int);
void glUniform4f(int, float, float, float, float);
unsigned int glGetError(void);
#define RUU_EGL_RED 0x3024
#define RUU_EGL_GREEN 0x3023
#define RUU_EGL_BLUE 0x3022
#define RUU_EGL_ALPHA 0x3021
#define RUU_EGL_SURFACE_TYPE 0x3033
#define RUU_EGL_WINDOW_BIT 0x0004
#define RUU_EGL_RENDERABLE 0x3040
#define RUU_EGL_ES2_BIT 0x0004
#define RUU_EGL_NONE 0x3038
#define RUU_EGL_CTX_VERSION 0x3098
#define RUU_EGL_WIDTH 0x3057
#define RUU_EGL_HEIGHT 0x3056
#define RUU_GL_COLOR_BUFFER 0x00004000
#define RUU_GL_SCISSOR 0x0C11
#define RUU_GL_DITHER 0x0BD0
#define RUU_GL_RGBA 0x1908
#define RUU_GL_UNSIGNED_BYTE 0x1401
// Stage 4 resolve-FBO hooks (defined in the Stage 4 block below): bind the
// offscreen render target when the resolve flag is on, present it at swap.
// No-ops for the default path.
void ruu_gfx_bind_draw(void);
void ruu_gfx_resolve_present(void);
static void* g_gfx_win = 0;
static void* g_gfx_dpy = 0;
static void* g_gfx_ctx = 0;
// The config the context was created against. Kept so every later window surface is created
// with the same one: a second bring-up that chose a different config made every following
// eglMakeCurrent fail with EGL_BAD_MATCH, which looks like a frozen black screen.
static void* g_gfx_cfg = 0;
// The blit texture and the canvas size its store was allocated for. Declared up here because the
// display bring-up below clears it when a fresh context replaces the old one.
static unsigned int g_fb_tex = 0;
static int64_t g_fb_tex_w = 0, g_fb_tex_h = 0;
static void* g_gfx_surf = 0;
static int64_t g_gfx_w = 0, g_gfx_h = 0;
// Every surface change bumps this counter. A program cannot detect a re-created surface through
// ruu_gfx_ready(): ready() brings the surface up itself, so a poll of it always sees 1 and the
// "it was down" edge never happens (that is why a re-created window came back blank: the app's
// repaint branch never ran). Compare ruu_gfx_surface_gen() instead.
static int64_t g_gfx_gen = 0;
int64_t ruu_gfx_surface_gen(void) { return g_gfx_gen; }
// The wrapper calls ruu_gfx_set_surface on the UI thread, but the EGL context is current on the
// render thread. Destroying the EGL surface here raced the frame in flight and left a freeze after
// leaving the app and coming back. So the UI thread only records the new window (and bumps the
// generation); the render thread applies it at its next gfx call (ruu_gfx_sync).
static void* g_gfx_pend_win = 0;
static int g_gfx_pend = 0;
static int g_gfx_lock = 0;
static int64_t g_gfx_shown_gen = 0;
static int g_blit_last_ok = 0;
static int64_t g_blit_last_x = 0, g_blit_last_y = 0, g_blit_last_w = 0, g_blit_last_h = 0;
static void ruu_gfx_lock(void) { while (__atomic_exchange_n(&g_gfx_lock, 1, __ATOMIC_ACQUIRE)) { } }
static void ruu_gfx_unlock(void) { __atomic_store_n(&g_gfx_lock, 0, __ATOMIC_RELEASE); }
void ruu_gfx_set_surface(void* env, void* surf) {
  void* nw = surf ? ANativeWindow_fromSurface(env, surf) : 0;
  ruu_gfx_lock();
  if (g_gfx_pend_win) ANativeWindow_release(g_gfx_pend_win);
  g_gfx_pend_win = nw;
  g_gfx_pend = 1;
  g_gfx_gen++;
  ruu_gfx_unlock();
}
// Render thread only: swap in the window the UI thread recorded, dropping the old EGL surface.
static void ruu_gfx_sync(void) {
  if (!__atomic_load_n(&g_gfx_pend, __ATOMIC_ACQUIRE)) return;
  ruu_gfx_lock();
  void* nw = g_gfx_pend_win;
  g_gfx_pend_win = 0;
  g_gfx_pend = 0;
  ruu_gfx_unlock();
  ruu_step("gfx: surface replaced");
  if (g_gfx_surf) { eglMakeCurrent(g_gfx_dpy, 0, 0, 0); eglDestroySurface(g_gfx_dpy, g_gfx_surf); g_gfx_surf = 0; }
  if (g_gfx_win) { ANativeWindow_release(g_gfx_win); g_gfx_win = 0; }
  g_gfx_win = nw;
}
static int g_gfx_vsync = 1;
// ruu_gfx_vsync(0) turns vsync pacing off (benchmarks: measures submit cost); 1 is the default.
void ruu_gfx_vsync(int64_t on) {
  g_gfx_vsync = on ? 1 : 0;
  if (g_gfx_surf) eglSwapInterval(g_gfx_dpy, g_gfx_vsync);
}
static int g_gfx_want_msaa = 0;
static int g_gfx_msaa = 0;
void ruu_gfx_set_msaa(int64_t v) { g_gfx_want_msaa = v ? 1 : 0; }
int64_t ruu_gfx_msaa(void) { return (int64_t)g_gfx_msaa; }
static int ruu_gfx_egl_up(void) {
  ruu_gfx_sync();
  if (g_gfx_surf) return 1;
  // Breadcrumbs for every step that can block or fault. A bring-up that dies inside EGL used to
  // look exactly like a program that never ran: the app is black and its last log line is
  // whatever it printed before the first poll. steps.txt (and crash.txt) then name the call.
  ruu_step("gfx: poll");
  if (!g_gfx_win) return 0;
  if (!g_gfx_dpy) {
    ruu_step("gfx: eglGetDisplay");
    g_gfx_dpy = eglGetDisplay(0);
    ruu_step("gfx: eglInitialize");
    // A fresh display means a fresh context: every GL name from the old one is dead, so the
    // blit texture goes with it (its size is cleared too, or the next blit would skip the
    // allocation and upload into a texture with no store).
    if (!g_gfx_dpy || eglInitialize(g_gfx_dpy, 0, 0) != 1) { g_gfx_dpy = 0; g_gfx_cfg = 0; g_gfx_ctx = 0; g_fb_tex = 0; g_fb_tex_w = 0; g_fb_tex_h = 0; return 0; }
    ruu_step("gfx: display up");
  }
  // MSAA is opt-in (ruu_gfx_set_msaa before the surface comes up): the plain
  // config stays the default so the calc/bird readback proofs are unaffected.
  const ruu_egl_int cfg[] = { RUU_EGL_RED, 8, RUU_EGL_GREEN, 8, RUU_EGL_BLUE, 8, RUU_EGL_ALPHA, 8, RUU_EGL_SURFACE_TYPE, RUU_EGL_WINDOW_BIT, RUU_EGL_RENDERABLE, RUU_EGL_ES2_BIT, RUU_EGL_NONE };
  const ruu_egl_int cfg_msaa[] = { RUU_EGL_RED, 8, RUU_EGL_GREEN, 8, RUU_EGL_BLUE, 8, RUU_EGL_ALPHA, 8, RUU_EGL_SURFACE_TYPE, RUU_EGL_WINDOW_BIT, RUU_EGL_RENDERABLE, RUU_EGL_ES2_BIT, 0x3032, 1, 0x3031, 4, RUU_EGL_NONE };
  // The config is chosen once per display and then reused: the context belongs to it, and a
  // window surface created from a different config cannot be made current with that context.
  void* c = g_gfx_cfg; ruu_egl_int nc = c ? 1 : 0;
  if (!c) {
    if (g_gfx_want_msaa) {
      ruu_step("gfx: chooseConfig msaa");
      if (eglChooseConfig(g_gfx_dpy, cfg_msaa, &c, 1, &nc) == 1 && nc >= 1) { g_gfx_msaa = 1; }
      else { nc = 0; }
      ruu_step(g_gfx_msaa ? "gfx: msaa config ok" : "gfx: msaa config missing");
    }
    if (nc < 1) ruu_step("gfx: chooseConfig plain");
    if (nc < 1 && eglChooseConfig(g_gfx_dpy, cfg, &c, 1, &nc) != 1) return 0;
    if (nc < 1) return 0;
    g_gfx_cfg = c;
  }
  if (!g_gfx_ctx) {
    const ruu_egl_int ca[] = { RUU_EGL_CTX_VERSION, 2, RUU_EGL_NONE };
    g_gfx_ctx = eglCreateContext(g_gfx_dpy, c, 0, ca);
    if (!g_gfx_ctx) return 0;
  }
  ruu_step("gfx: eglCreateWindowSurface");
  g_gfx_surf = eglCreateWindowSurface(g_gfx_dpy, c, g_gfx_win, 0);
  if (!g_gfx_surf) return 0;
  g_gfx_gen++;
  ruu_step("gfx: eglMakeCurrent");
  if (eglMakeCurrent(g_gfx_dpy, g_gfx_surf, g_gfx_surf, g_gfx_ctx) != 1) { eglDestroySurface(g_gfx_dpy, g_gfx_surf); g_gfx_surf = 0; return 0; }
  ruu_step("gfx: up");
  // Pace swaps to the display's refresh: one vsync per swap. Set on every (re)bring-up because
  // the swap interval belongs to the EGL surface, which a recreate replaces.
  eglSwapInterval(g_gfx_dpy, g_gfx_vsync ? 1 : 0);
  ruu_egl_int w = 0, h = 0;
  eglQuerySurface(g_gfx_dpy, g_gfx_surf, RUU_EGL_WIDTH, &w);
  eglQuerySurface(g_gfx_dpy, g_gfx_surf, RUU_EGL_HEIGHT, &h);
  g_gfx_w = w; g_gfx_h = h;
  glViewport(0, 0, w, h);
  glDisable(RUU_GL_DITHER); // solid colors must not be dithered: pixel hashes must match across backends
  return 1;
}
int64_t ruu_gfx_ready(void) { return ruu_gfx_egl_up() ? 1 : 0; }
int64_t ruu_gfx_width(void) { return g_gfx_w; }
int64_t ruu_gfx_height(void) { return g_gfx_h; }
void ruu_gfx_clear(int64_t r, int64_t g, int64_t b) {
  if (!g_gfx_surf) return;
  ruu_gfx_bind_draw();
  glClearColor((float)r / 255.0f, (float)g / 255.0f, (float)b / 255.0f, 1.0f);
  glClear(RUU_GL_COLOR_BUFFER);
}
void ruu_gfx_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t r, int64_t g, int64_t b) {
  if (!g_gfx_surf || w <= 0 || h <= 0) return;
  ruu_gfx_bind_draw();
  glEnable(RUU_GL_SCISSOR);
  glScissor((int)x, (int)(g_gfx_h - y - h), (int)w, (int)h); // GL is bottom-up
  glClearColor((float)r / 255.0f, (float)g / 255.0f, (float)b / 255.0f, 1.0f);
  glClear(RUU_GL_COLOR_BUFFER);
  glDisable(RUU_GL_SCISSOR);
}
// A canvas the program drew to but never presented is a black screen with no
// clue (the zip-demo bug). Track drawing: any fb write sets the dirty flag,
// swap clears it. ruu_run calls ruu_gfx_auto_present after main returns, which
// presents once and says so loudly, so "drew but never presented" can never
// be silent again.
static int g_fb_dirty = 0;
void ruu_gfx_auto_present(void);
int64_t ruu_gfx_blit(int64_t x, int64_t y);
int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t dw, int64_t dh);
// First-frame diagnostics. A black screen has two very different causes -- no EGL surface at
// all, or a frame that reached the buffer and never reached the display -- and the device log
// has to tell them apart without another rebuild. One line per process, on the render thread.
static int g_gfx_diag_frame = 0;
static int g_gfx_diag_swap_n = 0;
static void ruu_gfx_diag_sample(const char* what, int n);
static void ruu_gfx_diag_first_frame(void) {
  if (g_gfx_diag_frame) return;
  g_gfx_diag_frame = 1;
  ruu_gfx_diag_sample("first frame", 0);
  unsigned char px[4 * 4 * 4];
  for (int i = 0; i < 64; i++) px[i] = 0;
  glReadPixels(0, 0, 4, 4, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, px);
  int nz = 0;
  unsigned sum = 0;
  for (int i = 0; i < 64; i++) { if (px[i]) nz++; sum = sum * 31u + (unsigned)px[i]; }
  char b[160];
  snprintf(b, sizeof b, "gfx first frame: %lldx%lld px4x4 nonblack=%d sum=%u", (long long)g_gfx_w, (long long)g_gfx_h, nz, sum);
  __android_log_write(4, "ruu", b);
}
// The same 4x4 sample of the buffer that is about to be presented, so the log says what was on
// screen at each swap. A frame that samples black explains a black screenshot without another
// rebuild; a frame that samples content and still photographs black points at presentation.
static void ruu_gfx_diag_sample(const char* what, int n) {
  unsigned char px[4 * 4 * 4];
  for (int i = 0; i < 64; i++) px[i] = 0;
  glReadPixels(0, 0, 4, 4, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, px);
  int nz = 0;
  unsigned sum = 0;
  for (int i = 0; i < 64; i++) { if (px[i]) nz++; sum = sum * 31u + (unsigned)px[i]; }
  char b[160];
  snprintf(b, sizeof b, "gfx %s%s%d: %lldx%lld px4x4 nonblack=%d sum=%u", what, n ? " #" : "", n, (long long)g_gfx_w, (long long)g_gfx_h, nz, sum);
  __android_log_write(4, "ruu", b);
}
int64_t ruu_gfx_swap(void) {
  // A program may present without ever calling ruu_gfx_ready (kit-demo calls only blit+swap):
  // bring EGL up here, so a first frame is never thrown away. Before this, swap returned 0,
  // the screen stayed black and the program kept running as if it were drawing.
  ruu_gfx_sync();
  if (!g_gfx_surf && !ruu_gfx_egl_up()) {
    static int warned = 0;
    if (!warned) { warned = 1; __android_log_write(4, "ruu", "gfx swap: no EGL surface (bring-up failed); nothing can be displayed"); }
    return 0;
  }
  ruu_gfx_resolve_present(); // no-op unless the resolve FBO is enabled
  ruu_gfx_diag_first_frame();
  // The first three swaps and then every two-hundredth: enough to see the frame that is
  // presented, without filling logcat on a demo that swaps for minutes.
  g_gfx_diag_swap_n += 1;
  if (g_gfx_diag_swap_n <= 3 || (g_gfx_diag_swap_n % 200) == 0) ruu_gfx_diag_sample("swap", g_gfx_diag_swap_n);
  int ok = eglSwapBuffers(g_gfx_dpy, g_gfx_surf) == 1 ? 1 : 0;
  {
    static int first = 0;
    if (!first) {
      first = 1;
      char b[128];
      snprintf(b, sizeof b, "gfx: first swap ok=%d glerr=%u", ok, (unsigned)glGetError());
      __android_log_write(4, "ruu", b);
    }
  }
  if (ok) { g_fb_dirty = 0; g_gfx_shown_gen = g_gfx_gen; }
  return ok;
}

// FNV-1a over the RGBA pixels: the same scene must hash the same on every backend.
char* ruu_gfx_hash(void) {
  // Ruu adopts the returned pointer and frees it at scope end: fresh allocation.
  char* out = (char*)malloc(24);
  if (!out) return 0;
  out[0] = '0'; out[1] = 0;
  if (!g_gfx_surf || g_gfx_w <= 0 || g_gfx_h <= 0) return out;
  size_t n = (size_t)g_gfx_w * (size_t)g_gfx_h * 4;
  unsigned char* buf = (unsigned char*)malloc(n);
  if (!buf) return out;
  ruu_gfx_bind_draw();
  glReadPixels(0, 0, (int)g_gfx_w, (int)g_gfx_h, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, buf);
  unsigned long long h = 1469598103934665603ULL;
  for (size_t i = 0; i < n; i++) { h ^= buf[i]; h *= 1099511628211ULL; }
  free(buf);
  snprintf(out, 24, "%016llx", h);
  return out;
}
// Cross-backend parity hash over the RGB of a surface region (top-left origin, top-down rows):
// h = (h * 131 + byte) mod 2^47, decimal string. The web canvas stdlib computes the identical
// value over the identical scene, so a scene can be proven pixel-identical across backends.
// Alpha is skipped: the window surface's alpha byte is compositor-dependent.
char* ruu_gfx_hash_rgb(int64_t x, int64_t y, int64_t w, int64_t h) {
  // Ruu adopts the returned pointer as the string and frees it at scope end,
  // so this MUST be a fresh allocation, never a static buffer.
  char* out = (char*)malloc(24);
  if (!out) return 0;
  out[0] = '0'; out[1] = 0;
  if (!g_gfx_surf || w <= 0 || h <= 0) return out;
  size_t rw = (size_t)w, rh = (size_t)h;
  unsigned char* buf = (unsigned char*)malloc(rw * rh * 4);
  if (!buf) return out;
  ruu_gfx_bind_draw();
  glReadPixels((int)x, (int)(g_gfx_h - y - h), (int)w, (int)h, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, buf);
  long long hh = 0;
  const long long M = 140737488355328LL; // 2^47
  for (size_t row = 0; row < rh; row++) {
    const unsigned char* p = buf + (rh - 1 - row) * rw * 4; // GL rows are bottom-up
    for (size_t i = 0; i < rw * 4; i += 4) {
      hh = (hh * 131 + p[i]) % M;
      hh = (hh * 131 + p[i + 1]) % M;
      hh = (hh * 131 + p[i + 2]) % M;
    }
  }
  free(buf);
  snprintf(out, 24, "%lld", hh);
  return out;
}
// The current GL error code, for diagnosing readback and draw failures on device.
int64_t ruu_gfx_gl_error(void) { return (int64_t)glGetError(); }
// Solid-color triangles in pixel coordinates (top-left origin): the vertex shader maps
// pixels to clip space, so paths and text can be tessellated later without a camera.
#define RUU_GL_VERTEX_SHADER 0x8B31
#define RUU_GL_FRAGMENT_SHADER 0x8B30
#define RUU_GL_COMPILE_STATUS 0x8B81
#define RUU_GL_LINK_STATUS 0x8B82
#define RUU_GL_TRIANGLES 0x0004
#define RUU_GL_FLOAT 0x1406
static unsigned int g_tri_prog = 0;
static int g_tri_bad = 0;
static int g_tri_loc_p = -1, g_tri_loc_res = -1, g_tri_loc_col = -1;
static unsigned int tri_shader(unsigned int type, const char* src, const char* tag) {
  unsigned int sh = glCreateShader(type);
  glShaderSource(sh, 1, &src, 0);
  glCompileShader(sh);
  int ok = 0;
  glGetShaderiv(sh, RUU_GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char log[512]; int n = 0;
    glGetShaderInfoLog(sh, sizeof log, &n, log);
    char buf[600]; snprintf(buf, sizeof buf, "%s shader: %s", tag, log);
    __android_log_write(6, "ruu", buf);
    glDeleteShader(sh);
    return 0;
  }
  return sh;
}
static int tri_prog_up(void) {
  if (g_tri_prog) return 1;
  if (g_tri_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 p; uniform vec2 res; void main(){ vec2 c = (p / res) * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "precision mediump float; uniform vec3 col; void main(){ gl_FragColor = vec4(col, 1.0); }", "fragment") : 0;
  if (!vs || !fs) { g_tri_bad = 1; return 0; }
  g_tri_prog = glCreateProgram();
  glAttachShader(g_tri_prog, vs);
  glAttachShader(g_tri_prog, fs);
  glLinkProgram(g_tri_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_tri_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "triangle program link failed"); g_tri_prog = 0; g_tri_bad = 1; return 0; }
  g_tri_loc_p = glGetAttribLocation(g_tri_prog, "p");
  g_tri_loc_res = glGetUniformLocation(g_tri_prog, "res");
  g_tri_loc_col = glGetUniformLocation(g_tri_prog, "col");
  if (g_tri_loc_p < 0 || g_tri_loc_res < 0 || g_tri_loc_col < 0) { g_tri_bad = 1; return 0; }
  return 1;
}
void ruu_gfx_triangle(int64_t x1, int64_t y1, int64_t x2, int64_t y2, int64_t x3, int64_t y3, int64_t r, int64_t g, int64_t b) {
  if (!g_gfx_surf || !tri_prog_up()) return;
  float v[6] = { (float)x1, (float)y1, (float)x2, (float)y2, (float)x3, (float)y3 };
  glUseProgram(g_tri_prog);
  glUniform2f(g_tri_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform3f(g_tri_loc_col, (float)r / 255.0f, (float)g / 255.0f, (float)b / 255.0f);
  glEnableVertexAttribArray((unsigned int)g_tri_loc_p);
  glVertexAttribPointer((unsigned int)g_tri_loc_p, 2, RUU_GL_FLOAT, 0, 0, v);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 3);
  glDisableVertexAttribArray((unsigned int)g_tri_loc_p);
}
// Software framebuffer: the Android twin of the wasm framebuffer seam (wasm::fb_*). A Ruu
// program draws into this RGBA buffer with plain extern "C" calls - the same drawing code
// runs on every backend, so the pixels, and any hash over them, are identical everywhere.
// Pixels are 0xRRGGBBAA in an int64, stored R,G,B,A per byte, rows top-down.
#define RUU_GL_TEXTURE_2D 0x0DE1
#define RUU_GL_TEXTURE_MIN_FILTER 0x2801
#define RUU_GL_TEXTURE_MAG_FILTER 0x2800
#define RUU_GL_TEXTURE_WRAP_S 0x2802
#define RUU_GL_TEXTURE_WRAP_T 0x2803
#define RUU_GL_NEAREST 0x2600
#define RUU_GL_CLAMP_TO_EDGE 0x812F
#define RUU_GL_UNPACK_ALIGNMENT 0x0CF5
static unsigned char* g_fb = 0;
static int64_t g_fb_w = 0, g_fb_h = 0;
int64_t ruu_gfx_fb_init(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return 0;
  free(g_fb);
  g_fb = (unsigned char*)malloc((size_t)w * (size_t)h * 4);
  if (!g_fb) { g_fb_w = 0; g_fb_h = 0; return 0; }
  g_fb_w = w; g_fb_h = h;
  return 1;
}
int64_t ruu_gfx_fb_width(void) { return g_fb_w; }
int64_t ruu_gfx_fb_height(void) { return g_fb_h; }
void ruu_gfx_fb_fill(int64_t v) {
  if (!g_fb) return;
  g_fb_dirty = 1;
  unsigned char r = (unsigned char)((v >> 24) & 255), g = (unsigned char)((v >> 16) & 255), b = (unsigned char)((v >> 8) & 255), a = (unsigned char)(v & 255);
  unsigned char* p = g_fb;
  size_t n = (size_t)g_fb_w * (size_t)g_fb_h;
  for (size_t i = 0; i < n; i++) { *p++ = r; *p++ = g; *p++ = b; *p++ = a; }
}
void ruu_gfx_fb_set(int64_t x, int64_t y, int64_t v) {
  if (!g_fb || x < 0 || y < 0 || x >= g_fb_w || y >= g_fb_h) return;
  g_fb_dirty = 1;
  unsigned char* p = g_fb + ((size_t)y * (size_t)g_fb_w + (size_t)x) * 4;
  p[0] = (unsigned char)((v >> 24) & 255); p[1] = (unsigned char)((v >> 16) & 255); p[2] = (unsigned char)((v >> 8) & 255); p[3] = (unsigned char)(v & 255);
}
void ruu_gfx_fb_blend_span(int64_t x, int64_t y, int64_t len, int64_t v) {
  if (!g_fb || len <= 0 || y < 0 || y >= g_fb_h) return;
  g_fb_dirty = 1;
  if (x < 0) { len += x; x = 0; }
  if (x + len > g_fb_w) len = g_fb_w - x;
  if (len <= 0) return;
  unsigned sa = (unsigned)(v & 255);
  if (sa == 0) return;
  unsigned sr = (unsigned)((v >> 24) & 255), sg = (unsigned)((v >> 16) & 255), sb = (unsigned)((v >> 8) & 255);
  unsigned char* p = g_fb + ((size_t)y * (size_t)g_fb_w + (size_t)x) * 4;
  if (sa >= 255) {
    for (int64_t i = 0; i < len; i++) { p[0] = (unsigned char)sr; p[1] = (unsigned char)sg; p[2] = (unsigned char)sb; p[3] = 255; p += 4; }
    return;
  }
  for (int64_t i = 0; i < len; i++) {
    p[0] = (unsigned char)((sr * sa + p[0] * (255 - sa) + 127) / 255);
    p[1] = (unsigned char)((sg * sa + p[1] * (255 - sa) + 127) / 255);
    p[2] = (unsigned char)((sb * sa + p[2] * (255 - sa) + 127) / 255);
    p[3] = 255;
    p += 4;
  }
}
// ruu_gfx_auto_present: called by ruu_run after main returns. If the program
// drew to the canvas but never presented, present once and say so loudly on
// logcat, so a black screen always comes with a reason.
void ruu_gfx_auto_present(void) {
  if (!g_fb_dirty || !g_gfx_surf || !g_fb) return;
  g_fb_dirty = 0;
  __android_log_write(4, "ruu", "warning: the program drew to the canvas but never presented; auto-presenting this frame. Call ruu_gfx_blit + ruu_gfx_swap at the end of every frame.");
  ruu_gfx_blit(0, 0);
  ruu_gfx_swap();
}
int64_t ruu_gfx_fb_get(int64_t x, int64_t y) {
  if (!g_fb || x < 0 || y < 0 || x >= g_fb_w || y >= g_fb_h) return 0;
  const unsigned char* p = g_fb + ((size_t)y * (size_t)g_fb_w + (size_t)x) * 4;
  return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | (int64_t)p[3];
}
// Row blend for img::blit: the single implementation lives in fbrow/blend_row.h, which the host
// framebuffer seam (fb/shim_env.c) includes too.
${FB_BLEND_ROW_SRC}
void ruu_gfx_fb_blend_row(int64_t x, int64_t y, int64_t len, const unsigned char* src) {
  if (ruu_fb_blend_row_impl(g_fb, g_fb_w, g_fb_h, x, y, len, src)) g_fb_dirty = 1;
}
void ruu_gfx_fb_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t v) {
  if (!g_fb || w <= 0 || h <= 0) return;
  g_fb_dirty = 1;
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > g_fb_w) w = g_fb_w - x;
  if (y + h > g_fb_h) h = g_fb_h - y;
  if (w <= 0 || h <= 0) return;
  unsigned char r = (unsigned char)((v >> 24) & 255), g = (unsigned char)((v >> 16) & 255), b = (unsigned char)((v >> 8) & 255), a = (unsigned char)(v & 255);
  for (int64_t row = y; row < y + h; row++) {
    unsigned char* p = g_fb + ((size_t)row * (size_t)g_fb_w + (size_t)x) * 4;
    for (int64_t i = 0; i < w; i++) { *p++ = r; *p++ = g; *p++ = b; *p++ = a; }
  }
}
// Uploads the framebuffer as a NEAREST texture and draws it 1:1 with its top-left corner at
// pixel (x, y). Exact pixels: no filtering, no blending, no dither (disabled at EGL setup).
static unsigned int g_blit_prog = 0;
static int g_blit_bad = 0;
static int g_blit_loc_c = -1, g_blit_loc_res = -1, g_blit_loc_rect = -1, g_blit_loc_tex = -1;
static int blit_prog_up(void) {
  if (g_blit_prog) return 1;
  if (g_blit_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 c; uniform vec2 res; uniform vec4 rect; varying vec2 t; void main(){ vec2 px = rect.xy + c * rect.zw; gl_Position = vec4(px.x / res.x * 2.0 - 1.0, 1.0 - px.y / res.y * 2.0, 0.0, 1.0); t = c; }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "precision mediump float; varying vec2 t; uniform sampler2D tex; void main(){ gl_FragColor = texture2D(tex, t); }", "fragment") : 0;
  if (!vs || !fs) { g_blit_bad = 1; return 0; }
  g_blit_prog = glCreateProgram();
  glAttachShader(g_blit_prog, vs);
  glAttachShader(g_blit_prog, fs);
  glLinkProgram(g_blit_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_blit_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "blit program link failed"); g_blit_prog = 0; g_blit_bad = 1; return 0; }
  g_blit_loc_c = glGetAttribLocation(g_blit_prog, "c");
  g_blit_loc_res = glGetUniformLocation(g_blit_prog, "res");
  g_blit_loc_rect = glGetUniformLocation(g_blit_prog, "rect");
  g_blit_loc_tex = glGetUniformLocation(g_blit_prog, "tex");
  if (g_blit_loc_c < 0 || g_blit_loc_res < 0 || g_blit_loc_rect < 0 || g_blit_loc_tex < 0) { g_blit_bad = 1; return 0; }
  return 1;
}
// ruu_gfx_blit_rect draws the CPU canvas into an arbitrary destination rect on the surface,
// so a program with a fixed logical canvas (360x640 in kit-demo) fills a 1080x2400 phone
// screen instead of covering a corner of it. The texture filter is NEAREST, so an integer
// upscale is pixel-exact: every source pixel becomes an SxS block, no blurring, no resampling
// of glyph edges. ruu_gfx_blit(x, y) is the 1:1 case (dest size = canvas size).
int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t dw, int64_t dh) {
  ruu_gfx_sync();
  if (!g_gfx_surf && !ruu_gfx_egl_up()) return 0; // same lazy bring-up as swap
  g_blit_last_ok = 1; g_blit_last_x = x; g_blit_last_y = y; g_blit_last_w = dw; g_blit_last_h = dh;
  if (!g_fb || g_fb_w <= 0 || g_fb_h <= 0) return 0;
  if (dw <= 0 || dh <= 0) return 0;
  if (!blit_prog_up()) return 0;
  ruu_gfx_bind_draw();
  if (!g_fb_tex) glGenTextures(1, &g_fb_tex);
  if (!g_fb_tex) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, g_fb_tex);
  glPixelStorei(RUU_GL_UNPACK_ALIGNMENT, 1);
  // The texture store is allocated once per canvas size, not once per frame: re-specifying the
  // whole image every blit made the driver free and allocate a texture store 60 times a second,
  // which showed up on the phone as a stalling blit. Only the pixels change between frames.
  if (g_fb_tex_w != g_fb_w || g_fb_tex_h != g_fb_h) {
    glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_fb_w, (int)g_fb_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, 0);
    g_fb_tex_w = g_fb_w;
    g_fb_tex_h = g_fb_h;
  }
  glTexSubImage2D(RUU_GL_TEXTURE_2D, 0, 0, 0, (int)g_fb_w, (int)g_fb_h, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, g_fb);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glUseProgram(g_blit_prog);
  glUniform2f(g_blit_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_blit_loc_rect, (float)x, (float)y, (float)dw, (float)dh);
  glUniform1i(g_blit_loc_tex, 0);
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_blit_loc_c);
  glVertexAttribPointer((unsigned int)g_blit_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_blit_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}
int64_t ruu_gfx_blit(int64_t x, int64_t y) { return ruu_gfx_blit_rect(x, y, g_fb_w, g_fb_h); }
void ruu_gfx_sleep(int64_t ms) {
  // A program that paints only when something changes would show a blank or stale screen after
  // the app is left and reopened: the new window has no picture. Every program that waits calls
  // sleep, so repaint the last blitted canvas here once per surface change, on the render thread.
  ruu_gfx_sync();
  if (g_blit_last_ok && g_gfx_gen != g_gfx_shown_gen && (g_gfx_win || g_gfx_surf) && ruu_gfx_egl_up()) {
    if (ruu_gfx_blit_rect(g_blit_last_x, g_blit_last_y, g_blit_last_w, g_blit_last_h)) ruu_gfx_swap();
    else g_gfx_shown_gen = g_gfx_gen;
  }
  if (ms <= 0) return;
  struct timespec ts; ts.tv_sec = ms / 1000; ts.tv_nsec = (ms % 1000) * 1000000L;
  nanosleep(&ts, 0);
}
// ---- Stage 4: batched triangles, gradient/texture shaders, FBO blur ----
// Tessellated Ruu paths are pushed as fixed-point (1/256 px) triangles and drawn
// in one glDrawArrays. Blending matches the CPU blend (src, 1-src alpha) to
// within the GL's rounding (+-1 LSB vs the integer (x+127)/255; not byte-exact).
//
// Device lessons (first phone run): fragment shaders are mediump on GLES2 by
// default and fp16 overflows at 65504, so ALL gradient math runs on normalized
// [0,1] coordinates (pixel-space dot products produced Inf/NaN -> flat colors).
// Textures use per-vertex UVs; screen-space sampling broke as soon as the
// surface was not 512 px wide.
#define RUU_GL_BLEND 0x0BE2
#define RUU_GL_SCISSOR_TEST 0x0C11
#define RUU_GL_SRC_ALPHA 0x0302
#define RUU_GL_ONE_MINUS_SRC_ALPHA 0x0303
#define RUU_GL_FRAMEBUFFER 0x8D40
#define RUU_GL_COLOR_ATTACHMENT0 0x8CE0
#define RUU_GL_FRAMEBUFFER_COMPLETE 0x8CD5
#define RUU_GL_LINEAR 0x2601
void glBlendFunc(unsigned int, unsigned int);
void glGenFramebuffers(int, unsigned int*);
void glBindFramebuffer(unsigned int, unsigned int);
void glFramebufferTexture2D(unsigned int, unsigned int, unsigned int, unsigned int, int);
unsigned int glCheckFramebufferStatus(unsigned int);
void glDeleteFramebuffers(int, const unsigned int*);
void glDeleteTextures(int, const unsigned int*);
void glCopyTexSubImage2D(unsigned int, int, int, int, int, int, int, int);
void glUniform1f(int, float);

static float* g_bt = 0;           // batched triangles: 4 floats per vertex (x, y, u, v)
static int64_t g_bt_n = 0, g_bt_cap = 0;  // g_bt_n in floats

void ruu_gfx_tris_clear(void) { g_bt_n = 0; }
int64_t ruu_gfx_tris_count(void) { return g_bt_n / 12; }
static void tris_grow(int64_t need) {
  if (g_bt_n + need > g_bt_cap) {
    int64_t nc = g_bt_cap ? g_bt_cap * 2 : 8192;
    while (nc < g_bt_n + need) nc *= 2;
    float* nb = (float*)realloc(g_bt, (size_t)nc * sizeof(float));
    if (!nb) return;
    g_bt = nb; g_bt_cap = nc;
  }
}
void ruu_gfx_tris_add(int64_t x1, int64_t y1, int64_t x2, int64_t y2, int64_t x3, int64_t y3) {
  tris_grow(12);
  if (!g_bt) return;
  float* p = g_bt + g_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = 0.0f; p[3] = 0.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = 0.0f; p[7] = 0.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = 0.0f; p[11] = 0.0f;
  g_bt_n += 12;
}
// UVs are fixed-point too: 256 = 1.0.
void ruu_gfx_tris_add_uv(int64_t x1, int64_t y1, int64_t u1, int64_t v1, int64_t x2, int64_t y2, int64_t u2, int64_t v2, int64_t x3, int64_t y3, int64_t u3, int64_t v3) {
  tris_grow(12);
  if (!g_bt) return;
  float* p = g_bt + g_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)u1 / 256.0f; p[3] = (float)v1 / 256.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = (float)u2 / 256.0f; p[7] = (float)v2 / 256.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = (float)u3 / 256.0f; p[11] = (float)v3 / 256.0f;
  g_bt_n += 12;
}

// Fill style: 0 solid, 1 linear gradient, 2 radial gradient, 3 texture.
static int g_style = 0;
static float g_gp[4];             // pixel space: linear x0,y0,x1,y1; radial cx,cy,r,unused
static float g_gc0[4], g_gc1[4];
static unsigned int g_style_tex = 0;
// A named image texture (ruu_gfx_img_commit id) chosen with ruu_gfx_tex_bind: tris_draw samples it
// instead of the atlas staged by tex_upload. 0 = none. tex_upload clears it.
static unsigned int g_tex_ovr = 0;

static void unpack_rgba(int64_t v, float* out) {
  out[0] = (float)((v >> 24) & 255) / 255.0f;
  out[1] = (float)((v >> 16) & 255) / 255.0f;
  out[2] = (float)((v >> 8) & 255) / 255.0f;
  out[3] = (float)(v & 255) / 255.0f;
}
void ruu_gfx_fill_solid(void) { g_style = 0; }
void ruu_gfx_grad_linear(int64_t x0, int64_t y0, int64_t x1, int64_t y1, int64_t c0, int64_t c1) {
  g_style = 1;
  g_gp[0] = (float)x0 / 256.0f; g_gp[1] = (float)y0 / 256.0f;
  g_gp[2] = (float)x1 / 256.0f; g_gp[3] = (float)y1 / 256.0f;
  unpack_rgba(c0, g_gc0); unpack_rgba(c1, g_gc1);
}
void ruu_gfx_grad_radial(int64_t cx, int64_t cy, int64_t r, int64_t c0, int64_t c1) {
  g_style = 2;
  g_gp[0] = (float)cx / 256.0f; g_gp[1] = (float)cy / 256.0f;
  g_gp[2] = (float)r / 256.0f; g_gp[3] = 0.0f;
  unpack_rgba(c0, g_gc0); unpack_rgba(c1, g_gc1);
}

// Generic batch program: per-vertex pixel position + uv. All varying math in
// normalized [0,1] coordinates so mediump fragment shaders cannot overflow.
static unsigned int g_batch_prog = 0;
static int g_batch_bad = 0;
static int g_batch_loc_p = -1, g_batch_loc_uv = -1, g_batch_loc_res = -1, g_batch_loc_mode = -1,
           g_batch_loc_col = -1, g_batch_loc_gp = -1, g_batch_loc_c0 = -1, g_batch_loc_c1 = -1,
           g_batch_loc_tex = -1, g_batch_loc_aspect = -1;
static int batch_prog_up(void) {
  if (g_batch_prog) return 1;
  if (g_batch_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 p; attribute vec2 uv; uniform vec2 res; varying vec2 vnv; varying vec2 vuv;"
    "void main(){ vec2 c = (p / res) * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); vnv = p / res; vuv = uv; }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vnv; varying vec2 vuv; uniform int mode; uniform vec4 col; uniform vec4 gp; uniform vec4 gc0; uniform vec4 gc1; uniform sampler2D tex; uniform float aspect;"
    "void main(){"
    "  if (mode == 0) { gl_FragColor = col; }"
    "  else if (mode == 3) { gl_FragColor = texture2D(tex, vuv) * col; }"
    "  else if (mode == 4) { vec4 t4 = texture2D(tex, vuv); gl_FragColor = vec4(col.r, col.g, col.b, col.a * t4.a); }"
    "  else {"
    "    float t;"
    "    if (mode == 1) { vec2 d = gp.zw - gp.xy; float l2 = dot(d, d); t = l2 > 0.0 ? clamp(dot(vnv - gp.xy, d) / l2, 0.0, 1.0) : 0.0; }"
    "    else { vec2 dd = (vnv - gp.xy) * vec2(aspect, 1.0); t = gp.z > 0.0 ? clamp(length(dd) / gp.z, 0.0, 1.0) : 0.0; }"
    "    gl_FragColor = mix(gc0, gc1, t);"
    "  }"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_batch_bad = 1; return 0; }
  g_batch_prog = glCreateProgram();
  glAttachShader(g_batch_prog, vs);
  glAttachShader(g_batch_prog, fs);
  glLinkProgram(g_batch_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_batch_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "batch program link failed"); g_batch_prog = 0; g_batch_bad = 1; return 0; }
  g_batch_loc_p = glGetAttribLocation(g_batch_prog, "p");
  g_batch_loc_uv = glGetAttribLocation(g_batch_prog, "uv");
  g_batch_loc_res = glGetUniformLocation(g_batch_prog, "res");
  g_batch_loc_mode = glGetUniformLocation(g_batch_prog, "mode");
  g_batch_loc_col = glGetUniformLocation(g_batch_prog, "col");
  g_batch_loc_gp = glGetUniformLocation(g_batch_prog, "gp");
  g_batch_loc_c0 = glGetUniformLocation(g_batch_prog, "gc0");
  g_batch_loc_c1 = glGetUniformLocation(g_batch_prog, "gc1");
  g_batch_loc_tex = glGetUniformLocation(g_batch_prog, "tex");
  g_batch_loc_aspect = glGetUniformLocation(g_batch_prog, "aspect");
  if (g_batch_loc_p < 0 || g_batch_loc_res < 0 || g_batch_loc_mode < 0) { g_batch_bad = 1; return 0; }
  return 1;
}

// Draw the batch with the current fill style. color is 0xRRGGBBAA.
int64_t ruu_gfx_tris_draw(int64_t color) {
  if (!g_gfx_surf || g_bt_n < 12 || !batch_prog_up()) return 0;
  ruu_gfx_bind_draw();
  float col[4]; unpack_rgba(color, col);
  glUseProgram(g_batch_prog);
  glUniform2f(g_batch_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_batch_loc_mode, (g_style == 3 || g_style == 4) ? ((g_tex_ovr || g_style_tex) ? g_style : 0) : g_style);
  glUniform4f(g_batch_loc_col, col[0], col[1], col[2], col[3]);
  // gradient geometry, normalized to [0,1] (aspect-corrected for radial)
  float aw = g_gfx_w > 0 ? (float)g_gfx_w : 1.0f, ah = g_gfx_h > 0 ? (float)g_gfx_h : 1.0f;
  glUniform4f(g_batch_loc_gp, g_gp[0] / aw, g_gp[1] / ah, g_gp[2] / aw, g_gp[3] / ah);
  glUniform4f(g_batch_loc_c0, g_gc0[0], g_gc0[1], g_gc0[2], g_gc0[3]);
  glUniform4f(g_batch_loc_c1, g_gc1[0], g_gc1[1], g_gc1[2], g_gc1[3]);
  glUniform1f(g_batch_loc_aspect, aw / ah);
  if ((g_style == 3 || g_style == 4) && (g_tex_ovr || g_style_tex)) {
    glBindTexture(RUU_GL_TEXTURE_2D, g_tex_ovr ? g_tex_ovr : g_style_tex);
    glUniform1i(g_batch_loc_tex, 0);
  }
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glEnableVertexAttribArray((unsigned int)g_batch_loc_p);
  glVertexAttribPointer((unsigned int)g_batch_loc_p, 2, RUU_GL_FLOAT, 0, 16, g_bt);
  if (g_batch_loc_uv >= 0) {
    glEnableVertexAttribArray((unsigned int)g_batch_loc_uv);
    glVertexAttribPointer((unsigned int)g_batch_loc_uv, 2, RUU_GL_FLOAT, 0, 16, g_bt + 2);
  }
  glDrawArrays(RUU_GL_TRIANGLES, 0, (int)g_bt_n / 4);
  glDisableVertexAttribArray((unsigned int)g_batch_loc_p);
  if (g_batch_loc_uv >= 0) glDisableVertexAttribArray((unsigned int)g_batch_loc_uv);
  glDisable(RUU_GL_BLEND);
  if (g_style == 3 || g_style == 4) glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// Texture staging: a second software buffer the Ruu side paints pixel by pixel,
// uploaded on demand. NEAREST + CLAMP, matching the blit path's exact-pixels rule.
static unsigned char* g_tx = 0;
static int64_t g_tx_w = 0, g_tx_h = 0;
int64_t ruu_gfx_tex_init(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) return 0;
  free(g_tx);
  g_tx = (unsigned char*)malloc((size_t)w * (size_t)h * 4);
  if (!g_tx) { g_tx_w = 0; g_tx_h = 0; return 0; }
  memset(g_tx, 0, (size_t)w * (size_t)h * 4);
  g_tx_w = w; g_tx_h = h;
  return 1;
}
void ruu_gfx_style_tint(void) { g_style = 4; }
void ruu_gfx_tex_set(int64_t x, int64_t y, int64_t v) {
  if (!g_tx || x < 0 || y < 0 || x >= g_tx_w || y >= g_tx_h) return;
  unsigned char* p = g_tx + ((size_t)y * (size_t)g_tx_w + (size_t)x) * 4;
  p[0] = (unsigned char)((v >> 24) & 255); p[1] = (unsigned char)((v >> 16) & 255);
  p[2] = (unsigned char)((v >> 8) & 255); p[3] = (unsigned char)(v & 255);
}
// Draw the next tris_draw batches from a named image texture (an id from ruu_gfx_img_commit),
// with the draw colour as a tint (texel * colour, white = unchanged). 0 drops the binding.
void ruu_gfx_tex_bind(int64_t id) {
  g_tex_ovr = (unsigned int)id;
  g_style = id > 0 ? 3 : 0;
}
int64_t ruu_gfx_tex_upload(void) {
  g_tex_ovr = 0;
  if (!g_tx || g_tx_w <= 0) return 0;
  if (!g_style_tex) glGenTextures(1, &g_style_tex);
  if (!g_style_tex) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, g_style_tex);
  glPixelStorei(RUU_GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_tx_w, (int)g_tx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, g_tx);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  g_style = 3;
  return (int64_t)g_style_tex;
}

// ---- Named image textures (comp::Img handles): stage pixels into g_tx,
// commit to a FRESH texture id, draw axis-aligned. The draw shader reproduces
// the CPU blit's corner-aligned bilinear mapping (comp::blit_img_scaled:
// dst corner px maps to src corner texel) with 4 NEAREST fetches, so the GPU
// image matches the CPU reference texel-for-texel (up to blend rounding).
int64_t ruu_gfx_img_begin(int64_t w, int64_t h) { return ruu_gfx_tex_init(w, h); }
void ruu_gfx_img_set(int64_t x, int64_t y, int64_t v) { ruu_gfx_tex_set(x, y, v); }
int64_t ruu_gfx_img_commit(void) {
  if (!g_tx || g_tx_w <= 0) return 0;
  unsigned int t = 0;
  glGenTextures(1, &t);
  if (!t) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, t);
  glPixelStorei(RUU_GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_tx_w, (int)g_tx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, g_tx);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return (int64_t)t;
}
void ruu_gfx_img_free(int64_t id) { unsigned int t = (unsigned int)id; if (t) glDeleteTextures(1, &t); }

// Compiles and links a program from a vertex and a fragment source; 0 on any failure (logged).
static unsigned int prog_up(const char* vsrc, const char* vtag, const char* fsrc, const char* ftag) {
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER, vsrc, vtag);
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER, fsrc, ftag) : 0;
  if (!vs || !fs) return 0;
  unsigned int pr = glCreateProgram();
  glAttachShader(pr, vs);
  glAttachShader(pr, fs);
  glLinkProgram(pr);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(pr, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "program link failed"); return 0; }
  return pr;
}
static unsigned int g_img_prog = 0;
static int g_img_bad = 0;
static int g_img_loc_c = -1, g_img_loc_res = -1, g_img_loc_rect = -1, g_img_loc_imgwh = -1, g_img_loc_dstwh = -1, g_img_loc_tex = -1;
static int img_prog_up(void) {
  if (g_img_bad) return 0;
  if (g_img_prog) return 1;
  g_img_prog = prog_up(
    "attribute vec2 c; uniform vec2 res; uniform vec4 rect; varying vec2 vrel;"
    "void main(){ vec2 px = rect.xy + c * rect.zw; gl_Position = vec4(px.x / res.x * 2.0 - 1.0, 1.0 - px.y / res.y * 2.0, 0.0, 1.0); vrel = c * rect.zw; }", "vertex",
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vrel; uniform sampler2D tex; uniform vec2 imgwh; uniform vec2 dstwh;"
    "void main(){"
    // Pixel-center relative coord, then the CPU's corner-aligned mapping:
    // dst pixel i samples src at i * (imgwh - 1) / (dstwh - 1).
    "  vec2 rel = vrel - 0.5;"
    "  vec2 denom = max(dstwh - vec2(1.0, 1.0), vec2(1.0, 1.0));"
    "  vec2 f = rel * (imgwh - vec2(1.0, 1.0)) / denom;"
    "  f = clamp(f, vec2(0.0, 0.0), imgwh - vec2(1.0, 1.0));"
    "  vec2 i0 = floor(f);"
    "  vec2 fr = f - i0;"
    "  vec2 i1 = min(i0 + vec2(1.0, 1.0), imgwh - vec2(1.0, 1.0));"
    "  vec4 c00 = texture2D(tex, (i0 + 0.5) / imgwh);"
    "  vec4 c10 = texture2D(tex, vec2((i1.x + 0.5) / imgwh.x, (i0.y + 0.5) / imgwh.y));"
    "  vec4 c01 = texture2D(tex, vec2((i0.x + 0.5) / imgwh.x, (i1.y + 0.5) / imgwh.y));"
    "  vec4 c11 = texture2D(tex, (i1 + 0.5) / imgwh);"
    "  gl_FragColor = mix(mix(c00, c10, fr.x), mix(c01, c11, fr.x), fr.y);"
    "}", "fragment");
  if (!g_img_prog) { g_img_bad = 1; return 0; }
  g_img_loc_c = glGetAttribLocation(g_img_prog, "c");
  g_img_loc_res = glGetUniformLocation(g_img_prog, "res");
  g_img_loc_rect = glGetUniformLocation(g_img_prog, "rect");
  g_img_loc_imgwh = glGetUniformLocation(g_img_prog, "imgwh");
  g_img_loc_dstwh = glGetUniformLocation(g_img_prog, "dstwh");
  g_img_loc_tex = glGetUniformLocation(g_img_prog, "tex");
  if (g_img_loc_c < 0 || g_img_loc_res < 0 || g_img_loc_rect < 0 || g_img_loc_imgwh < 0 || g_img_loc_dstwh < 0 || g_img_loc_tex < 0) { g_img_bad = 1; return 0; }
  return 1;
}
int64_t ruu_gfx_img_draw(int64_t id, int64_t iw, int64_t ih, int64_t dx, int64_t dy, int64_t dw, int64_t dh) {
  if (!g_gfx_surf || id <= 0 || iw <= 0 || ih <= 0 || dw <= 0 || dh <= 0) return 0;
  if (!img_prog_up()) return 0;
  ruu_gfx_bind_draw();
  glUseProgram(g_img_prog);
  glUniform2f(g_img_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_img_loc_rect, (float)dx, (float)dy, (float)dw, (float)dh);
  glUniform2f(g_img_loc_imgwh, (float)iw, (float)ih);
  glUniform2f(g_img_loc_dstwh, (float)dw, (float)dh);
  glUniform1i(g_img_loc_tex, 0);
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glBindTexture(RUU_GL_TEXTURE_2D, (unsigned int)id);
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_img_loc_c);
  glVertexAttribPointer((unsigned int)g_img_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_img_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// FBO-backed separable blur of an on-screen region: copy the region into FBO A,
// blur A->B horizontal, B->A vertical, draw A back where it came from. Fixed
// 5-tap gaussian; radius scales the tap spread. Returns 1 on success.
static unsigned int g_fbo[2] = { 0, 0 };
static unsigned int g_fbo_tex[2] = { 0, 0 };
static int64_t g_fbo_w = 0, g_fbo_h = 0;
static unsigned int g_blur_prog = 0;
static int g_blur_bad = 0;
static int g_blur_loc_c = -1, g_blur_loc_texel = -1, g_blur_loc_tex = -1, g_blur_loc_dir = -1, g_blur_loc_spread = -1;
static int blur_prog_up(void) {
  if (g_blur_prog) return 1;
  if (g_blur_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 c; varying vec2 t; void main(){ gl_Position = vec4(c.x * 2.0 - 1.0, c.y * 2.0 - 1.0, 0.0, 1.0); t = c; }", "vertex");
  // 9-tap gaussian: spacing = radius/4, sigma = radius/3. The weights are
  // radius-independent (i*spacing/sigma = i*0.75), so they are literals here.
  // The old 5-tap kernel spaced taps at 1.38/3.23 * radius/3, which at device
  // radii (>20px) undersampled the curve and ghosted hard silhouettes.
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 t; uniform sampler2D tex; uniform vec2 texel; uniform vec2 dir; uniform float spread;"
    "void main(){"
    "  vec2 s = dir * texel * spread;"
    "  vec4 acc = texture2D(tex, t) * 0.2993720;"
    "  acc += (texture2D(tex, t + s) + texture2D(tex, t - s)) * 0.2259780;"
    "  acc += (texture2D(tex, t + s * 2.0) + texture2D(tex, t - s * 2.0)) * 0.0971920;"
    "  acc += (texture2D(tex, t + s * 3.0) + texture2D(tex, t - s * 3.0)) * 0.0238180;"
    "  acc += (texture2D(tex, t + s * 4.0) + texture2D(tex, t - s * 4.0)) * 0.0033260;"
    "  gl_FragColor = acc;"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_blur_bad = 1; return 0; }
  g_blur_prog = glCreateProgram();
  glAttachShader(g_blur_prog, vs);
  glAttachShader(g_blur_prog, fs);
  glLinkProgram(g_blur_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_blur_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "blur program link failed"); g_blur_prog = 0; g_blur_bad = 1; return 0; }
  g_blur_loc_c = glGetAttribLocation(g_blur_prog, "c");
  g_blur_loc_tex = glGetUniformLocation(g_blur_prog, "tex");
  g_blur_loc_texel = glGetUniformLocation(g_blur_prog, "texel");
  g_blur_loc_dir = glGetUniformLocation(g_blur_prog, "dir");
  g_blur_loc_spread = glGetUniformLocation(g_blur_prog, "spread");
  if (g_blur_loc_c < 0 || g_blur_loc_tex < 0 || g_blur_loc_texel < 0 || g_blur_loc_dir < 0 || g_blur_loc_spread < 0) { g_blur_bad = 1; return 0; }
  return 1;
}
static int fbo_up(int64_t w, int64_t h) {
  if (g_fbo[0] && g_fbo_w == w && g_fbo_h == h) return 1;
  if (g_fbo[0]) { glDeleteFramebuffers(2, g_fbo); glDeleteTextures(2, g_fbo_tex); g_fbo[0] = 0; g_fbo[1] = 0; g_fbo_tex[0] = 0; g_fbo_tex[1] = 0; }
  glGenTextures(2, g_fbo_tex);
  glGenFramebuffers(2, g_fbo);
  if (!g_fbo[0] || !g_fbo[1] || !g_fbo_tex[0] || !g_fbo_tex[1]) return 0;
  for (int i = 0; i < 2; i++) {
    glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[i]);
    glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)w, (int)h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, 0);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_LINEAR);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_LINEAR);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
    glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_fbo[i]);
    glFramebufferTexture2D(RUU_GL_FRAMEBUFFER, RUU_GL_COLOR_ATTACHMENT0, RUU_GL_TEXTURE_2D, g_fbo_tex[i], 0);
    if (glCheckFramebufferStatus(RUU_GL_FRAMEBUFFER) != RUU_GL_FRAMEBUFFER_COMPLETE) { glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0); return 0; }
  }
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  g_fbo_w = w; g_fbo_h = h;
  return 1;
}
// forward decls: the flip-copy program is defined below (it reuses tri_shader)
static unsigned int g_copy_prog;
static int g_copy_loc_c, g_copy_loc_res, g_copy_loc_rect, g_copy_loc_tex;
static int copy_prog_up(void);
int64_t ruu_gfx_blur(int64_t x, int64_t y, int64_t w, int64_t h, int64_t radius) {
  if (!g_gfx_surf || w <= 0 || h <= 0 || radius <= 0) return 0;
  // Clamp to the surface (same as the host shim): glCopyTexSubImage2D pixels
  // outside the framebuffer are undefined. Callers should keep blur regions
  // in-canvas; the CPU reference reads 0 beyond the canvas instead of this
  // edge clamp, so edge-crossing regions are approximate by design.
  if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
  if (x + w > g_gfx_w) w = g_gfx_w - x; if (y + h > g_gfx_h) h = g_gfx_h - y;
  if (w <= 0 || h <= 0) return 0;
  if (!blur_prog_up() || !fbo_up(w, h)) return 0;
  ruu_gfx_bind_draw(); // the copy below reads from the draw target (default FB, or the resolve FBO)
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  // region -> fbo A (read from the draw framebuffer while it is still bound)
  glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[0]);
  glCopyTexSubImage2D(RUU_GL_TEXTURE_2D, 0, 0, 0, (int)x, (int)(g_gfx_h - y - h), (int)w, (int)h);
  glUseProgram(g_blur_prog);
  glUniform2f(g_blur_loc_texel, 1.0f / (float)w, 1.0f / (float)h);
  glUniform1f(g_blur_loc_spread, (float)radius / 4.0f);
  glUniform1i(g_blur_loc_tex, 0);
  glEnableVertexAttribArray((unsigned int)g_blur_loc_c);
  glVertexAttribPointer((unsigned int)g_blur_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glViewport(0, 0, (int)w, (int)h);
  glDisable(RUU_GL_SCISSOR_TEST); // offscreen passes are region-sized; the
  // copy-back's bind_draw re-applies the surface clip
  for (int pass = 0; pass < 2; pass++) {
    int src = pass, dst = 1 - pass;
    glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_fbo[dst]);
    glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[src]);
    if (pass == 0) { glUniform2f(g_blur_loc_dir, 1.0f, 0.0f); } else { glUniform2f(g_blur_loc_dir, 0.0f, 1.0f); }
    glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  }
  glDisableVertexAttribArray((unsigned int)g_blur_loc_c);
  ruu_gfx_bind_draw(); // copy-back lands in the draw target (default FB, or the resolve FBO)
  glViewport(0, 0, (int)g_gfx_w, (int)g_gfx_h);
  // draw fbo A back over the region, 1:1, through the flip-copy program (the
  // FBO texture is bottom-up relative to the screen region)
  if (!copy_prog_up()) return 0;
  glUseProgram(g_copy_prog);
  glUniform2f(g_copy_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_copy_loc_rect, (float)x, (float)y, (float)w, (float)h);
  glUniform1i(g_copy_loc_tex, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[0]);
  float quad2[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_copy_loc_c);
  glVertexAttribPointer((unsigned int)g_copy_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad2);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_copy_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// 1:1 texture copy into a screen rect, flipping vertically (FBO textures are
// bottom-up; the fb blit texture is top-down, so the blit program cannot be
// reused for FBO results).
static unsigned int g_copy_prog = 0;
static int g_copy_bad = 0;
static int g_copy_loc_c = -1, g_copy_loc_res = -1, g_copy_loc_rect = -1, g_copy_loc_tex = -1;
static int copy_prog_up(void) {
  if (g_copy_prog) return 1;
  if (g_copy_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 c; uniform vec2 res; uniform vec4 rect; varying vec2 t; void main(){ vec2 px = rect.xy + c * rect.zw; gl_Position = vec4(px.x / res.x * 2.0 - 1.0, 1.0 - px.y / res.y * 2.0, 0.0, 1.0); t = vec2(c.x, 1.0 - c.y); }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "precision mediump float; varying vec2 t; uniform sampler2D tex; void main(){ gl_FragColor = texture2D(tex, t); }", "fragment") : 0;
  if (!vs || !fs) { g_copy_bad = 1; return 0; }
  g_copy_prog = glCreateProgram();
  glAttachShader(g_copy_prog, vs);
  glAttachShader(g_copy_prog, fs);
  glLinkProgram(g_copy_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_copy_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "copy program link failed"); g_copy_prog = 0; g_copy_bad = 1; return 0; }
  g_copy_loc_c = glGetAttribLocation(g_copy_prog, "c");
  g_copy_loc_res = glGetUniformLocation(g_copy_prog, "res");
  g_copy_loc_rect = glGetUniformLocation(g_copy_prog, "rect");
  g_copy_loc_tex = glGetUniformLocation(g_copy_prog, "tex");
  if (g_copy_loc_c < 0 || g_copy_loc_res < 0 || g_copy_loc_rect < 0 || g_copy_loc_tex < 0) { g_copy_bad = 1; return 0; }
  return 1;
}

// ---- Resolve FBO (opt-in via ruu_gfx_set_resolve): render the whole scene
// into a single-sampled offscreen texture and present it to the window surface
// at swap. WHY: GLES2 leaves glReadPixels/glCopyTexSubImage2D from a
// MULTISAMPLED default framebuffer implementation-defined - on the Android 16
// test phone glReadPixels from the msaa=1 surface returns all zeros with no GL
// error (and reads after eglSwapBuffers are undefined anyway). With resolve on,
// every draw lands in g_rfbo, readbacks hit g_rfbo (spec-defined, single
// sample, survives swap), and swap draws the texture fullscreen.
// Tradeoff: the scene no longer gets MSAA smoothing (the FBO has one sample),
// so this is the correctness fallback for proof/metrics runs, not the AA path.
static int g_want_resolve = 0;
static unsigned int g_rfbo = 0, g_rfbo_tex = 0;
static int64_t g_rfbo_w = 0, g_rfbo_h = 0;
void ruu_gfx_set_resolve(int64_t v) { g_want_resolve = v ? 1 : 0; }
int64_t ruu_gfx_resolve(void) { return (int64_t)g_want_resolve; }
static int rfbo_up(void) {
  if (!g_want_resolve || !g_gfx_surf || g_gfx_w <= 0 || g_gfx_h <= 0) return 0;
  if (g_rfbo && g_rfbo_w == g_gfx_w && g_rfbo_h == g_gfx_h) return 1;
  if (g_rfbo) { glDeleteFramebuffers(1, &g_rfbo); glDeleteTextures(1, &g_rfbo_tex); g_rfbo = 0; g_rfbo_tex = 0; }
  glGenTextures(1, &g_rfbo_tex);
  glGenFramebuffers(1, &g_rfbo);
  if (!g_rfbo || !g_rfbo_tex) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, g_rfbo_tex);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_gfx_w, (int)g_gfx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, 0);
  // NEAREST: swap presents 1:1, no filtering
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_rfbo);
  glFramebufferTexture2D(RUU_GL_FRAMEBUFFER, RUU_GL_COLOR_ATTACHMENT0, RUU_GL_TEXTURE_2D, g_rfbo_tex, 0);
  int okc = glCheckFramebufferStatus(RUU_GL_FRAMEBUFFER) == RUU_GL_FRAMEBUFFER_COMPLETE;
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  if (!okc) { glDeleteFramebuffers(1, &g_rfbo); glDeleteTextures(1, &g_rfbo_tex); g_rfbo = 0; g_rfbo_tex = 0; return 0; }
  g_rfbo_w = g_gfx_w; g_rfbo_h = g_gfx_h;
  return 1;
}
// Every draw/read entry point calls this first: with resolve off it binds the
// default framebuffer (same as before), with resolve on it binds the FBO.
// Clip rectangle (mirrors gfx::set_clip on the CPU canvas): every draw op is
// cut to it, reads and the present path are not. Applied wherever the
// full-size draw target is bound; the blur's region-sized FBO passes disable
// the test and the copy-back's bind_draw re-applies it.
static int g_clip_on = 0;
static int64_t g_cx = 0, g_cy = 0, g_cw = 0, g_ch = 0;
static void clip_apply(void) {
  if (!g_clip_on) { glDisable(RUU_GL_SCISSOR_TEST); return; }
  glEnable(RUU_GL_SCISSOR_TEST);
  glScissor((int)g_cx, (int)(g_gfx_h - g_cy - g_ch), (int)g_cw, (int)g_ch);
}
void ruu_gfx_set_clip(int64_t x, int64_t y, int64_t w, int64_t h) {
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > g_gfx_w) { w = g_gfx_w - x; }
  if (y + h > g_gfx_h) { h = g_gfx_h - y; }
  if (w < 0) { w = 0; }
  if (h < 0) { h = 0; }
  g_cx = x; g_cy = y; g_cw = w; g_ch = h; g_clip_on = 1; clip_apply();
}
void ruu_gfx_clear_clip(void) { g_clip_on = 0; glDisable(RUU_GL_SCISSOR_TEST); }
void ruu_gfx_bind_draw(void) { glBindFramebuffer(RUU_GL_FRAMEBUFFER, rfbo_up() ? g_rfbo : 0); clip_apply(); }
// Present the resolve texture to the window surface (called from ruu_gfx_swap).
void ruu_gfx_resolve_present(void) {
  if (!rfbo_up() || !copy_prog_up()) return;
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glViewport(0, 0, (int)g_gfx_w, (int)g_gfx_h);
  glUseProgram(g_copy_prog);
  glUniform2f(g_copy_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_copy_loc_rect, 0.0f, 0.0f, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_copy_loc_tex, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, g_rfbo_tex);
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_copy_loc_c);
  glVertexAttribPointer((unsigned int)g_copy_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_copy_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
}

// One pixel of the surface, 0xRRGGBBAA (for GPU-vs-CPU diff scans from Ruu).
int64_t ruu_gfx_read_px(int64_t x, int64_t y) {
  if (!g_gfx_surf || x < 0 || y < 0 || x >= g_gfx_w || y >= g_gfx_h) return 0;
  ruu_gfx_bind_draw();
  unsigned char p[4] = { 0, 0, 0, 0 };
  glReadPixels((int)x, (int)(g_gfx_h - 1 - y), 1, 1, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, p);
  return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | (int64_t)p[3];
}

// ---- Fringe AA (opt-in, emitted by tess::tessellate_fringe): fringe strips
// carry a per-vertex coverage dc (fixed-point 1/256, 256 = covered) that
// multiplies the fill alpha. The fill fan comes from the half-pixel-eroded
// contour, so fan and strip share only the boundary line and translucent
// fills do not double-blend. The coverage ramp matches the CPU analytic
// fill's straight-edge coverage, keeping GPU output pixel-comparable.
static float* g_fg = 0;           // fringe triangles: 9 floats per vertex (x, y, sd1, n1x, n1y, sd2, n2x, n2y, conj)
static int64_t g_fg_n = 0, g_fg_cap = 0;
void ruu_gfx_fringe_clear(void) { g_fg_n = 0; }
int64_t ruu_gfx_fringe_count(void) { return g_fg_n / 27; }
static void fringe_grow(int64_t need) {
  if (g_fg_n + need > g_fg_cap) {
    int64_t nc = g_fg_cap ? g_fg_cap * 2 : 8192;
    while (nc < g_fg_n + need) nc *= 2;
    float* nb = (float*)realloc(g_fg, (size_t)nc * sizeof(float));
    if (!nb) return;
    g_fg = nb; g_fg_cap = nc;
  }
}
void ruu_gfx_fringe_add(int64_t x1, int64_t y1, int64_t s1, int64_t a1, int64_t b1, int64_t t1, int64_t u1, int64_t v1, int64_t w1,
                        int64_t x2, int64_t y2, int64_t s2, int64_t a2, int64_t b2, int64_t t2, int64_t u2, int64_t v2, int64_t w2,
                        int64_t x3, int64_t y3, int64_t s3, int64_t a3, int64_t b3, int64_t t3, int64_t u3, int64_t v3, int64_t w3) {
  fringe_grow(27);
  if (!g_fg) return;
  float* p = g_fg + g_fg_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)s1 / 256.0f; p[3] = (float)a1 / 256.0f; p[4] = (float)b1 / 256.0f; p[5] = (float)t1 / 256.0f; p[6] = (float)u1 / 256.0f; p[7] = (float)v1 / 256.0f; p[8] = (float)w1 / 256.0f;
  p[9] = (float)x2 / 256.0f; p[10] = (float)y2 / 256.0f; p[11] = (float)s2 / 256.0f; p[12] = (float)a2 / 256.0f; p[13] = (float)b2 / 256.0f; p[14] = (float)t2 / 256.0f; p[15] = (float)u2 / 256.0f; p[16] = (float)v2 / 256.0f; p[17] = (float)w2 / 256.0f;
  p[18] = (float)x3 / 256.0f; p[19] = (float)y3 / 256.0f; p[20] = (float)s3 / 256.0f; p[21] = (float)a3 / 256.0f; p[22] = (float)b3 / 256.0f; p[23] = (float)t3 / 256.0f; p[24] = (float)u3 / 256.0f; p[25] = (float)v3 / 256.0f; p[26] = (float)w3 / 256.0f;
  g_fg_n += 27;
}

static unsigned int g_fr_prog = 0;
static int g_fr_bad = 0;
static int g_fr_loc_p = -1, g_fr_loc_d = -1, g_fr_loc_n = -1, g_fr_loc_d2 = -1, g_fr_loc_n2 = -1, g_fr_loc_c = -1, g_fr_loc_res = -1, g_fr_loc_mode = -1,
           g_fr_loc_col = -1, g_fr_loc_gp = -1, g_fr_loc_c0 = -1, g_fr_loc_c1 = -1,
           g_fr_loc_aspect = -1;
static int fringe_prog_up(void) {
  if (g_fr_prog) return 1;
  if (g_fr_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 p; attribute float sd; attribute vec2 nrm; attribute float sd2; attribute vec2 nrm2; attribute float cnj; uniform vec2 res; varying vec2 vnv; varying float vsd; varying vec2 vn; varying float vsd2; varying vec2 vn2; varying float vcnj;"
    "void main(){ vec2 c = (p / res) * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); vnv = p / res; vsd = sd; vn = nrm; vsd2 = sd2; vn2 = nrm2; vcnj = cnj; }", "vertex");
  // Same fills as the batch shader (solid / linear / radial; no texture mode)
  // times the fringe coverage. All varying math normalized [0,1], mediump-safe.
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vnv; varying float vsd; varying vec2 vn; varying float vsd2; varying vec2 vn2; varying float vcnj; uniform int mode; uniform vec4 col; uniform vec4 gp; uniform vec4 gc0; uniform vec4 gc1; uniform float aspect;"
    "void main(){"
    "  vec4 fill;"
    "  if (mode == 0) { fill = col; }"
    "  else {"
    "    float t;"
    "    if (mode == 1) { vec2 d = gp.zw - gp.xy; float l2 = dot(d, d); t = l2 > 0.0 ? clamp(dot(vnv - gp.xy, d) / l2, 0.0, 1.0) : 0.0; }"
    "    else { vec2 dd = (vnv - gp.xy) * vec2(aspect, 1.0); t = gp.z > 0.0 ? clamp(length(dd) / gp.z, 0.0, 1.0) : 0.0; }"
    "    fill = mix(gc0, gc1, t);"
    "  }"
    // Coverage: the same 4x4 subpixel-center tap count the CPU filler uses
    // (paths::fill, SUB=4): a tap is covered when its center is inside the
    // true edge, i.e. signed distance vsd + offset.n < 0.
    "  float cov = 0.0;"
    "  for (int i = 0; i < 4; i++) { for (int j = 0; j < 4; j++) {"
    "    vec2 o = vec2(-0.375 + 0.25 * float(i), -0.375 + 0.25 * float(j));"
    "    bool i1 = vsd + dot(o, vn) < 0.001;"
    "    bool i2 = vsd2 + dot(o, vn2) < 0.001;"
    // Convex corners: fill is the intersection of the two half-planes
    // (vcnj >= 0, AND). Reflex: the union (OR).
    "    if (vcnj >= 0.0 ? (i1 && i2) : (i1 || i2)) { cov += 1.0; }"
    "  } }"
    "  cov *= 0.0625;"
    "  if (cov <= 0.0) { discard; }"
    "  gl_FragColor = vec4(fill.rgb, fill.a * cov);"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_fr_bad = 1; return 0; }
  g_fr_prog = glCreateProgram();
  glAttachShader(g_fr_prog, vs);
  glAttachShader(g_fr_prog, fs);
  glLinkProgram(g_fr_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_fr_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "fringe program link failed"); g_fr_prog = 0; g_fr_bad = 1; return 0; }
  g_fr_loc_p = glGetAttribLocation(g_fr_prog, "p");
  g_fr_loc_d = glGetAttribLocation(g_fr_prog, "sd");
  g_fr_loc_n = glGetAttribLocation(g_fr_prog, "nrm");
  g_fr_loc_d2 = glGetAttribLocation(g_fr_prog, "sd2");
  g_fr_loc_n2 = glGetAttribLocation(g_fr_prog, "nrm2");
  g_fr_loc_c = glGetAttribLocation(g_fr_prog, "cnj");
  g_fr_loc_res = glGetUniformLocation(g_fr_prog, "res");
  g_fr_loc_mode = glGetUniformLocation(g_fr_prog, "mode");
  g_fr_loc_col = glGetUniformLocation(g_fr_prog, "col");
  g_fr_loc_gp = glGetUniformLocation(g_fr_prog, "gp");
  g_fr_loc_c0 = glGetUniformLocation(g_fr_prog, "c0");
  g_fr_loc_c1 = glGetUniformLocation(g_fr_prog, "c1");
  g_fr_loc_aspect = glGetUniformLocation(g_fr_prog, "aspect");
  if (g_fr_loc_p < 0 || g_fr_loc_d < 0 || g_fr_loc_n < 0 || g_fr_loc_d2 < 0 || g_fr_loc_n2 < 0 || g_fr_loc_c < 0 || g_fr_loc_res < 0 || g_fr_loc_mode < 0) { g_fr_bad = 1; return 0; }
  return 1;
}

// Draw the fringe batch with the current fill style. color is 0xRRGGBBAA.
int64_t ruu_gfx_fringe_draw(int64_t color) {
  if (!g_gfx_surf || g_fg_n < 27 || !fringe_prog_up()) return 0;
  ruu_gfx_bind_draw();
  float col[4]; unpack_rgba(color, col);
  glUseProgram(g_fr_prog);
  glUniform2f(g_fr_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_fr_loc_mode, g_style == 3 ? 0 : g_style); // texture style: fringe as solid
  glUniform4f(g_fr_loc_col, col[0], col[1], col[2], col[3]);
  float aw = g_gfx_w > 0 ? (float)g_gfx_w : 1.0f, ah = g_gfx_h > 0 ? (float)g_gfx_h : 1.0f;
  glUniform4f(g_fr_loc_gp, g_gp[0] / aw, g_gp[1] / ah, g_gp[2] / aw, g_gp[3] / ah);
  glUniform4f(g_fr_loc_c0, g_gc0[0], g_gc0[1], g_gc0[2], g_gc0[3]);
  glUniform4f(g_fr_loc_c1, g_gc1[0], g_gc1[1], g_gc1[2], g_gc1[3]);
  glUniform1f(g_fr_loc_aspect, aw / ah);
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_p);
  glVertexAttribPointer((unsigned int)g_fr_loc_p, 2, RUU_GL_FLOAT, 0, 36, g_fg);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_d);
  glVertexAttribPointer((unsigned int)g_fr_loc_d, 1, RUU_GL_FLOAT, 0, 36, g_fg + 2);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_n);
  glVertexAttribPointer((unsigned int)g_fr_loc_n, 2, RUU_GL_FLOAT, 0, 36, g_fg + 3);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_d2);
  glVertexAttribPointer((unsigned int)g_fr_loc_d2, 1, RUU_GL_FLOAT, 0, 36, g_fg + 5);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_n2);
  glVertexAttribPointer((unsigned int)g_fr_loc_n2, 2, RUU_GL_FLOAT, 0, 36, g_fg + 6);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_c);
  glVertexAttribPointer((unsigned int)g_fr_loc_c, 1, RUU_GL_FLOAT, 0, 36, g_fg + 8);
  glDrawArrays(RUU_GL_TRIANGLES, 0, (int)g_fg_n / 9);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_p);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_d);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_n);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_d2);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_n2);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_c);
  glDisable(RUU_GL_BLEND);
  return 1;
}
#endif

char* ruu_std_vec_slice(const char* v, int64_t lo, int64_t hi) {
  int64_t n = vec_len_of(v);
  if (lo < 0 || hi < 0) return std_err("std::out_of_range", lo < 0 ? "start must not be negative" : "end must not be negative");
  if (lo > hi) return std_err_fmt("std::out_of_range", "start %lld is after end %lld", lo, hi);
  if (hi > n) return std_err_fmt("std::out_of_range", "end %lld is past the end of the vector (%lld)", hi, n);
  return std_ok_ptr(std_vec_copy_slots(v, lo, hi));
}

// ---- std::io ----
static int ruu_argc_v = 0;
static char** ruu_argv_v = 0;
int32_t ruu_rt_main_result(const char* r) {
  int64_t tag; memcpy(&tag, r, 8);
  if (tag != 1) return 0;
  const char* e; memcpy(&e, r + 8, 8);
  const char* code; const char* msg;
  memcpy(&code, e, 8); memcpy(&msg, e + 8, 8);
#if defined(RUU_ANDROID)
  { char buf[640]; snprintf(buf, sizeof buf, "error: %s: %s", code, msg); __android_log_write(6, "ruu", buf); }
#else
  fflush(stdout);
  fprintf(stderr, "error: %s: %s\n", code, msg);
#endif
  return 1;
}
void ruu_rt_set_args(int argc, char** argv) {
#if defined(_WIN32)
  setlocale(LC_ALL, ".UTF-8"); // UCRT narrow paths and console bytes become UTF-8 (Windows 10 1803+)
#endif
#if !defined(RUU_ANDROID) && !defined(__wasi__) && defined(SIGPIPE)
  signal(SIGPIPE, SIG_IGN); // Windows has no SIGPIPE
#endif
  // --net-allow is a BUILD flag: the allowed hosts are baked in as RUU_NET_ALLOW. Given to the
  // binary it used to be silently ignored (os::args carried it and net:: still refused the host),
  // which reads as "the flag did nothing". Refuse it loudly instead.
  for (int i = 1; i < argc; i++) {
    if (argv[i] && (strcmp(argv[i], "--net-allow") == 0 || strncmp(argv[i], "--net-allow=", 12) == 0)) {
#if defined(RUU_ANDROID)
      // Logcat is where an app's developer reads this, and this runtime is a library there: exiting
      // would kill the host process for a flag that has no meaning without a shell, and the next
      // change to argv handling would arm it.
      __android_log_write(6, "ruu", "ruu: --net-allow is a build flag, not a run flag: pass it to ruu build (the allowed hosts are baked into this binary at build time)");
#else
      fprintf(stderr, "ruu: --net-allow is a build flag, not a run flag: pass it to ruu build (the allowed hosts are baked into this binary at build time)\n");
      exit(2);
#endif
    }
  }
  ruu_argc_v = argc; ruu_argv_v = argv;
}
#ifndef RUU_CAPS
#define RUU_CAPS ""
#endif
static int ruu_cap_has(const char* name) {
  const char* p = RUU_CAPS;
  size_t n = 0;
  while (name[n]) n++;
  while (*p) {
    size_t i = 0;
    while (i < n && p[i] == name[i]) i++;
    if (i == n && p[n] == ',') return 1;
    while (*p && *p != ',') p++;
    if (*p == ',') p++;
  }
  return 0;
}
char* ruu_std_os_args(const char* file, int32_t line, int32_t col) {
  if (!ruu_cap_has("args")) std_value_trap(file, line, col, "os::args: os::args needs the capability: this binary was built without the capability: rebuild with --cap=args (os::denied)");
  char* v = ruu_rt_vec_new();
  for (int i = 1; i < ruu_argc_v; i++) std_vec_push_ptr(v, dup_range(ruu_argv_v[i], strlen(ruu_argv_v[i])));
  return v;
}
char* ruu_std_os_env(const char* name, const char* file, int32_t line, int32_t col) {
  if (!ruu_cap_has("env")) std_value_trap(file, line, col, "os::env: os::env needs the capability: this binary was built without the capability: rebuild with --cap=env (os::denied)");
  const char* v = getenv(name);
  if (!v) return NULL;
  return std_opt_i64((int64_t)(uintptr_t)dup_range(v, strlen(v)));
}
void ruu_std_os_sleep(int64_t millis) {
  if (millis <= 0) return;
#if defined(__wasm__) || defined(__EMSCRIPTEN__)
  // A wasm build has no blocking sleep: the clock belongs to the host, so this returns at once
  // rather than spinning inside the module.
  (void)millis;
#else
  struct timespec ts;
  ts.tv_sec = (long)(millis / 1000);
  ts.tv_nsec = (long)((millis % 1000) * 1000000L);
  nanosleep(&ts, NULL);
#endif
}
char* ruu_std_os_platform(void) {
#if defined(__ANDROID__)
  return dup_range("android", 7);
#elif defined(__EMSCRIPTEN__) || defined(__wasm__)
  return dup_range("wasm", 4);
#elif defined(_WIN32)
  return dup_range("windows", 7);
#elif defined(__APPLE__)
  return dup_range("macos", 5);
#else
  return dup_range("linux", 5);
#endif
}
void ruu_std_io_flush(void) {
  fflush(stdout);
  fflush(stderr);
}
void ruu_std_os_exit(int64_t code) {
#ifdef RUU_THREADS
  if (ruu_cur_job) { // a worker cannot end the process: join reports it, like the interpreter
    char buf[48];
    snprintf(buf, sizeof buf, "exit %lld", (long long)code);
    ruu_worker_fail(buf);
  }
#endif
#if !defined(RUU_ANDROID)
  fflush(stdout);
  exit((int)(code & 255));
#endif
}
// process:: a child program started with this process's own rights. argv[0] is looked up on
// PATH when it has no slash (execvp semantics), so "sh" finds /bin/sh. The child inherits this
// process's stdin, stdout and stderr, so there is no pipe to drain and nothing to copy: what it
// prints arrives in the same stream, in order.
//
// A child is a whole program with this process's rights, which is why starting one needs
// --cap=spawn. What it may do once running is the operating system's business.
//
// Targets: the native ones. Android refuses it at build time (the app sandbox denies exec) and
// wasm has no processes, so both are refused before this code is reached.
#if !defined(RUU_ANDROID) && !defined(__wasi__)
#if !defined(_WIN32)
extern char** environ; // what posix_spawnp hands the child: this process's own environment
#endif
// Two strings, one message: these errors name the program and the reason the system gave.
// (std_err_fmt takes two integers, so this is its string twin.)
static char* process_err2(const char* code, const char* fmt, const char* a, const char* b) {
  char buf[512];
  snprintf(buf, sizeof buf, fmt, a, b);
  return std_err(code, buf);
}
// The Vec<string> as a NULL-terminated argv array. The strings are the Vec's own, not copies.
static char** process_argv(const char* v) {
  int64_t n = vec_len_of(v);
  char** a = (char**)calloc((size_t)n + 1, sizeof(char*));
  if (!a) return NULL;
  for (int64_t i = 0; i < n; i++) memcpy(&a[i], vec_data(v) + i * 8, 8);
  a[n] = NULL;
  return a;
}
static char* process_start_error(const char* prog, int e) {
  if (e == ENOENT) return process_err2("process::not_found", "no such program: %s%s", prog, "");
  if (e == EACCES || e == EPERM) return process_err2("process::denied", "not allowed to run %s (%s)", prog, strerror(e));
  return process_err2("process::failed", "cannot run %s: %s", prog, strerror(e));
}
// NULL on success with *pid set; otherwise the Err value to hand back.
static char* process_start(const char* v, int64_t* pid) {
  if (vec_len_of(v) == 0) return std_err("std::bad_arg", "argv must not be empty: argv[0] is the program to run");
  char* prog; memcpy(&prog, vec_data(v), 8);
  char** a = process_argv(v);
  if (!a) return std_err("std::internal", "out of memory");
#if defined(_WIN32)
  intptr_t h = _spawnvp(_P_NOWAIT, a[0], (const char* const*)a);
  int e = errno;
  free(a);
  if (h == -1) return process_start_error(prog, e);
  *pid = (int64_t)h;
#else
  pid_t p; int rc = posix_spawnp(&p, a[0], NULL, NULL, a, environ);
  free(a);
  if (rc != 0) return process_start_error(prog, rc);
  *pid = (int64_t)p;
#endif
  return NULL;
}
char* ruu_std_process_spawn(const char* v, const char* file, int32_t line, int32_t col) {
  if (!ruu_cap_has("spawn")) std_value_trap(file, line, col, "process::spawn: process::spawn needs the capability: this binary was built without the capability: rebuild with --cap=spawn (process::denied)");
  int64_t pid = 0;
  char* e = process_start(v, &pid);
  if (e) return e;
  return std_ok_i64(pid);
}
char* ruu_std_process_run(const char* v, const char* file, int32_t line, int32_t col) {
  if (!ruu_cap_has("spawn")) std_value_trap(file, line, col, "process::run: process::run needs the capability: this binary was built without the capability: rebuild with --cap=spawn (process::denied)");
  int64_t pid = 0;
  char* e = process_start(v, &pid);
  if (e) return e;
#if defined(_WIN32)
  int st = 0;
  if (_cwait(&st, (intptr_t)pid, 0) == -1) return process_err2("process::failed", "cannot wait for %s: %s", "the child", strerror(errno));
  return std_ok_i64((int64_t)st);
#else
  int st = 0;
  for (;;) {
    if (waitpid((pid_t)pid, &st, 0) >= 0) break;
    if (errno == EINTR) continue;
    return process_err2("process::failed", "cannot wait for %s: %s", "the child", strerror(errno));
  }
  // The shell's convention: a normal exit is its code, a signal death is 128 + the signal.
  if (WIFEXITED(st)) return std_ok_i64((int64_t)WEXITSTATUS(st));
  if (WIFSIGNALED(st)) return std_ok_i64((int64_t)(128 + WTERMSIG(st)));
  return std_ok_i64(0);
#endif
}
#endif
// ffi:: calling into a shared library chosen at run time. The static path (extern "C" plus
// --link) is checked at build time: the compiler knows every symbol's signature and refuses
// what it cannot convert exactly. Here it does not, so the program is responsible for calling
// the address with the shape the C function really has: a wrong shape is undefined behaviour,
// not an error this layer can catch. That is why it is the ffi capability, the same one
// extern "C" needs.
//
// Two call shapes cross, both with up to 6 arguments (the register-argument count on x86-64 and
// AArch64): int64 in and int64 out, or float64 in and float64 out. A C function with narrower
// integers or float32 sees the low bits of the same register, which is how those ABIs pass
// them; the program masks or converts the result itself.
//
// Android: bionic has dlopen/dlsym/dlclose in libc.so, so the same code links there (build-
// verified, not run on a device here). Windows uses LoadLibraryA/GetProcAddress (compile-
// verified only). wasm has no dynamic loading and refuses ffi:: at build time.
#if !defined(__wasi__)
static char* ffi_err2(const char* code, const char* fmt, const char* a, const char* b) {
  char buf[512];
  snprintf(buf, sizeof buf, fmt, a, b);
  return std_err(code, buf);
}
char* ruu_std_ffi_open(const char* path) {
#if defined(_WIN32)
  HMODULE h = LoadLibraryA(path);
  if (!h) return ffi_err2("ffi::open_failed", "cannot load %s (%s)", path, "the loader refused it");
  return std_ok_i64((int64_t)(intptr_t)h);
#else
  void* h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!h) { const char* e = dlerror(); return ffi_err2("ffi::open_failed", "cannot load %s: %s", path, e ? e : "the loader refused it"); }
  return std_ok_i64((int64_t)(intptr_t)h);
#endif
}
char* ruu_std_ffi_sym(int64_t h, const char* name) {
  if (h == 0) return std_err("ffi::bad_handle", "ffi::sym was given handle 0, which is not a loaded library");
#if defined(_WIN32)
  FARPROC p = GetProcAddress((HMODULE)(intptr_t)h, name);
  if (!p) return ffi_err2("ffi::no_symbol", "no symbol named %s (%s)", name, "the library does not export it");
  return std_ok_i64((int64_t)(intptr_t)p);
#else
  dlerror(); // clear the last error, so a NULL below is this call's own failure
  void* p = dlsym((void*)(intptr_t)h, name);
  if (!p) { const char* e = dlerror(); return ffi_err2("ffi::no_symbol", "no symbol named %s: %s", name, e ? e : "the library does not export it"); }
  return std_ok_i64((int64_t)(intptr_t)p);
#endif
}
char* ruu_std_ffi_close(int64_t h) {
  int64_t z = 0;
  if (h == 0) return std_res(0, &z); // closing nothing is not an error
#if defined(_WIN32)
  if (!FreeLibrary((HMODULE)(intptr_t)h)) return std_err("ffi::close_failed", "the loader refused to unload that library");
#else
  if (dlclose((void*)(intptr_t)h) != 0) { const char* e = dlerror(); return ffi_err2("ffi::close_failed", "cannot unload %s: %s", "that library", e ? e : "the loader refused it"); }
#endif
  return std_res(0, &z);
}
char* ruu_std_ffi_call_i64(int64_t h, const char* args) {
  int64_t n = vec_len_of(args);
  if (n > 6) return std_err("ffi::too_many_args", "a dynamic call takes at most 6 integer arguments (the register-argument count on x86-64 and AArch64)");
  if (h == 0) return std_err("ffi::null_symbol", "the function pointer is 0: ffi::sym did not give a usable address");
  int64_t a[6] = {0, 0, 0, 0, 0, 0};
  for (int64_t i = 0; i < n; i++) memcpy(&a[i], vec_data(args) + i * 8, 8);
  int64_t (*fn)(int64_t, int64_t, int64_t, int64_t, int64_t, int64_t) =
      (int64_t (*)(int64_t, int64_t, int64_t, int64_t, int64_t, int64_t))(intptr_t)h;
  return std_ok_i64(fn(a[0], a[1], a[2], a[3], a[4], a[5]));
}
char* ruu_std_ffi_call_f64(int64_t h, const char* args) {
  int64_t n = vec_len_of(args);
  if (n > 6) return std_err("ffi::too_many_args", "a dynamic call takes at most 6 float arguments (the register-argument count on x86-64 and AArch64)");
  if (h == 0) return std_err("ffi::null_symbol", "the function pointer is 0: ffi::sym did not give a usable address");
  double a[6] = {0, 0, 0, 0, 0, 0};
  for (int64_t i = 0; i < n; i++) memcpy(&a[i], vec_data(args) + i * 8, 8);
  double (*fn)(double, double, double, double, double, double) =
      (double (*)(double, double, double, double, double, double))(intptr_t)h;
  double r = fn(a[0], a[1], a[2], a[3], a[4], a[5]);
  int64_t w; memcpy(&w, &r, 8);
  return std_res(0, &w);
}
#endif
// async: a task is a heap block that starts with a thunk pointer and then one 8-byte slot per
// argument. await calls the thunk on the calling thread and releases the block. No scheduler, no
// second thread: this is the subset docs/REFERENCE.md describes, and it is why a trap inside an
// async fn reports exactly like a trap in a normal call.
int64_t ruu_rt_task_await(void* task, const char* file, int32_t line, int32_t col) {
  if (!task) std_value_trap(file, line, col, "await: the task is null");
  int64_t (*thunk)(void*);
  memcpy(&thunk, task, 8);
  int64_t r = thunk(task);
  free(task);
  return r;
}
void ruu_std_io_print(const char* s) {
#if defined(RUU_ANDROID)
  __android_log_write(4, "ruu", s);
#else
  fputs(s, stdout);
  ruu_pipe_check();
#endif
}
void ruu_std_io_print_line(const char* s) {
#if defined(RUU_ANDROID)
  __android_log_write(4, "ruu", s);
#else
  fputs(s, stdout);
  fputc('\n', stdout);
  ruu_pipe_check();
#endif
}
void ruu_std_io_eprint(const char* s) {
#if defined(RUU_ANDROID)
  __android_log_write(6, "ruu", s);
#else
  fputs(s, stderr);
#endif
}
void ruu_std_io_eprint_line(const char* s) {
#if defined(RUU_ANDROID)
  __android_log_write(6, "ruu", s);
#else
  fputs(s, stderr);
  fputc('\n', stderr);
#endif
}
// Standard input is read once, on the first read, decoded as UTF-8 the way Node's
// readFileSync(0, 'utf8') does it (an invalid sequence becomes U+FFFD, a byte order mark is
// kept), and handed out a line at a time or all at once. A NUL byte cannot live in a C
// string: reading text that holds one is a located trap, not a silent cut.
static unsigned char* g_stdin = 0;
static size_t g_stdin_len = 0, g_stdin_at = 0;
static int g_stdin_ready = 0;
static void std_stdin_load(void) {
  ruu_main_only("stdin");
  if (g_stdin_ready) return;
  g_stdin_ready = 1;
  size_t cap = 4096, n = 0;
  unsigned char* raw = (unsigned char*)malloc(cap);
#if !defined(RUU_ANDROID)
  // A short read is not the end of the input: a pipe hands over what it has, and the old
  // an early if (n < cap) break took that for EOF and cut the program's stdin short. Only a read that
  // returns nothing is the end. The buffer is 64 KiB so libc stops asking for two bytes at a
  // time - at 20 MB that was 20 million read calls, which reads as a stall, not a slow program.
  setvbuf(stdin, NULL, _IOFBF, 1 << 16);
  for (;;) {
    if (n == cap) { cap *= 2; raw = (unsigned char*)realloc(raw, cap); }
    size_t got = fread(raw + n, 1, cap - n, stdin);
    if (got == 0) break;
    n += got;
  }
#endif
  unsigned char* out = (unsigned char*)malloc(3 * n + 1);
  size_t o = 0;
  int needed = 0, seen = 0;
  uint32_t cp = 0, lower = 0x80, upper = 0xBF;
  for (size_t i = 0; i < n; i++) {
    uint32_t b = raw[i];
    if (needed == 0) {
      if (b <= 0x7F) out[o++] = (unsigned char)b;
      else if (b >= 0xC2 && b <= 0xDF) { needed = 1; cp = b & 0x1F; }
      else if (b >= 0xE0 && b <= 0xEF) { if (b == 0xE0) lower = 0xA0; if (b == 0xED) upper = 0x9F; needed = 2; cp = b & 0xF; }
      else if (b >= 0xF0 && b <= 0xF4) { if (b == 0xF0) lower = 0x90; if (b == 0xF4) upper = 0x8F; needed = 3; cp = b & 7; }
      else { out[o++] = 0xEF; out[o++] = 0xBF; out[o++] = 0xBD; }
      continue;
    }
    if (b < lower || b > upper) {
      cp = 0; needed = 0; seen = 0; lower = 0x80; upper = 0xBF;
      out[o++] = 0xEF; out[o++] = 0xBF; out[o++] = 0xBD;
      i--;
      continue;
    }
    lower = 0x80; upper = 0xBF;
    cp = (cp << 6) | (b & 0x3F);
    if (++seen == needed) {
      if (cp < 0x10000 && cp >= 0x800) { out[o++] = (unsigned char)(0xE0 | (cp >> 12)); out[o++] = (unsigned char)(0x80 | ((cp >> 6) & 63)); out[o++] = (unsigned char)(0x80 | (cp & 63)); }
      else if (cp < 0x800) { out[o++] = (unsigned char)(0xC0 | (cp >> 6)); out[o++] = (unsigned char)(0x80 | (cp & 63)); }
      else { out[o++] = (unsigned char)(0xF0 | (cp >> 18)); out[o++] = (unsigned char)(0x80 | ((cp >> 12) & 63)); out[o++] = (unsigned char)(0x80 | ((cp >> 6) & 63)); out[o++] = (unsigned char)(0x80 | (cp & 63)); }
      cp = 0; needed = 0; seen = 0;
    }
  }
  if (needed != 0) { out[o++] = 0xEF; out[o++] = 0xBF; out[o++] = 0xBD; }
  free(raw);
  g_stdin = out;
  g_stdin_len = o;
}
static char* std_stdin_take(size_t from, size_t to, const char* what, const char* file, int32_t line, int32_t col) {
  for (size_t i = from; i < to; i++) {
    if (g_stdin[i] == 0) {
      char msg[96];
      snprintf(msg, sizeof msg, "%s: the input holds a NUL byte, which this backend cannot represent", what);
      ruu_rt_trap(file, line, col, "std", msg);
    }
  }
  return dup_range((const char*)g_stdin + from, to - from);
}
char* ruu_std_io_read_line(const char* file, int32_t line, int32_t col) {
  std_stdin_load();
  if (g_stdin_at >= g_stdin_len) return std_err("io::eof", "no more input");
  size_t end = g_stdin_at;
  while (end < g_stdin_len && g_stdin[end] != '\n') end++;
  size_t stop = end;
  size_t next = end < g_stdin_len ? end + 1 : end;
  char* text = std_stdin_take(g_stdin_at, stop, "io::read_line", file, line, col);
  g_stdin_at = next;
  return std_ok_ptr(text);
}
char* ruu_std_io_read_all(const char* file, int32_t line, int32_t col) {
  std_stdin_load();
  char* text = std_stdin_take(g_stdin_at, g_stdin_len, "io::read_all", file, line, col);
  g_stdin_at = g_stdin_len;
  return std_ok_ptr(text);
}

// ---- std::time: instants are int64 milliseconds since the epoch, UTC only ----
#define TIME_MIN (-62167219200000LL)
#define TIME_MAX 253402300799999LL
#define TIME_DAY 86400000LL
static int64_t t_floor_div(int64_t a, int64_t b) { int64_t q = a / b; return (a % b != 0 && ((a < 0) != (b < 0))) ? q - 1 : q; }
static int64_t t_days_from_civil(int64_t y, int64_t m, int64_t d) {
  int64_t yy = m <= 2 ? y - 1 : y;
  int64_t era = t_floor_div(yy, 400);
  int64_t yoe = yy - era * 400;
  int64_t doy = t_floor_div(153 * (m + (m > 2 ? -3 : 9)) + 2, 5) + d - 1;
  int64_t doe = yoe * 365 + t_floor_div(yoe, 4) - t_floor_div(yoe, 100) + doy;
  return era * 146097 + doe - 719468;
}
static void t_civil_from_days(int64_t z, int64_t* y, int64_t* m, int64_t* d) {
  z += 719468;
  int64_t era = t_floor_div(z, 146097);
  int64_t doe = z - era * 146097;
  int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  int64_t yy = yoe + era * 400;
  int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  int64_t mp = (5 * doy + 2) / 153;
  *d = doy - (153 * mp + 2) / 5 + 1;
  *m = mp < 10 ? mp + 3 : mp - 9;
  *y = *m <= 2 ? yy + 1 : yy;
}
static int t_is_leap(int64_t y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; }
static int t_days_in_month(int64_t y, int64_t m) {
  static const int dm[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return (m == 2 && t_is_leap(y)) ? 29 : dm[m - 1];
}
// An instant outside 0000-01-01 .. 9999-12-31. The std layer answers with an Err Result,
// which a plain string or int result cannot hold, so the call traps at the callee, as the
// other value-only natives do.
static int64_t t_checked(int64_t v, const char* name, const char* file, int32_t line, int32_t col) {
  if (v < TIME_MIN || v > TIME_MAX) {
    char msg[128];
    snprintf(msg, sizeof msg, "%s: instant is outside the representable range (time::out_of_range)", name);
    ruu_rt_trap(file, line, col, "std", msg);
  }
  return v;
}
typedef struct { int64_t y, mo, d, h, mi, s, ms, days; } TimeParts;
static TimeParts t_parts(int64_t ms) {
  TimeParts p;
  int64_t days = t_floor_div(ms, TIME_DAY);
  int64_t rem = ms - days * TIME_DAY;
  t_civil_from_days(days, &p.y, &p.mo, &p.d);
  p.days = days;
  p.h = rem / 3600000; p.mi = (rem / 60000) % 60; p.s = (rem / 1000) % 60; p.ms = rem % 1000;
  return p;
}
static char* t_fmt(const char* fmt, long long a, long long b, long long c, long long d, long long e, long long f, long long g) {
  char buf[64];
  snprintf(buf, sizeof buf, fmt, a, b, c, d, e, f, g);
  return dup_range(buf, strlen(buf));
}
/* ---- wasm:: framebuffer and persistent state (see std/wasm.js for the contract) ---- */
static uint8_t* ruu_fb_data = 0;
static int64_t ruu_fb_w = 0, ruu_fb_h = 0, ruu_fb_cap = 0;
static int64_t ruu_state_i[4096];
static double ruu_state_f[4096];
static int64_t* ruu_arrs[1024];
static int64_t ruu_arr_n[1024];
static int32_t ruu_arr_count = 0;
static void ruu_fb_need(const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (!ruu_fb_data) ruu_rt_trap(file, line, col, "wasm", "call wasm::fb_init first");
}
static void ruu_fb_put(int64_t o, uint32_t v) {
  ruu_fb_data[o] = (uint8_t)(v >> 24); ruu_fb_data[o + 1] = (uint8_t)(v >> 16);
  ruu_fb_data[o + 2] = (uint8_t)(v >> 8); ruu_fb_data[o + 3] = (uint8_t)v;
}
void ruu_std_wasm_fb_init(int64_t w, int64_t h, const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (w < 1 || h < 1 || w * h > 16777216) ruu_rt_trap(file, line, col, "wasm", "the framebuffer must be 1..16777216 pixels");
  /* Memory is never freed, so a program that calls fb_init on every event (a redraw that builds a
     canvas) must not take a new buffer each time: reuse the one it has when the new size fits. */
  if (!ruu_fb_data || w * h * 4 > ruu_fb_cap) {
    ruu_fb_data = (uint8_t*)ruu_rt_alloc(w * h * 4);
    ruu_fb_cap = w * h * 4;
  }
  memset(ruu_fb_data, 0, (size_t)(w * h * 4));
  ruu_fb_w = w; ruu_fb_h = h;
}
int64_t ruu_std_wasm_fb_width(void) { ruu_main_only("the wasm:: framebuffer and state"); return ruu_fb_w; }
int64_t ruu_std_wasm_fb_height(void) { ruu_main_only("the wasm:: framebuffer and state"); return ruu_fb_h; }
int64_t ruu_std_wasm_fb_ptr(void) { ruu_main_only("the wasm:: framebuffer and state"); return (int64_t)(uintptr_t)ruu_fb_data; }
void ruu_std_wasm_fb_set(int64_t x, int64_t y, int64_t c, const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  if (x < 0 || y < 0 || x >= ruu_fb_w || y >= ruu_fb_h) return;
  ruu_fb_put((y * ruu_fb_w + x) * 4, (uint32_t)c);
}
int64_t ruu_std_wasm_fb_get(int64_t x, int64_t y, const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  if (x < 0 || y < 0 || x >= ruu_fb_w || y >= ruu_fb_h) return 0;
  const uint8_t* p = ruu_fb_data + (y * ruu_fb_w + x) * 4;
  return (int64_t)(((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3]);
}
void ruu_std_wasm_fb_fill(int64_t c, const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  for (int64_t o = 0; o < ruu_fb_w * ruu_fb_h * 4; o += 4) ruu_fb_put(o, (uint32_t)c);
}
void ruu_std_wasm_fb_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t c, const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  int64_t x1 = x + w, y1 = y + h;
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x1 > ruu_fb_w) x1 = ruu_fb_w;
  if (y1 > ruu_fb_h) y1 = ruu_fb_h;
  for (int64_t j = y; j < y1; j++) for (int64_t i = x; i < x1; i++) ruu_fb_put((j * ruu_fb_w + i) * 4, (uint32_t)c);
}
void ruu_std_wasm_fb_blend(int64_t x, int64_t y, int64_t c, const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  if (x < 0 || y < 0 || x >= ruu_fb_w || y >= ruu_fb_h) return;
  uint32_t v = (uint32_t)c, a = v & 255;
  uint8_t* p = ruu_fb_data + (y * ruu_fb_w + x) * 4;
  uint32_t r = (((v >> 24) & 255) * a + p[0] * (255 - a) + 127) / 255;
  uint32_t g = (((v >> 16) & 255) * a + p[1] * (255 - a) + 127) / 255;
  uint32_t b = (((v >> 8) & 255) * a + p[2] * (255 - a) + 127) / 255;
  uint32_t al = a + (p[3] * (255 - a) + 127) / 255;
  p[0] = (uint8_t)r; p[1] = (uint8_t)g; p[2] = (uint8_t)b; p[3] = (uint8_t)al;
}
int64_t ruu_std_wasm_fb_hash(const char* file, int32_t line, int32_t col) {
  ruu_fb_need(file, line, col);
  uint64_t h = 0xcbf29ce484222325ULL;
  for (int i = 0; i < 4; i++) { h ^= (uint64_t)((ruu_fb_w >> (8 * i)) & 255); h *= 0x100000001b3ULL; }
  for (int i = 0; i < 4; i++) { h ^= (uint64_t)((ruu_fb_h >> (8 * i)) & 255); h *= 0x100000001b3ULL; }
  for (int64_t i = 0; i < ruu_fb_w * ruu_fb_h * 4; i++) { h ^= (uint64_t)ruu_fb_data[i]; h *= 0x100000001b3ULL; }
  return (int64_t)h;
}
static int64_t ruu_slot(int64_t s, const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (s < 0 || s >= 4096) ruu_rt_trap(file, line, col, "wasm", "state slot is outside 0..4095");
  return s;
}
int64_t ruu_std_wasm_state_i(int64_t s, const char* file, int32_t line, int32_t col) { return ruu_state_i[ruu_slot(s, file, line, col)]; }
void ruu_std_wasm_state_set_i(int64_t s, int64_t v, const char* file, int32_t line, int32_t col) { ruu_state_i[ruu_slot(s, file, line, col)] = v; }
double ruu_std_wasm_state_f(int64_t s, const char* file, int32_t line, int32_t col) { return ruu_state_f[ruu_slot(s, file, line, col)]; }
void ruu_std_wasm_state_set_f(int64_t s, double v, const char* file, int32_t line, int32_t col) { ruu_state_f[ruu_slot(s, file, line, col)] = v; }
int64_t ruu_std_wasm_arr_new(int64_t n, const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (n < 0 || n > 16777216) ruu_rt_trap(file, line, col, "wasm", "an array holds 0..16777216 values");
  if (ruu_arr_count >= 1024) ruu_rt_trap(file, line, col, "wasm", "at most 1024 arrays");
  int64_t* a = (int64_t*)ruu_rt_alloc(n * 8 + 8);
  memset(a, 0, (size_t)(n * 8 + 8));
  ruu_arrs[ruu_arr_count] = a; ruu_arr_n[ruu_arr_count] = n;
  return ruu_arr_count++;
}
static int64_t* ruu_arr_at(int64_t h, int64_t i, const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (h < 0 || h >= ruu_arr_count) ruu_rt_trap(file, line, col, "wasm", "array handle is not a live array");
  if (i < 0 || i >= ruu_arr_n[h]) ruu_rt_trap(file, line, col, "wasm", "array index is out of range");
  return &ruu_arrs[h][i];
}
int64_t ruu_std_wasm_arr_len(int64_t h, const char* file, int32_t line, int32_t col) {
  ruu_main_only("the wasm:: framebuffer and state");
  if (h < 0 || h >= ruu_arr_count) ruu_rt_trap(file, line, col, "wasm", "array handle is not a live array");
  return ruu_arr_n[h];
}
int64_t ruu_std_wasm_arr_get(int64_t h, int64_t i, const char* file, int32_t line, int32_t col) { return *ruu_arr_at(h, i, file, line, col); }
void ruu_std_wasm_arr_set(int64_t h, int64_t i, int64_t v, const char* file, int32_t line, int32_t col) { *ruu_arr_at(h, i, file, line, col) = v; }

int64_t ruu_std_time_now_millis(void) {
  struct timespec ts;
  clock_gettime(CLOCK_REALTIME, &ts);
  return (int64_t)ts.tv_sec * 1000 + (int64_t)(ts.tv_nsec / 1000000);
}
int64_t ruu_std_time_now_unix(void) { return ruu_std_time_now_millis() / 1000; }
char* ruu_std_time_format_iso(int64_t v, const char* file, int32_t line, int32_t col) {
  TimeParts p = t_parts(t_checked(v, "time::format_iso", file, line, col));
  return t_fmt("%04lld-%02lld-%02lldT%02lld:%02lld:%02lld.%03lldZ", p.y, p.mo, p.d, p.h, p.mi, p.s, p.ms);
}
char* ruu_std_time_format_date(int64_t v, const char* file, int32_t line, int32_t col) {
  TimeParts p = t_parts(t_checked(v, "time::format_date", file, line, col));
  return t_fmt("%04lld-%02lld-%02lld", p.y, p.mo, p.d, 0, 0, 0, 0);
}
char* ruu_std_time_format_time(int64_t v, const char* file, int32_t line, int32_t col) {
  TimeParts p = t_parts(t_checked(v, "time::format_time", file, line, col));
  return t_fmt("%02lld:%02lld:%02lld", p.h, p.mi, p.s, 0, 0, 0, 0);
}
char* ruu_std_time_format_month_name(int64_t v, const char* file, int32_t line, int32_t col) {
  static const char* names[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
  TimeParts p = t_parts(t_checked(v, "time::format_month_name", file, line, col));
  return dup_range(names[p.mo - 1], 3);
}
char* ruu_std_time_weekday(int64_t v, const char* file, int32_t line, int32_t col) {
  static const char* names[] = {"Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"};
  int64_t ms = t_checked(v, "time::weekday", file, line, col);
  int64_t days = t_floor_div(ms, TIME_DAY);
  const char* n = names[((days % 7) + 7) % 7];
  return dup_range(n, strlen(n));
}
int64_t ruu_std_time_diff_millis(int64_t a, int64_t b, const char* file, int32_t line, int32_t col) {
  t_checked(a, "time::diff_millis", file, line, col);
  t_checked(b, "time::diff_millis", file, line, col);
  return a - b;
}
int64_t ruu_std_time_days_between(int64_t a, int64_t b, const char* file, int32_t line, int32_t col) {
  t_checked(a, "time::days_between", file, line, col);
  t_checked(b, "time::days_between", file, line, col);
  return t_floor_div(a - b, TIME_DAY);
}
char* ruu_std_time_add_millis(int64_t v, int64_t delta) {
  if (v < TIME_MIN || v > TIME_MAX) return std_err("time::out_of_range", "instant is outside the representable range");
  int64_t sum;
  if (__builtin_add_overflow(v, delta, &sum)) return std_err("std::overflow", "instant does not fit in int64");
  if (sum < TIME_MIN || sum > TIME_MAX) return std_err("time::out_of_range", "instant is outside the representable range");
  return std_ok_i64(sum);
}
int32_t ruu_std_time_is_leap_year(int64_t y, const char* file, int32_t line, int32_t col) {
  if (y < 1 || y > 9999) ruu_rt_trap(file, line, col, "std", "time::is_leap_year: year is out of range (time::out_of_range)");
  return t_is_leap(y);
}
char* ruu_std_time_days_in_month(int64_t y, int64_t m) {
  if (y < 1 || y > 9999) return std_err("time::out_of_range", "year is out of range");
  if (m < 1 || m > 12) return std_err("time::out_of_range", "month is out of range");
  return std_ok_i64(t_days_in_month(y, m));
}
static int t_digits(const char* p, int n) {
  for (int i = 0; i < n; i++) if (p[i] < '0' || p[i] > '9') return 0;
  return 1;
}
static int64_t t_num(const char* p, int n) { int64_t v = 0; for (int i = 0; i < n; i++) v = v * 10 + (p[i] - '0'); return v; }
static char* t_bad_format(const char* original) {
  size_t n = strlen(original) + 40;
  char* b = (char*)ruu_rt_alloc((int64_t)n);
  snprintf(b, n, "\"%s\" is not an ISO-8601 instant", original);
  return std_err("time::bad_format", b);
}
static char* t_range_err(const char* what, long long v) {
  char b[64];
  snprintf(b, sizeof b, "%s %lld is out of range", what, v);
  return std_err("time::bad_format", b);
}
char* ruu_std_time_parse_iso(const char* text) {
  char* trimmed = std_trim(text, 1, 1);
  const char* p = trimmed;
  size_t n = strlen(p);
  // ^YYYY-MM-DD, then either the end (date only) or the time part
  if (n < 10 || !t_digits(p, 4) || p[4] != '-' || !t_digits(p + 5, 2) || p[7] != '-' || !t_digits(p + 8, 2)) return t_bad_format(text);
  int64_t year = t_num(p, 4), month = t_num(p + 5, 2), day = t_num(p + 8, 2);
  int64_t hour = 0, minute = 0, second = 0, msPart = 0, offsetMinutes = 0;
  size_t i = 10;
  int dateOnly = (n == 10);
  size_t fraclen = 0;
  if (!dateOnly) {
    if (p[i] != 'T' && p[i] != ' ') return t_bad_format(text);
    i++;
    if (n < i + 5 || !t_digits(p + i, 2) || p[i + 2] != ':' || !t_digits(p + i + 3, 2)) return t_bad_format(text);
    hour = t_num(p + i, 2); minute = t_num(p + i + 3, 2);
    i += 5;
    if (i < n && p[i] == ':') {
      if (n < i + 3 || !t_digits(p + i + 1, 2)) return t_bad_format(text);
      second = t_num(p + i + 1, 2);
      i += 3;
      if (i < n && p[i] == '.') {
        size_t k = i + 1;
        while (k < n && p[k] >= '0' && p[k] <= '9') k++;
        fraclen = k - (i + 1);
        if (fraclen < 1 || fraclen > 9) return t_bad_format(text);
        char f3[4] = {'0', '0', '0', 0};
        for (size_t q = 0; q < 3 && q < fraclen; q++) f3[q] = p[i + 1 + q];
        msPart = t_num(f3, 3);
        i = k;
      }
    }
    if (i < n) {
      int sign;
      if (p[i] == 'Z') { if (i + 1 != n) return t_bad_format(text); }
      else if (p[i] == '+' || p[i] == '-') {
        sign = p[i] == '-' ? -1 : 1;
        size_t k = i + 1;
        if (!t_digits(p + k, 2)) return t_bad_format(text);
        int64_t oh = t_num(p + k, 2);
        k += 2;
        if (k < n && p[k] == ':') k++;
        if (n != k + 2 || !t_digits(p + k, 2)) return t_bad_format(text);
        int64_t om = t_num(p + k, 2);
        if (oh > 23 || om > 59) {
          if (month < 1 || month > 12) return t_range_err("month", month);
          if (day < 1 || day > t_days_in_month(year, month)) return t_range_err("day", day);
          if (hour > 23 || minute > 59 || second > 59) return std_err("time::bad_format", "time of day is out of range");
          if (fraclen > 3) return std_err("time::bad_format", "a fraction finer than a millisecond cannot be represented");
          return std_err("time::bad_format", "time zone offset is out of range");
        }
        offsetMinutes = sign * (oh * 60 + om);
      } else return t_bad_format(text);
    }
  }
  if (month < 1 || month > 12) return t_range_err("month", month);
  if (day < 1 || day > t_days_in_month(year, month)) return t_range_err("day", day);
  if (!dateOnly) {
    if (hour > 23 || minute > 59 || second > 59) return std_err("time::bad_format", "time of day is out of range");
    if (fraclen > 3) return std_err("time::bad_format", "a fraction finer than a millisecond cannot be represented");
  }
  int64_t base = t_days_from_civil(year, month, day) * TIME_DAY + (hour * 3600 + minute * 60 + second) * 1000 + msPart;
  // Per-field checks are not enough: an offset can push a valid date past the
  // representable range, where no format could write it back.
  int64_t instant = base - offsetMinutes * 60000;
  if (instant < TIME_MIN || instant > TIME_MAX) return std_err("time::out_of_range", "instant is outside the representable range");
  return std_ok_i64(instant);
}

// ---- net ----
// An http:// client, default deny: the hosts come from --net-allow at build time (RUU_NET_ALLOW,
// "host1,host2,"). The wire format, the codes and the messages are those of std/network.js.
#if !defined(__wasi__)
#if defined(_WIN32)
typedef SOCKET net_fd_t;
#define NET_BAD_FD INVALID_SOCKET
#define net_sock_close closesocket
#define net_poll WSAPoll
// WSAStartup is refcounted, so workers racing the first net:: call both succeed.
static int net_sys_init(void) { static int up = 0; if (up == 0) { WSADATA wd; up = WSAStartup(MAKEWORD(2, 2), &wd) == 0 ? 1 : -1; } return up > 0; }
static int net_nonblock(net_fd_t s) { u_long one = 1; return ioctlsocket(s, FIONBIO, &one); }
static int net_would_block(void) { return WSAGetLastError() == WSAEINPROGRESS; }
static int net_intr(void) { return WSAGetLastError() == WSAEINTR; }
static int net_again(void) { return WSAGetLastError() == WSAEWOULDBLOCK; }
#else
#if !defined(RUU_ANDROID)
#include <sys/socket.h>
#include <netdb.h>
#include <poll.h>
#include <unistd.h>
#include <errno.h>
#include <fcntl.h>
#endif
typedef int net_fd_t;
#define NET_BAD_FD (-1)
#define net_sock_close close
#define net_poll poll
static int net_sys_init(void) { return 1; }
static int net_nonblock(net_fd_t s) { int fl = fcntl(s, F_GETFL, 0); return fcntl(s, F_SETFL, fl | O_NONBLOCK); }
static int net_would_block(void) { return errno == EINPROGRESS; }
static int net_intr(void) { return errno == EINTR; }
static int net_again(void) { return errno == EAGAIN; }
#endif
#ifndef RUU_NET_ALLOW
#define RUU_NET_ALLOW ""
#endif
#define NET_TIMEOUT_MS 10000
#define NET_MAX_REPLY (16 * 1024 * 1024)
static RUU_TLS char g_net_msg[600];
static char* net_err(const char* code, const char* fmt, const char* a, int b) {
  snprintf(g_net_msg, sizeof g_net_msg, fmt, a, b);
  return std_err(code, g_net_msg);
}
static int net_valid_utf8(const unsigned char* s, size_t n) {
  size_t i = 0;
  while (i < n) {
    unsigned char c = s[i];
    if (c < 0x80) { i++; continue; }
    size_t k; unsigned char lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) k = 1;
    else if (c >= 0xE0 && c <= 0xEF) { k = 2; if (c == 0xE0) lo = 0xA0; if (c == 0xED) hi = 0x9F; }
    else if (c >= 0xF0 && c <= 0xF4) { k = 3; if (c == 0xF0) lo = 0x90; if (c == 0xF4) hi = 0x8F; }
    else return 0;
    if (i + 1 >= n || s[i + 1] < lo || s[i + 1] > hi) return 0;
    for (size_t j = 2; j <= k; j++) if (i + j >= n || (s[i + j] & 0xC0) != 0x80) return 0;
    i += k + 1;
  }
  return 1;
}
#if !defined(_WIN32) && !defined(CLOCK_MONOTONIC)
#define CLOCK_MONOTONIC 1
#endif
static long long net_now_ms(void) {
#if defined(_WIN32)
  return (long long)GetTickCount64(); // monotonic milliseconds; there is no POSIX clock on Windows
#else
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (long long)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
#endif
}
// Waits for the fd, but never past the call's total deadline, so a server that trickles
// bytes cannot hold the call open longer than NET_TIMEOUT_MS in all.
static int net_wait(net_fd_t fd, short ev, long long deadline) {
  struct pollfd p; p.fd = fd; p.events = ev; p.revents = 0;
  for (;;) {
    long long left = deadline - net_now_ms();
    if (left <= 0) return 0;
    int r = net_poll(&p, 1, (int)left);
    if (r < 0 && net_intr()) continue;
    return r;
  }
}
// The wait on the socket itself, per request: SO_RCVTIMEO bounds a single blocking recv and
// SO_SNDTIMEO a single blocking send. net_wait's deadline bounds the call between polls, and this
// bounds the one blocking call that a poll cannot interrupt, which is the case a phone app hangs on
// when the connect succeeds and the first byte never arrives.
static void net_set_wait(net_fd_t fd, long long ms) {
  if (ms < 1) ms = 1;
#if defined(_WIN32)
  DWORD tv = (DWORD)(ms > 0x7fffffffLL ? 0x7fffffff : ms);
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, (const char*)&tv, sizeof tv);
  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, (const char*)&tv, sizeof tv);
#else
  struct timeval tv;
  tv.tv_sec = (long)(ms / 1000);
  tv.tv_usec = (long)((ms % 1000) * 1000);
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
#endif
}
#ifdef RUU_NET_TLS
// ---- TLS for net:: https (vendored BearSSL; full chain + hostname validation) ----
#include "bearssl.h"
#ifdef RUU_ANDROID
extern struct dirent* readdir(DIR*);
extern int closedir(DIR*);
#define RUU_DIR DIR*
#define ruu_dirent struct dirent
#else
#include <dirent.h>
typedef struct dirent ruu_dirent;
#define RUU_DIR DIR*
#endif
// BearSSL's engine references the system seeder when it needs entropy; we
// inject /dev/urandom bytes ourselves, so the seeder (excluded sysrng.c) is a stub.
br_prng_seeder br_prng_seeder_system(const char** name) { if (name) *name = "none"; return (br_prng_seeder)0; }
// /dev/urandom: every Android version has it (getrandom needs API 28).
static int tls_entropy(unsigned char* out, size_t n) {
  FILE* f = fopen("/dev/urandom", "rb");
  if (!f) return 0;
  size_t r = fread(out, 1, n, f);
  fclose(f);
  return r == n;
}
static br_x509_trust_anchor* g_tas = NULL;
static unsigned char (*g_ta_dn)[1024] = NULL;
static unsigned char** g_ta_cert = NULL;
static size_t g_tas_n = 0;
static int g_tas_ready = 0;
static unsigned char* pem_cert_der(const char* s, size_t sl, size_t* outlen) {
  static const char B[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const char* b = strstr(s, "-----BEGIN CERTIFICATE-----");
  if (!b) return NULL;
  b += 27;
  const char* e = strstr(b, "-----END CERTIFICATE-----");
  if (!e || e > s + sl) return NULL;
  unsigned char* out = (unsigned char*)malloc(sl ? sl : 1);
  size_t n = 0; unsigned acc = 0; int bits = 0;
  for (const char* p = b; p < e; p++) {
    const char* q = strchr(B, *p);
    if (!q) continue;
    acc = (acc << 6) | (unsigned)(q - B); bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (unsigned char)(acc >> bits); }
  }
  *outlen = n; return out;
}
struct ruu_dn_vec { unsigned char buf[1024]; size_t n; int bad; };
static void ruu_dn_append(void* ctx, const void* buf, size_t len) {
  struct ruu_dn_vec* v = (struct ruu_dn_vec*)ctx;
  if (v->n + len > sizeof v->buf) { v->bad = 1; return; }
  memcpy(v->buf + v->n, buf, len); v->n += len;
}
static void ta_load_dir(const char* dir) {
  RUU_DIR d = opendir(dir);
  if (!d) return;
  ruu_dirent* de;
  while ((de = readdir(d)) != NULL) {
    if (de->d_name[0] == '.') continue;
    char path[600];
    snprintf(path, sizeof path, "%s/%s", dir, de->d_name);
    FILE* f = fopen(path, "rb");
    if (!f) continue;
    unsigned char* buf = (unsigned char*)malloc(70000);
    size_t n = fread(buf, 1, 70000, f);
    fclose(f);
    size_t dl = 0;
    unsigned char* der = pem_cert_der((const char*)buf, n, &dl);
    free(buf);
    if (!der || dl == 0) { free(der); continue; }
    struct ruu_dn_vec v; v.n = 0; v.bad = 0;
    br_x509_decoder_context dc;
    br_x509_decoder_init(&dc, ruu_dn_append, &v);
    br_x509_decoder_push(&dc, der, dl);
    const br_x509_pkey* pk = br_x509_decoder_get_pkey(&dc);
    if (!pk || v.bad || v.n == 0) { free(der); continue; }
    br_x509_trust_anchor* nt = (br_x509_trust_anchor*)realloc(g_tas, (g_tas_n + 1) * sizeof *g_tas);
    if (!nt) { free(der); continue; }
    g_tas = nt;
    unsigned char (*nd)[1024] = (unsigned char (*)[1024])realloc(g_ta_dn, (g_tas_n + 1) * 1024);
    if (!nd) { free(der); continue; }
    g_ta_dn = nd;
    for (size_t i = 0; i < g_tas_n; i++) g_tas[i].dn.data = g_ta_dn[i]; /* realloc may have moved the block */
    unsigned char** nc = (unsigned char**)realloc(g_ta_cert, (g_tas_n + 1) * sizeof *g_ta_cert);
    if (!nc) { free(der); continue; }
    g_ta_cert = nc;
    /* deep-copy the public key: the decoder's pkey points into its own
       internal buffer, which dies when this function returns. */
    size_t klen = 0;
    if ((pk->key_type & 0x0F) == BR_KEYTYPE_RSA) klen = pk->key.rsa.nlen + pk->key.rsa.elen;
    else if ((pk->key_type & 0x0F) == BR_KEYTYPE_EC) klen = pk->key.ec.qlen;
    unsigned char* kbuf = klen ? (unsigned char*)malloc(klen) : NULL;
    if (klen && !kbuf) { free(der); continue; }
    memcpy(g_ta_dn[g_tas_n], v.buf, v.n);
    g_ta_cert[g_tas_n] = der;
    g_tas[g_tas_n].dn.data = g_ta_dn[g_tas_n];
    g_tas[g_tas_n].dn.len = v.n;
    g_tas[g_tas_n].flags = br_x509_decoder_isCA(&dc) ? BR_X509_TA_CA : 0;
    g_tas[g_tas_n].pkey = *pk;
    if ((pk->key_type & 0x0F) == BR_KEYTYPE_RSA) {
      memcpy(kbuf, pk->key.rsa.n, pk->key.rsa.nlen);
      memcpy(kbuf + pk->key.rsa.nlen, pk->key.rsa.e, pk->key.rsa.elen);
      g_tas[g_tas_n].pkey.key.rsa.n = kbuf;
      g_tas[g_tas_n].pkey.key.rsa.e = kbuf + pk->key.rsa.nlen;
    } else if ((pk->key_type & 0x0F) == BR_KEYTYPE_EC) {
      memcpy(kbuf, pk->key.ec.q, pk->key.ec.qlen);
      g_tas[g_tas_n].pkey.key.ec.q = kbuf;
    }
    g_tas_n++;
  }
  closedir(d);
}
static int tls_ready(void) {
  if (g_tas_ready) return g_tas_n > 0;
  g_tas_ready = 1;
  const char* d = getenv("RUU_TLS_CA_DIR");
  if (d && *d) ta_load_dir(d);
#ifdef __ANDROID__
  if (!g_tas_n) ta_load_dir("/system/etc/security/cacerts");
#endif
  if (!g_tas_n) ta_load_dir("/etc/ssl/certs");
  return g_tas_n > 0;
}
static long long g_tls_deadline;
static int fd_low_read(void* ctx, unsigned char* buf, size_t len) {
  net_fd_t fd = (net_fd_t)(intptr_t)ctx;
  for (;;) {
    ssize_t k = recv(fd, (char*)buf, len, 0);
    if (k > 0) return (int)k;
    if (k == 0) return -1;
    if (net_intr() || net_again()) { if (net_wait(fd, POLLIN, g_tls_deadline) <= 0) return -1; continue; }
    return -1;
  }
}
static int fd_low_write(void* ctx, const unsigned char* buf, size_t len) {
  net_fd_t fd = (net_fd_t)(intptr_t)ctx;
  for (;;) {
#ifdef MSG_NOSIGNAL
    ssize_t k = send(fd, (const char*)buf, len, MSG_NOSIGNAL);
#else
    ssize_t k = send(fd, (const char*)buf, len, 0);
#endif
    if (k >= 0) return (int)k;
    if (net_intr() || net_again()) { if (net_wait(fd, POLLOUT, g_tls_deadline) <= 0) return -1; continue; }
    return -1;
  }
}
// ---- host name matching for an IP literal ----
// BearSSL's minimal validator matches Subject Alt Name dNSName entries only (x509_minimal.c:
// "for the EE, dNSName names are matched"), so a certificate that carries the address the
// modern way, as an iPAddress GeneralName, is refused. For a url whose host is an IPv4
// literal this client therefore does the SAN check itself: the chain is still validated by
// BearSSL (signatures, validity, anchors), and the leaf certificate's iPAddress entries are
// compared here. The wrapper below sits in front of the minimal validator to keep a copy of
// the leaf certificate and to fail the handshake when no entry matches.
static int net_host_is_ipv4(const char* host, unsigned char out[4]) {
  unsigned v[4]; int part = 0; size_t n = 0; unsigned cur = 0; int digits = 0;
  for (const char* p = host; ; p++) {
    if (*p >= '0' && *p <= '9') {
      cur = cur * 10 + (unsigned)(*p - '0');
      if (++digits > 3 || cur > 255) return 0;
    } else if (*p == '.' || *p == 0) {
      if (!digits) return 0;
      v[part++] = cur; cur = 0; digits = 0;
      if (*p == 0) break;
      if (part > 3) return 0;
    } else return 0;
    n++;
  }
  if (part != 4) return 0;
  for (int i = 0; i < 4; i++) out[i] = (unsigned char)v[i];
  return 1;
}
// One DER TLV. Returns 0 on a malformed or truncated element.
static int der_tlv(const unsigned char* p, const unsigned char* end, int* tag, const unsigned char** val, size_t* len) {
  if (p >= end) return 0;
  int t = *p++;
  size_t l;
  if (p >= end) return 0;
  if ((*p & 0x80) == 0) { l = *p++; }
  else {
    int nb = *p++ & 0x7f;
    if (nb < 1 || nb > 4 || (size_t)(end - p) < (size_t)nb) return 0;
    l = 0;
    for (int i = 0; i < nb; i++) l = (l << 8) | *p++;
  }
  if ((size_t)(end - p) < l) return 0;
  *tag = t; *val = p; *len = l;
  return 1;
}
// 1 when the leaf certificate carries this IPv4 address as an iPAddress SAN.
static int cert_ip_san_match(const unsigned char* der, size_t derlen, const unsigned char ip[4]) {
  const unsigned char* end = der + derlen;
  int tag; const unsigned char* v; size_t n;
  const unsigned char* p = der;
  if (!der_tlv(p, end, &tag, &v, &n) || tag != 0x30) return 0;      // Certificate
  const unsigned char* cend = v + n; p = v;
  if (!der_tlv(p, cend, &tag, &v, &n) || tag != 0x30) return 0;      // tbsCertificate
  const unsigned char* tend = v + n; p = v;
  // optional [0] version, then serial, signature, issuer, validity, subject, spki
  if (!der_tlv(p, tend, &tag, &v, &n)) return 0;
  if (tag == 0xA0) p = v + n;              // version
  for (int i = 0; i < 6; i++) {
    if (!der_tlv(p, tend, &tag, &v, &n)) return 0;
    p = v + n;
  }
  // whatever is left: [1]/[2] unique ids and [3] extensions
  while (p < tend) {
    if (!der_tlv(p, tend, &tag, &v, &n)) return 0;
    if (tag == 0xA3) {
      const unsigned char* xend = v + n; const unsigned char* q = v;
      int t2; const unsigned char* seq; size_t sl;
      if (!der_tlv(q, xend, &t2, &seq, &sl) || t2 != 0x30) return 0;
      const unsigned char* send = seq + sl; const unsigned char* e = seq;
      while (e < send) {
        int t3; const unsigned char* ext; size_t el;
        if (!der_tlv(e, send, &t3, &ext, &el) || t3 != 0x30) return 0;
        const unsigned char* eend = ext + el; const unsigned char* f = ext;
        int t4; const unsigned char* oid; size_t ol;
        if (!der_tlv(f, eend, &t4, &oid, &ol) || t4 != 0x06) return 0;
        f = oid + ol;
        int is_san = ol == 3 && oid[0] == 0x55 && oid[1] == 0x1D && oid[2] == 0x11;
        while (f < eend) {
          int t5; const unsigned char* fv; size_t fl;
          if (!der_tlv(f, eend, &t5, &fv, &fl)) return 0;
          f = fv + fl;
          if (!is_san || t5 != 0x04) continue;
          int t6; const unsigned char* gs; size_t gl;
          if (!der_tlv(fv, fv + fl, &t6, &gs, &gl) || t6 != 0x30) continue;
          const unsigned char* gend = gs + gl; const unsigned char* g = gs;
          while (g < gend) {
            int t7; const unsigned char* gv; size_t gl2;
            if (!der_tlv(g, gend, &t7, &gv, &gl2)) break;
            g = gv + gl2;
            if (t7 == 0x87 && gl2 == 4 && memcmp(gv, ip, 4) == 0) return 1;
          }
        }
        e = eend;
      }
      return 0;
    }
    p = v + n;
  }
  return 0;
}
// Wrapper X.509 engine: forwards everything to the minimal validator and, in ip mode, keeps
// the leaf certificate and requires an iPAddress SAN match.
typedef struct {
  const br_x509_class *vtable;   /* must stay first: the engine holds a pointer to it */
  br_x509_minimal_context mc;
  unsigned char leaf[4096];
  size_t leaf_len;
  int leaf_bad;
  int leaf_seen;
  int ip_mode;
  unsigned char ip[4];
  int ip_ok;
} ruu_x509;
static void ruu_x509_start_chain(const br_x509_class **ctx, const char* server_name) {
  ruu_x509* x = (ruu_x509*)ctx;
  x->leaf_seen = 0; x->leaf_len = 0; x->leaf_bad = 0; x->ip_ok = 0;
  br_x509_minimal_vtable.start_chain((const br_x509_class**)&x->mc, server_name);
}
static void ruu_x509_start_cert(const br_x509_class **ctx, uint32_t length) {
  ruu_x509* x = (ruu_x509*)ctx;
  if (!x->leaf_seen) { x->leaf_len = 0; x->leaf_bad = 0; if ((size_t)length > sizeof x->leaf) x->leaf_bad = 1; }
  br_x509_minimal_vtable.start_cert((const br_x509_class**)&x->mc, length);
}
static void ruu_x509_append(const br_x509_class **ctx, const unsigned char* buf, size_t len) {
  ruu_x509* x = (ruu_x509*)ctx;
  if (!x->leaf_seen && !x->leaf_bad) {
    if (x->leaf_len + len > sizeof x->leaf) x->leaf_bad = 1;
    else { memcpy(x->leaf + x->leaf_len, buf, len); x->leaf_len += len; }
  }
  br_x509_minimal_vtable.append((const br_x509_class**)&x->mc, buf, len);
}
static void ruu_x509_end_cert(const br_x509_class **ctx) {
  ruu_x509* x = (ruu_x509*)ctx;
  if (!x->leaf_seen) {
    x->leaf_seen = 1;
    if (x->ip_mode) x->ip_ok = !x->leaf_bad && cert_ip_san_match(x->leaf, x->leaf_len, x->ip);
  }
  br_x509_minimal_vtable.end_cert((const br_x509_class**)&x->mc);
}
static unsigned ruu_x509_end_chain(const br_x509_class **ctx) {
  ruu_x509* x = (ruu_x509*)ctx;
  unsigned r = br_x509_minimal_vtable.end_chain((const br_x509_class**)&x->mc);
  if (r != 0) return r;
  if (x->ip_mode && !x->ip_ok) return BR_ERR_X509_BAD_SERVER_NAME;
  return 0;
}
static const br_x509_pkey* ruu_x509_get_pkey(const br_x509_class* const* ctx, unsigned* usages) {
  ruu_x509* x = (ruu_x509*)ctx;
  return br_x509_minimal_vtable.get_pkey((const br_x509_class* const*)&x->mc, usages);
}
static const br_x509_class ruu_x509_vtable = {
  sizeof(ruu_x509),
  ruu_x509_start_chain,
  ruu_x509_start_cert,
  ruu_x509_append,
  ruu_x509_end_cert,
  ruu_x509_end_chain,
  ruu_x509_get_pkey
};
#endif
// The transport, and nothing more: the reply bytes exactly as they arrived, status line and
// headers included, with no judgement about the status, the framing or the encoding. NULL on
// success with *out/*outn set, an error Result otherwise. net_call below adds the checks the
// string api promises; net::_fetch_raw hands the same bytes to compiler/stdruu/http.ruu, so the
// reply is read in one place instead of once per backend.
static char* net_fetch_raw(const char* method, const char* url, const char* body, long long timeout_ms, unsigned char** out, size_t* outn) {
  const char* p = url;
  char scheme[32]; size_t sl = 0;
  if (!((p[0] >= 'A' && p[0] <= 'Z') || (p[0] >= 'a' && p[0] <= 'z'))) return std_err("net::bad_url", "the url must look like http://host[:port]/path");
  while ((p[sl] >= 'A' && p[sl] <= 'Z') || (p[sl] >= 'a' && p[sl] <= 'z') || (p[sl] >= '0' && p[sl] <= '9') || p[sl] == '+' || p[sl] == '.' || p[sl] == '-') sl++;
  if (!(p[sl] == ':' && p[sl + 1] == '/' && p[sl + 2] == '/')) return std_err("net::bad_url", "the url must look like http://host[:port]/path");
  {
    size_t m = sl < 31 ? sl : 31;
    for (size_t i = 0; i < m; i++) { char c = p[i]; scheme[i] = (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }
    scheme[m] = 0;
  }
  int use_tls = 0;
  if (strcmp(scheme, "https") == 0) {
#ifdef RUU_NET_TLS
    use_tls = 1;
#else
    return std_err("net::unsupported_scheme", "https is not supported: this build has no TLS (build with --net-allow), and a request is never downgraded to http");
#endif
  } else if (sl > 31 || strcmp(scheme, "http") != 0) {
    return net_err("net::unsupported_scheme", "the scheme '%s' is not supported, only http and https", scheme, 0);
  }
  const char* auth = p + sl + 3;
  size_t al = 0;
  while (auth[al] && auth[al] != '/' && auth[al] != '?' && auth[al] != '#') al++;
  const char* path = auth + al;
  size_t pl = 0;
  while (path[pl] && path[pl] != '#') pl++;
  char host[256]; size_t hl = 0;
  while (hl < al && ((auth[hl] >= 'A' && auth[hl] <= 'Z') || (auth[hl] >= 'a' && auth[hl] <= 'z') || (auth[hl] >= '0' && auth[hl] <= '9') || auth[hl] == '.' || auth[hl] == '-')) hl++;
  if (hl == 0 || hl > 253) return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port");
  for (size_t i = 0; i < hl; i++) { char c = auth[i]; host[i] = (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }
  host[hl] = 0;
  int port = use_tls ? 443 : 80;
  if (hl < al) {
    if (auth[hl] != ':') return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port");
    size_t dl = al - hl - 1;
    if (dl < 1 || dl > 5) return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port");
    long v = 0;
    for (size_t i = 0; i < dl; i++) { char c = auth[hl + 1 + i]; if (c < '0' || c > '9') return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port"); v = v * 10 + (c - '0'); }
    if (v < 1 || v > 65535) return std_err("net::bad_url", "the port must be 1..65535");
    port = (int)v;
  }
  char* pbuf = (char*)malloc(pl + 2);
  size_t o = 0;
  if (pl == 0) { pbuf[o++] = '/'; }
  else { if (path[0] == '?') pbuf[o++] = '/'; memcpy(pbuf + o, path, pl); o += pl; }
  pbuf[o] = 0;
  for (size_t i = 0; i < o; i++) { unsigned char c = (unsigned char)pbuf[i]; if (c <= 0x20 || c >= 0x7f) { free(pbuf); return std_err("net::bad_url", "the path contains a space, control or non-ASCII character"); } }
  const char* allow = RUU_NET_ALLOW;
  int ok = 0;
  while (*allow) {
    const char* e = allow; while (*e && *e != ',') e++;
    if ((size_t)(e - allow) == hl && memcmp(allow, host, hl) == 0) ok = 1;
    allow = *e ? e + 1 : e;
  }
  if (!ok) { free(pbuf); snprintf(g_net_msg, sizeof g_net_msg, "host not allowed: %s (allow it with --net-allow=%s)", host, host); return std_err("net::denied", g_net_msg); }
  size_t bl = body ? strlen(body) : 0;
  char hosthdr[300];
  if (port == 80) snprintf(hosthdr, sizeof hosthdr, "%s", host); else snprintf(hosthdr, sizeof hosthdr, "%s:%d", host, port);
  size_t cap = o + strlen(method) + strlen(hosthdr) + bl + 300;
  char* req = (char*)malloc(cap);
  int rl = snprintf(req, cap, "%s %s HTTP/1.0\r\nHost: %s\r\nUser-Agent: ruu\r\nConnection: close\r\n", method, pbuf, hosthdr);
  if (body) rl += snprintf(req + rl, cap - (size_t)rl, "Content-Type: text/plain; charset=utf-8\r\nContent-Length: %zu\r\n", bl);
  rl += snprintf(req + rl, cap - (size_t)rl, "\r\n");
  if (bl) { memcpy(req + rl, body, bl); rl += (int)bl; }
  free(pbuf);
  char pstr[8]; snprintf(pstr, sizeof pstr, "%d", port);
  struct addrinfo hints; memset(&hints, 0, sizeof hints);
  hints.ai_family = AF_UNSPEC; hints.ai_socktype = SOCK_STREAM;
  struct addrinfo* res = NULL;
  net_fd_t fd = NET_BAD_FD; int timedout = 0;
  long long deadline = net_now_ms() + timeout_ms;
  if (!net_sys_init()) { free(req); free(pbuf); return net_err("net::connect", "could not initialize sockets for %s:%d", host, port); }
  if (getaddrinfo(host, pstr, &hints, &res) == 0) {
    for (struct addrinfo* a = res; a && fd == NET_BAD_FD; a = a->ai_next) {
      net_fd_t s = socket(a->ai_family, a->ai_socktype, a->ai_protocol);
      if (s == NET_BAD_FD) continue;
      (void)net_nonblock(s);
      int c = connect(s, a->ai_addr, a->ai_addrlen);
      if (c != 0 && (net_would_block() || net_again())) { // POSIX: EINPROGRESS; Windows: WSAEWOULDBLOCK
        int w = net_wait(s, POLLOUT, deadline);
        if (w == 0) { timedout = 1; net_sock_close(s); continue; }
        int se = 0; socklen_t sz = sizeof se;
        if (w < 0 || getsockopt(s, SOL_SOCKET, SO_ERROR, (char*)&se, &sz) != 0 || se != 0) { net_sock_close(s); continue; }
        c = 0;
      }
      if (c != 0) { net_sock_close(s); continue; }
      fd = s;
    }
    freeaddrinfo(res);
  }
  if (fd == NET_BAD_FD) {
    free(req);
    if (timedout) { snprintf(g_net_msg, sizeof g_net_msg, "no complete response within %lld ms", timeout_ms); return std_err("std::timeout", g_net_msg); }
#if defined(_WIN32)
    { char cb[300]; snprintf(cb, sizeof cb, "could not connect to %s:%d (WSAGetLastError %d)", host, port, WSAGetLastError()); return std_err("net::connect", cb); }
#endif
    return net_err("net::connect", "could not connect to %s:%d", host, port);
  }
  net_set_wait(fd, deadline - net_now_ms());
  int failed = 0;
  size_t sent = 0;
#ifdef RUU_NET_TLS
  br_ssl_client_context sc;
  ruu_x509 xc;
  br_sslio_context ioc;
  unsigned char* iobuf = NULL;
  int ip_host = 0;
  if (use_tls) {
    if (!tls_ready()) { net_sock_close(fd); free(req); return std_err("net::tls", "no trust anchors found (set RUU_TLS_CA_DIR)"); }
    iobuf = (unsigned char*)malloc(BR_SSL_BUFSIZE_BIDI);
    memset(&xc, 0, sizeof xc);
    xc.vtable = &ruu_x509_vtable;
    br_ssl_client_init_full(&sc, &xc.mc, g_tas, g_tas_n);
    br_ssl_engine_set_x509(&sc.eng, &xc.vtable);
    ip_host = net_host_is_ipv4(host, xc.ip);
    if (ip_host) xc.ip_mode = 1;
    unsigned char seed[32];
    if (!tls_entropy(seed, sizeof seed)) { free(iobuf); net_sock_close(fd); free(req); return std_err("net::tls", "no OS entropy for TLS"); }
    br_ssl_engine_inject_entropy(&sc.eng, seed, sizeof seed);
    br_ssl_engine_set_buffer(&sc.eng, iobuf, BR_SSL_BUFSIZE_BIDI, 1);
    g_tls_deadline = deadline;
    if (!br_ssl_client_reset(&sc, ip_host ? NULL : host, 0)) { failed = 1; }
    else br_sslio_init(&ioc, &sc.eng, fd_low_read, (void*)(intptr_t)fd, fd_low_write, (void*)(intptr_t)fd);
  }
  if (use_tls && !failed) {
    if (br_sslio_write_all(&ioc, req, (size_t)rl) < 0 || br_sslio_flush(&ioc) < 0) failed = 1;
  } else if (!use_tls)
#endif
  while (sent < (size_t)rl) {
    if (net_wait(fd, POLLOUT, deadline) <= 0) { failed = 1; break; }
#ifdef MSG_NOSIGNAL
    ssize_t k = send(fd, req + sent, (size_t)rl - sent, MSG_NOSIGNAL);
#else
    ssize_t k = send(fd, req + sent, (size_t)rl - sent, 0);
#endif
    if (k < 0) { if (net_intr() || net_again()) continue; failed = 1; break; }
    sent += (size_t)k;
  }
  free(req);
  unsigned char* buf = (unsigned char*)malloc(65536);
  size_t n = 0, bcap = 65536;
  int toobig = 0;
  while (!failed) {
    int w = net_wait(fd, POLLIN, deadline);
    if (w == 0) { net_sock_close(fd); free(buf); snprintf(g_net_msg, sizeof g_net_msg, "no complete response within %lld ms", timeout_ms); return std_err("std::timeout", g_net_msg); }
    if (w < 0) { failed = 1; break; }
    if (n + 65536 > bcap) { bcap *= 2; buf = (unsigned char*)realloc(buf, bcap); }
#ifdef RUU_NET_TLS
    ssize_t k = use_tls ? br_sslio_read(&ioc, buf + n, 65536) : recv(fd, (char*)(buf + n), 65536, 0);
#else
    ssize_t k = recv(fd, (char*)(buf + n), 65536, 0);
#endif
    if (k < 0) {
#ifdef RUU_NET_TLS
      if (use_tls) { int te = br_ssl_engine_last_error(&sc.eng); if (te == BR_ERR_OK || (te == BR_ERR_IO && n > 0)) break; failed = 1; break; }
#endif
      if (net_intr() || net_again()) continue; failed = 1; break;
    }
    if (k == 0) break;
    n += (size_t)k;
    if (n > NET_MAX_REPLY) { toobig = 1; break; }
  }
  net_sock_close(fd);
#ifdef RUU_NET_TLS
  if (use_tls && failed) {
    int te = br_ssl_engine_last_error(&sc.eng);
    free(iobuf); free(buf);
    // Two sentences, the same ones the interpreter and the js backend say, so a program reads the
    // same failure whichever backend ran it. BearSSL does separate the two: an X.509 range error or
    // a name mismatch is the certificate, anything else is the handshake itself. The engine's number
    // is not in the message - it is a vendor's internal code, exposed nowhere else, that the other
    // backends cannot produce, and no program can act on it.
    // The validator's own code decides, not the engine's: when the chain or the name is refused the
    // engine reports whatever the failure looked like from outside (often a plain IO error, because
    // the client aborts the handshake), while xc.mc.err carries the X.509 code that says why. Zero
    // means the validator never rejected anything, so the failure was the handshake itself.
    (void)te;
    if (xc.mc.err != 0) {
      snprintf(g_net_msg, sizeof g_net_msg, "the certificate for %s:%d was rejected", host, port);
      return std_err("net::tls", g_net_msg);
    }
    snprintf(g_net_msg, sizeof g_net_msg, "the TLS handshake with %s:%d failed", host, port);
    return std_err("net::tls", g_net_msg);
  }
  free(iobuf);
#endif
  if (toobig) { free(buf); return std_err("net::too_large", "the reply is over 16 MiB"); }
  if (failed) { free(buf); return net_err("net::connect", "could not connect to %s:%d", host, port); }
  *out = buf;
  *outn = n;
  return NULL;
}

// The string api the public net:: functions promise: the body of a 2xx reply as text, and a
// stable error code for everything else. The bytes come from net_fetch_raw above; every
// judgement about them is here.
static char* net_call(const char* method, const char* url, const char* body, long long timeout_ms) {
  unsigned char* buf = NULL;
  size_t n = 0;
  char* early = net_fetch_raw(method, url, body, timeout_ms, &buf, &n);
  if (early) return early;
  size_t at = 0; int found = 0;
  for (size_t i = 0; i + 3 < n; i++) if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10) { at = i; found = 1; break; }
  if (!found) { free(buf); return std_err("net::protocol", "the reply is not an HTTP response"); }
  size_t le = 0;
  while (le + 1 < n && !(buf[le] == 13 && buf[le + 1] == 10)) le++;
  const unsigned char* ln = buf;
  int good = le >= 12 && memcmp(ln, "HTTP/1.", 7) == 0 && (ln[7] == '0' || ln[7] == '1') && ln[8] == ' '
    && ln[9] >= '0' && ln[9] <= '9' && ln[10] >= '0' && ln[10] <= '9' && ln[11] >= '0' && ln[11] <= '9' && (le == 12 || ln[12] == ' ');
  if (!good) { free(buf); return std_err("net::protocol", "the reply is not an HTTP response"); }
  int code = (ln[9] - '0') * 100 + (ln[10] - '0') * 10 + (ln[11] - '0');
  if (code < 200 || code > 299) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "HTTP %d", code); return std_err("net::status", g_net_msg); }
  {
    // The body is read to connection close, so a chunked reply would leak its framing into it.
    size_t ls = le + 2;
    while (ls < at) {
      size_t lf = ls;
      while (lf < at && !(buf[lf] == 13 && buf[lf + 1] == 10)) lf++;
      if (lf - ls >= 18 && strncasecmp((const char*)buf + ls, "transfer-encoding:", 18) == 0) {
        for (size_t q = ls + 18; q + 7 <= lf; q++) {
          if (strncasecmp((const char*)buf + q, "chunked", 7) == 0) { free(buf); return std_err("net::protocol", "the reply uses chunked transfer-encoding, which this client does not support"); }
        }
      }
      ls = lf + 2;
    }
  }
  const unsigned char* bd = buf + at + 4;
  size_t bn = n - (at + 4);
  if (memchr(bd, 0, bn) || !net_valid_utf8(bd, bn)) { free(buf); return std_err("net::not_utf8", "the body is not valid UTF-8 text without NUL bytes"); }
  size_t from = (bn >= 3 && bd[0] == 0xEF && bd[1] == 0xBB && bd[2] == 0xBF) ? 3 : 0;
  char* t = dup_range((const char*)bd + from, bn - from);
  free(buf);
  return std_ok_ptr(t);
}
// A wait is a whole number of milliseconds in 1..600000, checked before any socket is opened, so a
// bad wait is std::bad_arg and never a silent fall back to the 10 second default.
#define RUU_NET_WAIT_OK(ms) ((ms) >= 1 && (ms) <= 600000)
static char* net_bad_wait(void) { return std_err("std::bad_arg", "the timeout must be a whole number of milliseconds from 1 to 600000"); }
char* ruu_std_net_http_get(const char* url) { return net_call("GET", url, NULL, NET_TIMEOUT_MS); }
char* ruu_std_net_https_get(const char* url) { return net_call("GET", url, NULL, NET_TIMEOUT_MS); }
char* ruu_std_net_http_post(const char* url, const char* body) { return net_call("POST", url, body, NET_TIMEOUT_MS); }
char* ruu_std_net_http_get_ms(const char* url, int64_t ms) { if (!RUU_NET_WAIT_OK(ms)) return net_bad_wait(); return net_call("GET", url, NULL, (long long)ms); }
char* ruu_std_net_https_get_ms(const char* url, int64_t ms) { if (!RUU_NET_WAIT_OK(ms)) return net_bad_wait(); return net_call("GET", url, NULL, (long long)ms); }
char* ruu_std_net_http_post_ms(const char* url, const char* body, int64_t ms) { if (!RUU_NET_WAIT_OK(ms)) return net_bad_wait(); return net_call("POST", url, body, (long long)ms); }
// The raw reply for the http module: bytes, status line and headers included, exactly as they
// arrived. The method is one of GET and POST, and a GET has no body whatever the caller passed.
char* ruu_std_net_fetch_raw(const char* method, const char* url, const char* body, int64_t ms) {
  if (!RUU_NET_WAIT_OK(ms)) return net_bad_wait();
  if (strcmp(method, "GET") == 0) body = NULL;
  else if (strcmp(method, "POST") != 0) return std_err("std::bad_arg", "the method must be GET or POST");
  unsigned char* buf = NULL;
  size_t n = 0;
  char* e = net_fetch_raw(method, url, body, (long long)ms, &buf, &n);
  if (e) return e;
  char* out = (char*)malloc(8 + n);
  if (!out) { free(buf); return std_err("std::bad_alloc", "out of memory holding the reply"); }
  int64_t len = (int64_t)n;
  memcpy(out, &len, 8);
  memcpy(out + 8, buf, n);
  free(buf);
  return std_ok_ptr(out);
}

// ---- net::tcp_*, net::ws_*, net::dns_resolve: interactive sockets (native targets only) ----
// Default deny, same as http: a host must be named with --net-allow. Sockets are tracked and
// closed at exit like the other manual handles. ws is the client side of RFC 6455 over plain
// ws:// and wss:// (wss runs the same framing over the BearSSL client).
#define RUU_NET_MAX_FD 64
static void ws_tls_drop(net_fd_t fd);
static int net_write_n(net_fd_t fd, const unsigned char* d, size_t n, long long deadline);
static int net_read_n(net_fd_t fd, unsigned char* out, size_t n, long long deadline);
static net_fd_t g_net_fds[RUU_NET_MAX_FD];
static void net_close_all(void) { for (int i = 0; i < RUU_NET_MAX_FD; i++) if (g_net_fds[i]) { ws_tls_drop(g_net_fds[i]); net_sock_close(g_net_fds[i]); g_net_fds[i] = 0; } }
static int net_reg(net_fd_t fd) { ruu_handles_arm(); for (int i = 0; i < RUU_NET_MAX_FD; i++) if (!g_net_fds[i]) { g_net_fds[i] = fd; return 0; } return -1; }
static void net_unreg(net_fd_t fd) { for (int i = 0; i < RUU_NET_MAX_FD; i++) if (g_net_fds[i] == fd) { g_net_fds[i] = 0; return; } }

// Bytes that arrive in the same read as the websocket handshake reply belong to the first frame.
// A server that writes the 101 and then a greeting often gets both into one segment; discarding
// the tail of that read lost the greeting, and the next ws_recv waited for a message that had
// already arrived (a 10 s timeout that only showed up on a loaded machine). The tail is kept per
// socket here and handed back to ws_read_n before any further read.
#define RUU_WS_PUSH_MAX 16
static int g_ws_push_used[RUU_WS_PUSH_MAX];
static net_fd_t g_ws_push_fd[RUU_WS_PUSH_MAX];
static unsigned char* g_ws_push_buf[RUU_WS_PUSH_MAX];
static size_t g_ws_push_len[RUU_WS_PUSH_MAX], g_ws_push_off[RUU_WS_PUSH_MAX];
static int ws_push_slot(net_fd_t fd) {
  for (int i = 0; i < RUU_WS_PUSH_MAX; i++) if (g_ws_push_used[i] && g_ws_push_fd[i] == fd) return i;
  return -1;
}
static void ws_push_clear(net_fd_t fd) {
  int i = ws_push_slot(fd);
  if (i < 0) return;
  free(g_ws_push_buf[i]);
  g_ws_push_buf[i] = NULL; g_ws_push_len[i] = 0; g_ws_push_off[i] = 0; g_ws_push_used[i] = 0;
}
static void ws_push_set(net_fd_t fd, const unsigned char* d, size_t n) {
  ws_push_clear(fd);
  if (n == 0) return;
  int i = -1;
  for (int k = 0; k < RUU_WS_PUSH_MAX; k++) if (!g_ws_push_used[k]) { i = k; break; }
  if (i < 0) return; // no slot: the frame is read from the socket instead, never silently dropped
  unsigned char* b = (unsigned char*)malloc(n);
  if (!b) return;
  memcpy(b, d, n);
  g_ws_push_used[i] = 1; g_ws_push_fd[i] = fd; g_ws_push_buf[i] = b; g_ws_push_len[i] = n; g_ws_push_off[i] = 0;
}
static size_t ws_push_take(net_fd_t fd, unsigned char* out, size_t n) {
  int i = ws_push_slot(fd);
  if (i < 0) return 0;
  size_t avail = g_ws_push_len[i] - g_ws_push_off[i];
  size_t k = avail < n ? avail : n;
  if (k) memcpy(out, g_ws_push_buf[i] + g_ws_push_off[i], k);
  g_ws_push_off[i] += k;
  if (g_ws_push_off[i] >= g_ws_push_len[i]) ws_push_clear(fd);
  return k;
}

#ifdef RUU_NET_TLS
// ---- TLS on interactive sockets (wss) ----
// A wss socket outlives the call that opened it, so its BearSSL contexts live in this slot
// table, not on the stack. One slot per live wss socket; ws_close and exit free them.
#define RUU_WS_TLS_MAX 8
typedef struct {
  net_fd_t fd;
  br_ssl_client_context sc;
  ruu_x509 xc;
  br_sslio_context ioc;
  unsigned char* iobuf;
} ruu_ws_tls_slot;
static ruu_ws_tls_slot g_ws_tls[RUU_WS_TLS_MAX];
static ruu_ws_tls_slot* ws_tls_find(net_fd_t fd) {
  for (int i = 0; i < RUU_WS_TLS_MAX; i++) if (g_ws_tls[i].fd && g_ws_tls[i].fd == fd) return &g_ws_tls[i];
  return NULL;
}
static void ws_tls_drop(net_fd_t fd) {
  for (int i = 0; i < RUU_WS_TLS_MAX; i++) {
    if (g_ws_tls[i].fd != fd) continue;
    free(g_ws_tls[i].iobuf);
    memset(&g_ws_tls[i], 0, sizeof g_ws_tls[i]);
  }
}
static int ws_tls_start(net_fd_t fd, const char* host, long long deadline) {
  ruu_ws_tls_slot* s = NULL;
  for (int i = 0; i < RUU_WS_TLS_MAX; i++) if (!g_ws_tls[i].fd) { s = &g_ws_tls[i]; break; }
  if (!s) { snprintf(g_net_msg, sizeof g_net_msg, "too many open TLS sockets (limit %d)", RUU_WS_TLS_MAX); return 0; }
  if (!tls_ready()) { snprintf(g_net_msg, sizeof g_net_msg, "no trust anchors found (set RUU_TLS_CA_DIR)"); return 0; }
  s->iobuf = (unsigned char*)malloc(BR_SSL_BUFSIZE_BIDI);
  if (!s->iobuf) { snprintf(g_net_msg, sizeof g_net_msg, "out of memory for the TLS buffer"); return 0; }
  memset(&s->xc, 0, sizeof s->xc);
  s->xc.vtable = &ruu_x509_vtable;
  br_ssl_client_init_full(&s->sc, &s->xc.mc, g_tas, g_tas_n);
  br_ssl_engine_set_x509(&s->sc.eng, &s->xc.vtable);
  int ip_host = net_host_is_ipv4(host, s->xc.ip);
  if (ip_host) s->xc.ip_mode = 1;
  unsigned char seed[32];
  if (!tls_entropy(seed, sizeof seed)) { free(s->iobuf); s->iobuf = NULL; snprintf(g_net_msg, sizeof g_net_msg, "no OS entropy for TLS"); return 0; }
  br_ssl_engine_inject_entropy(&s->sc.eng, seed, sizeof seed);
  br_ssl_engine_set_buffer(&s->sc.eng, s->iobuf, BR_SSL_BUFSIZE_BIDI, 1);
  g_tls_deadline = deadline;
  if (!br_ssl_client_reset(&s->sc, ip_host ? NULL : host, 0)) { free(s->iobuf); s->iobuf = NULL; snprintf(g_net_msg, sizeof g_net_msg, "could not start the TLS handshake"); return 0; }
  br_sslio_init(&s->ioc, &s->sc.eng, fd_low_read, (void*)(intptr_t)fd, fd_low_write, (void*)(intptr_t)fd);
  s->fd = fd;
  return 1;
}
static int ws_write_all(net_fd_t fd, const unsigned char* d, size_t n, long long deadline) {
  ruu_ws_tls_slot* s = ws_tls_find(fd);
  if (!s) return net_write_n(fd, d, n, deadline);
  g_tls_deadline = deadline;
  if (br_sslio_write_all(&s->ioc, d, n) < 0 || br_sslio_flush(&s->ioc) < 0) return net_now_ms() >= deadline ? 0 : -1;
  return 1;
}
static int ws_read_n_raw(net_fd_t fd, unsigned char* out, size_t n, long long deadline) {
  ruu_ws_tls_slot* s = ws_tls_find(fd);
  if (!s) return net_read_n(fd, out, n, deadline);
  size_t got = 0;
  g_tls_deadline = deadline;
  while (got < n) {
    int k = br_sslio_read(&s->ioc, out + got, n - got);
    if (k > 0) { got += (size_t)k; continue; }
    return net_now_ms() >= deadline ? 0 : (br_ssl_engine_last_error(&s->sc.eng) == 0 ? 2 : -1);
  }
  return 1;
}
#else
// No TLS in this build: wss is refused in ws_connect, and the framing path stays plain.
static void ws_tls_drop(net_fd_t fd) { (void)fd; }
static int ws_write_all(net_fd_t fd, const unsigned char* d, size_t n, long long deadline) { return net_write_n(fd, d, n, deadline); }
static int ws_read_n_raw(net_fd_t fd, unsigned char* out, size_t n, long long deadline) { return net_read_n(fd, out, n, deadline); }
#endif
// Frame reads drain the handshake tail first (see the push table above), then the socket.
static int ws_read_n(net_fd_t fd, unsigned char* out, size_t n, long long deadline) {
  size_t k = ws_push_take(fd, out, n);
  if (k == n) return 1;
  return ws_read_n_raw(fd, out + k, n - k, deadline);
}
static int ws_read_some_plain(net_fd_t fd, unsigned char* out, size_t len, long long deadline) {
  int w = net_wait(fd, POLLIN, deadline);
  if (w == 0) return 0;
  if (w < 0) return -1;
  ssize_t k = recv(fd, (char*)out, len, 0);
  if (k < 0) { if (net_intr() || net_again()) return -2; return -1; }
  if (k == 0) return -1;
  return (int)k;
}
static int ws_read_some(net_fd_t fd, unsigned char* out, size_t len, long long deadline) {
#ifdef RUU_NET_TLS
  ruu_ws_tls_slot* s = ws_tls_find(fd);
  if (s) {
    g_tls_deadline = deadline;
    int k = br_sslio_read(&s->ioc, out, len);
    if (k > 0) return k;
    return net_now_ms() >= deadline ? 0 : -1;
  }
#endif
  return ws_read_some_plain(fd, out, len, deadline);
}
static int net_host_allowed(const char* host) {
  size_t hl = strlen(host);
  const char* allow = RUU_NET_ALLOW;
  while (*allow) {
    const char* e = allow; while (*e && *e != ',') e++;
    if ((size_t)(e - allow) == hl && memcmp(allow, host, hl) == 0) return 1;
    allow = *e ? e + 1 : e;
  }
  return 0;
}
static int net_check_host(const char* hostin, char* host, size_t hcap) {
  size_t hl = strlen(hostin);
  if (hl == 0 || hl > 253 || hl >= hcap) { snprintf(g_net_msg, sizeof g_net_msg, "the host must be a name or an IPv4 address"); return -1; }
  for (size_t i = 0; i < hl; i++) { char c = hostin[i]; host[i] = (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }
  host[hl] = 0;
  if (!net_host_allowed(host)) { snprintf(g_net_msg, sizeof g_net_msg, "host not allowed: %s (allow it with --net-allow=%s)", host, host); return -2; }
  return 0;
}
// Connect with a deadline. Returns NET_BAD_FD with g_net_msg set on failure.
static net_fd_t net_dial(const char* host, int port, long long timeout_ms) {
  char pstr[8]; snprintf(pstr, sizeof pstr, "%d", port);
  struct addrinfo hints; memset(&hints, 0, sizeof hints);
  hints.ai_family = AF_UNSPEC; hints.ai_socktype = SOCK_STREAM;
  struct addrinfo* res = NULL;
  net_fd_t fd = NET_BAD_FD; int timedout = 0;
  long long deadline = net_now_ms() + timeout_ms;
  if (!net_sys_init()) { snprintf(g_net_msg, sizeof g_net_msg, "could not initialize sockets for %s:%d", host, port); return NET_BAD_FD; }
  if (getaddrinfo(host, pstr, &hints, &res) != 0) { snprintf(g_net_msg, sizeof g_net_msg, "cannot resolve %s", host); return NET_BAD_FD; }
  for (struct addrinfo* a = res; a && fd == NET_BAD_FD; a = a->ai_next) {
    net_fd_t s = socket(a->ai_family, a->ai_socktype, a->ai_protocol);
    if (s == NET_BAD_FD) continue;
    (void)net_nonblock(s);
    int c = connect(s, a->ai_addr, a->ai_addrlen);
    if (c != 0 && (net_would_block() || net_again())) {
      int w = net_wait(s, POLLOUT, deadline);
      if (w == 0) { timedout = 1; net_sock_close(s); continue; }
      int se = 0; socklen_t sz = sizeof se;
      if (w < 0 || getsockopt(s, SOL_SOCKET, SO_ERROR, (char*)&se, &sz) != 0 || se != 0) { net_sock_close(s); continue; }
      c = 0;
    }
    if (c != 0) { net_sock_close(s); continue; }
    fd = s;
  }
  freeaddrinfo(res);
  if (fd == NET_BAD_FD) {
    if (timedout) snprintf(g_net_msg, sizeof g_net_msg, "no connection within %d ms", (int)timeout_ms);
    else snprintf(g_net_msg, sizeof g_net_msg, "could not connect to %s:%d", host, port);
  }
  return fd;
}
static int net_write_n(net_fd_t fd, const unsigned char* d, size_t n, long long deadline) {
  size_t sent = 0;
  while (sent < n) {
    int w = net_wait(fd, POLLOUT, deadline);
    if (w == 0) return 0;
    if (w < 0) return -1;
#ifdef MSG_NOSIGNAL
    ssize_t k = send(fd, (const char*)d + sent, n - sent, MSG_NOSIGNAL);
#else
    ssize_t k = send(fd, (const char*)d + sent, n - sent, 0);
#endif
    if (k < 0) { if (net_intr() || net_again()) continue; return -1; }
    if (k == 0) return -1;
    sent += (size_t)k;
  }
  return 1;
}
static int net_read_n(net_fd_t fd, unsigned char* out, size_t n, long long deadline) {
  size_t got = 0;
  while (got < n) {
    int w = net_wait(fd, POLLIN, deadline);
    if (w == 0) return 0;
    if (w < 0) return -1;
    ssize_t k = recv(fd, (char*)out + got, n - got, 0);
    if (k < 0) { if (net_intr() || net_again()) continue; return -1; }
    if (k == 0) return 2;
    got += (size_t)k;
  }
  return 1;
}
char* ruu_std_net_dns_resolve(const char* hostin) {
  char host[256];
  int chk = net_check_host(hostin, host, sizeof host);
  if (chk == -2) return std_err("net::denied", g_net_msg);
  if (chk != 0) return std_err("net::bad_url", g_net_msg);
  struct addrinfo hints; memset(&hints, 0, sizeof hints);
  hints.ai_family = AF_INET; hints.ai_socktype = SOCK_STREAM;
  struct addrinfo* res = NULL;
  if (!net_sys_init() || getaddrinfo(host, NULL, &hints, &res) != 0) return net_err("net::dns", "cannot resolve %s", host, 0);
  char out[64]; out[0] = 0;
  for (struct addrinfo* a = res; a && !out[0]; a = a->ai_next) {
    if (a->ai_family != AF_INET || !a->ai_addr || a->ai_addrlen < 8) continue;
    const unsigned char* p = (const unsigned char*)a->ai_addr->sa_data + 2;
    snprintf(out, sizeof out, "%u.%u.%u.%u", p[0], p[1], p[2], p[3]);
  }
  freeaddrinfo(res);
  if (!out[0]) return net_err("net::dns", "no IPv4 address for %s", host, 0);
  return std_ok_ptr(dup_range(out, strlen(out)));
}
char* ruu_std_net_tcp_connect(const char* hostin, int64_t port) {
  if (port < 1 || port > 65535) return std_err("std::bad_arg", "the port must be 1..65535");
  char host[256];
  int chk = net_check_host(hostin, host, sizeof host);
  if (chk == -2) return std_err("net::denied", g_net_msg);
  if (chk != 0) return std_err("net::bad_url", g_net_msg);
  net_fd_t fd = net_dial(host, (int)port, NET_TIMEOUT_MS);
  if (fd == NET_BAD_FD) return std_err("net::connect", g_net_msg);
  if (net_reg(fd) != 0) { net_sock_close(fd); return std_err("net::connect", "too many open sockets"); }
  return std_ok_i64((int64_t)fd);
}
char* ruu_std_net_tcp_send(int64_t fdv, const char* b) {
  const unsigned char* d = crypto_data((char*)b);
  int64_t n = crypto_len((char*)b);
  long long deadline = net_now_ms() + NET_TIMEOUT_MS;
  int w = net_write_n((net_fd_t)fdv, d, (size_t)(n < 0 ? 0 : n), deadline);
  if (w == 0) return std_err("std::timeout", "send timed out");
  if (w != 1) return std_err("net::io", "send failed (the peer may have closed the connection)");
  return std_ok_i64(n);
}
char* ruu_std_net_tcp_recv(int64_t fdv, int64_t max) {
  if (max < 1) max = 1;
  if (max > NET_MAX_REPLY) max = NET_MAX_REPLY;
  long long deadline = net_now_ms() + NET_TIMEOUT_MS;
  net_fd_t fd = (net_fd_t)fdv;
  int w = net_wait(fd, POLLIN, deadline);
  if (w == 0) return std_err("std::timeout", "no data within 10 seconds");
  if (w < 0) return std_err("net::io", "poll failed");
  char* out = (char*)malloc(8 + (size_t)max);
  ssize_t k;
  for (;;) { k = recv(fd, out + 8, (size_t)max, 0); if (k < 0 && (net_intr() || net_again())) continue; break; }
  if (k < 0) { free(out); return std_err("net::io", "recv failed"); }
  int64_t n = (int64_t)k; // 0 means the peer closed; an empty bytes answers that
  memcpy(out, &n, 8);
  return std_ok_ptr(out);
}
int64_t ruu_std_net_tcp_close(int64_t fdv) { net_fd_t fd = (net_fd_t)fdv; net_unreg(fd); net_sock_close(fd); return 0; }

// --- websocket framing (RFC 6455 client, ws:// and wss://) ---
static void net_b64(const unsigned char* in, size_t n, char* out) {
  static const char T[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t o = 0;
  for (size_t i = 0; i < n; i += 3) {
    unsigned v = ((unsigned)in[i] << 16) | (i + 1 < n ? ((unsigned)in[i + 1] << 8) : 0u) | (i + 2 < n ? (unsigned)in[i + 2] : 0u);
    out[o++] = T[(v >> 18) & 63]; out[o++] = T[(v >> 12) & 63];
    out[o++] = i + 1 < n ? T[(v >> 6) & 63] : '=';
    out[o++] = i + 2 < n ? T[v & 63] : '=';
  }
  out[o] = 0;
}
typedef struct { uint32_t h[5]; uint64_t len; unsigned char buf[64]; size_t bl; } net_sha1_ctx;
static void net_sha1_block(net_sha1_ctx* c, const unsigned char* p) {
  uint32_t w[80];
  for (int i = 0; i < 16; i++) w[i] = ((uint32_t)p[i * 4] << 24) | ((uint32_t)p[i * 4 + 1] << 16) | ((uint32_t)p[i * 4 + 2] << 8) | (uint32_t)p[i * 4 + 3];
  for (int i = 16; i < 80; i++) { uint32_t v = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (v << 1) | (v >> 31); }
  uint32_t a = c->h[0], b = c->h[1], d = c->h[3], e = c->h[4], f, k, t, cc = c->h[2];
  for (int i = 0; i < 80; i++) {
    if (i < 20) { f = (b & cc) | ((~b) & d); k = 0x5A827999u; }
    else if (i < 40) { f = b ^ cc ^ d; k = 0x6ED9EBA1u; }
    else if (i < 60) { f = (b & cc) | (b & d) | (cc & d); k = 0x8F1BBCDCu; }
    else { f = b ^ cc ^ d; k = 0xCA62C1D6u; }
    t = ((a << 5) | (a >> 27)) + f + e + k + w[i];
    e = d; d = cc; cc = (b << 30) | (b >> 2); b = a; a = t;
  }
  c->h[0] += a; c->h[1] += b; c->h[2] += cc; c->h[3] += d; c->h[4] += e;
}
static void net_sha1(const unsigned char* data, size_t n, unsigned char out[20]) {
  net_sha1_ctx c;
  c.h[0] = 0x67452301u; c.h[1] = 0xEFCDAB89u; c.h[2] = 0x98BADCFEu; c.h[3] = 0x10325476u; c.h[4] = 0xC3D2E1F0u;
  c.len = 0; c.bl = 0;
  while (n > 0) {
    size_t take = 64 - c.bl; if (take > n) take = n;
    memcpy(c.buf + c.bl, data, take); c.bl += take; data += take; n -= take; c.len += take;
    if (c.bl == 64) { net_sha1_block(&c, c.buf); c.bl = 0; }
  }
  uint64_t bits = c.len * 8;
  c.buf[c.bl++] = 0x80;
  if (c.bl > 56) { while (c.bl < 64) c.buf[c.bl++] = 0; net_sha1_block(&c, c.buf); c.bl = 0; }
  while (c.bl < 56) c.buf[c.bl++] = 0;
  for (int i = 0; i < 8; i++) c.buf[c.bl++] = (unsigned char)(bits >> (56 - 8 * i));
  net_sha1_block(&c, c.buf);
  for (int i = 0; i < 5; i++) { out[i * 4] = (unsigned char)(c.h[i] >> 24); out[i * 4 + 1] = (unsigned char)(c.h[i] >> 16); out[i * 4 + 2] = (unsigned char)(c.h[i] >> 8); out[i * 4 + 3] = (unsigned char)c.h[i]; }
}
static int net_ws_send_frame(net_fd_t fd, int op, const unsigned char* d, int64_t n) {
  unsigned char h[14];
  unsigned char mask[4]; crypto_entropy(mask, 4);
  h[0] = (unsigned char)(0x80 | op);
  size_t hl;
  if (n < 126) { h[1] = (unsigned char)(0x80 | (unsigned char)n); hl = 2; }
  else if (n <= 65535) { h[1] = 0x80 | 126; h[2] = (unsigned char)(n >> 8); h[3] = (unsigned char)n; hl = 4; }
  else { h[1] = 0x80 | 127; for (int i = 0; i < 8; i++) h[2 + i] = (unsigned char)(((uint64_t)n) >> (56 - 8 * i)); hl = 10; }
  memcpy(h + hl, mask, 4); hl += 4;
  long long deadline = net_now_ms() + NET_TIMEOUT_MS;
  if (ws_write_all(fd, h, hl, deadline) != 1) return -1;
  if (n > 0) {
    unsigned char* m = (unsigned char*)malloc((size_t)n);
    for (int64_t i = 0; i < n; i++) m[i] = d[i] ^ mask[i % 4];
    int r = ws_write_all(fd, m, (size_t)n, deadline);
    free(m);
    if (r != 1) return -1;
  }
  return 0;
}
// Read one whole data message (text or binary), answering pings and skipping pongs. Returns
// 1 with *out/*outlen, 0 on a clean close, -1 on error (g_net_msg set), -2 on timeout, -3 too large.
static int net_ws_recv_msg(net_fd_t fd, unsigned char** out, int64_t* outlen) {
  long long deadline = net_now_ms() + NET_TIMEOUT_MS;
  unsigned char* buf = NULL; size_t len = 0, cap = 0; int started = 0;
  for (;;) {
    unsigned char h[2];
    int r = ws_read_n(fd, h, 2, deadline);
    if (r == 0) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "no frame within 10 seconds"); return -2; }
    if (r != 1) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "the connection closed mid-frame"); return -1; }
    int fin = h[0] & 0x80, op = h[0] & 0x0f;
    uint64_t ln = h[1] & 0x7f;
    int masked = h[1] & 0x80;
    if (ln == 126) { unsigned char e[2]; if (ws_read_n(fd, e, 2, deadline) != 1) { free(buf); return -1; } ln = ((uint64_t)e[0] << 8) | e[1]; }
    else if (ln == 127) { unsigned char e[8]; if (ws_read_n(fd, e, 8, deadline) != 1) { free(buf); return -1; } ln = 0; for (int i = 0; i < 8; i++) ln = (ln << 8) | e[i]; }
    if (ln > (uint64_t)NET_MAX_REPLY || len + ln > (uint64_t)NET_MAX_REPLY) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "the message is over 16 MiB"); return -3; }
    unsigned char mask[4] = { 0, 0, 0, 0 };
    if (masked && ws_read_n(fd, mask, 4, deadline) != 1) { free(buf); return -1; }
    if (op == 8 || op == 9 || op == 10) {
      unsigned char tmp[125];
      if (ln > 125 || (ln && ws_read_n(fd, tmp, (size_t)ln, deadline) != 1)) { free(buf); return -1; }
      if (masked) for (uint64_t i = 0; i < ln; i++) tmp[i] ^= mask[i % 4];
      if (op == 9) { if (net_ws_send_frame(fd, 10, tmp, (int64_t)ln) != 0) { free(buf); return -1; } continue; }
      if (op == 10) continue;
      net_ws_send_frame(fd, 8, tmp, (int64_t)ln);
      free(buf);
      return 0;
    }
    if (op == 1 || op == 2) { if (started) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "a new message started before the last one finished"); return -1; } started = 1; }
    else if (op != 0 || !started) { free(buf); snprintf(g_net_msg, sizeof g_net_msg, "bad frame opcode %d", op); return -1; }
    if (len + ln > cap) { size_t nc = cap ? cap * 2 : 4096; while (nc < len + ln) nc *= 2; unsigned char* nb = (unsigned char*)realloc(buf, nc); if (!nb) { free(buf); return -1; } buf = nb; cap = nc; }
    if (ln && ws_read_n(fd, buf + len, (size_t)ln, deadline) != 1) { free(buf); return -1; }
    if (masked) for (uint64_t i = 0; i < ln; i++) buf[len + i] ^= mask[i % 4];
    len += (size_t)ln;
    if (fin) { *out = buf; *outlen = (int64_t)len; return 1; }
  }
}
char* ruu_std_net_ws_connect(const char* url) {
  const char* p = url;
  char scheme[8]; size_t sl = 0;
  while ((p[sl] >= 'A' && p[sl] <= 'Z') || (p[sl] >= 'a' && p[sl] <= 'z')) sl++;
  if (sl > 3 || !(p[sl] == ':' && p[sl + 1] == '/' && p[sl + 2] == '/')) return std_err("net::bad_url", "the url must look like ws://host[:port]/path");
  for (size_t i = 0; i < sl; i++) { char c = p[i]; scheme[i] = (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }
  scheme[sl] = 0;
  int use_tls = strcmp(scheme, "wss") == 0;
  if (!use_tls && strcmp(scheme, "ws") != 0) return net_err("net::unsupported_scheme", "the scheme '%s' is not supported, only ws and wss", scheme, 0);
  const char* auth = p + sl + 3;
  size_t al = 0;
  while (auth[al] && auth[al] != '/' && auth[al] != '?' && auth[al] != '#') al++;
  const char* path = auth + al;
  size_t pl = 0;
  while (path[pl] && path[pl] != '#') pl++;
  char hostraw[256]; size_t hl = 0;
  while (hl < al && ((auth[hl] >= 'A' && auth[hl] <= 'Z') || (auth[hl] >= 'a' && auth[hl] <= 'z') || (auth[hl] >= '0' && auth[hl] <= '9') || auth[hl] == '.' || auth[hl] == '-')) hl++;
  if (hl == 0 || hl > 253) return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port");
  memcpy(hostraw, auth, hl); hostraw[hl] = 0;
  int port = use_tls ? 443 : 80;
  if (hl < al) {
    if (auth[hl] != ':') return std_err("net::bad_url", "the host must be a name or an IPv4 address with an optional port");
    size_t dl = al - hl - 1;
    if (dl < 1 || dl > 5) return std_err("net::bad_url", "the port must be 1..65535");
    int v = 0;
    for (size_t i = hl + 1; i < al; i++) { if (auth[i] < '0' || auth[i] > '9') return std_err("net::bad_url", "the port must be 1..65535"); v = v * 10 + (auth[i] - '0'); }
    if (v < 1 || v > 65535) return std_err("net::bad_url", "the port must be 1..65535");
    port = v;
  }
  char* pbuf = (char*)malloc(pl + 2);
  size_t o = 0;
  if (pl == 0) { pbuf[o++] = '/'; }
  else { if (path[0] == '?') pbuf[o++] = '/'; memcpy(pbuf + o, path, pl); o += pl; }
  pbuf[o] = 0;
  for (size_t i = 0; i < o; i++) { unsigned char c = (unsigned char)pbuf[i]; if (c <= 0x20 || c >= 0x7f) { free(pbuf); return std_err("net::bad_url", "the path contains a space, control or non-ASCII character"); } }
  char host[256];
  int chk = net_check_host(hostraw, host, sizeof host);
  if (chk == -2) { free(pbuf); return std_err("net::denied", g_net_msg); }
  if (chk != 0) { free(pbuf); return std_err("net::bad_url", g_net_msg); }
  net_fd_t fd = net_dial(host, port, NET_TIMEOUT_MS);
  if (fd == NET_BAD_FD) { free(pbuf); return std_err("net::connect", g_net_msg); }
  long long deadline = net_now_ms() + NET_TIMEOUT_MS;
  if (use_tls) {
#ifdef RUU_NET_TLS
    if (!ws_tls_start(fd, host, deadline)) { free(pbuf); net_sock_close(fd); return std_err("net::tls", g_net_msg); }
#else
    free(pbuf); net_sock_close(fd);
    return std_err("net::unsupported_scheme", "wss is not supported: this build has no TLS (build with --net-allow), and a request is never downgraded to ws");
#endif
  }
  unsigned char key[16]; crypto_entropy(key, 16);
  char keyb64[32]; net_b64(key, 16, keyb64);
  char hosthdr[300];
  if ((use_tls && port == 443) || (!use_tls && port == 80)) snprintf(hosthdr, sizeof hosthdr, "%s", host);
  else snprintf(hosthdr, sizeof hosthdr, "%s:%d", host, port);
  size_t cap = o + strlen(hosthdr) + strlen(keyb64) + 200;
  char* req = (char*)malloc(cap);
  int rl = snprintf(req, cap, "GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n", pbuf, hosthdr, keyb64);
  free(pbuf);
  if (rl < 0 || ws_write_all(fd, (const unsigned char*)req, (size_t)rl, deadline) != 1) {
    free(req); ws_tls_drop(fd); net_sock_close(fd);
    if (use_tls) return std_err("net::tls", "the TLS handshake failed: the certificate, the name or the protocol was not accepted");
    return std_err("net::io", "the handshake send failed");
  }
  free(req);
  unsigned char buf[16384]; size_t n = 0; size_t at = 0; int found = 0;
  while (!found) {
    if (n >= sizeof buf) { ws_tls_drop(fd); net_sock_close(fd); return std_err("net::protocol", "the handshake reply is over 16 KiB"); }
    int k = ws_read_some(fd, buf + n, sizeof buf - n, deadline);
    if (k == -2) continue;
    if (k == 0) { ws_tls_drop(fd); net_sock_close(fd); return std_err(use_tls ? "net::tls" : "std::timeout", "no handshake reply within 10 seconds"); }
    if (k < 0) { ws_tls_drop(fd); net_sock_close(fd); return std_err(use_tls ? "net::tls" : "net::io", use_tls ? "the TLS handshake failed: the certificate, the name or the protocol was not accepted" : "the handshake read failed"); }
    n += (size_t)k;
    for (size_t i = 0; i + 3 < n; i++) if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10) { at = i; found = 1; break; }
  }
  size_t le = 0;
  while (le + 1 < n && !(buf[le] == 13 && buf[le + 1] == 10)) le++;
  if (!(le >= 12 && memcmp(buf, "HTTP/1.", 7) == 0 && buf[9] == '1' && buf[10] == '0' && buf[11] == '1' && buf[8] == ' ')) { ws_tls_drop(fd); net_sock_close(fd); return std_err("net::status", "the server did not answer 101 Switching Protocols"); }
  unsigned char dig[20];
  char comb[96]; snprintf(comb, sizeof comb, "%s%s", keyb64, "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
  net_sha1((const unsigned char*)comb, strlen(comb), dig);
  char expect[32]; net_b64(dig, 20, expect);
  int okacc = 0;
  size_t ls = le + 2;
  while (ls < at) {
    size_t lf = ls;
    while (lf < at && !(buf[lf] == 13 && buf[lf + 1] == 10)) lf++;
    if (lf - ls >= 22 && strncasecmp((const char*)buf + ls, "sec-websocket-accept:", 21) == 0) {
      size_t vs = ls + 21;
      while (vs < lf && (buf[vs] == ' ' || buf[vs] == 9)) vs++;
      size_t vl = lf - vs;
      if (vl == strlen(expect) && memcmp(buf + vs, expect, vl) == 0) okacc = 1;
    }
    ls = lf + 2;
  }
  if (!okacc) { ws_tls_drop(fd); net_sock_close(fd); return std_err("net::protocol", "the handshake accept key does not match"); }
  if (net_reg(fd) != 0) { ws_tls_drop(fd); net_sock_close(fd); return std_err("net::connect", "too many open sockets"); }
  // Anything after the blank line is already the peer's first frame, not handshake text.
  ws_push_set(fd, buf + at + 4, n - (at + 4));
  return std_ok_i64((int64_t)fd);
}
char* ruu_std_net_ws_send_text(int64_t fdv, const char* s) {
  int64_t n = (int64_t)strlen(s);
  if (net_ws_send_frame((net_fd_t)fdv, 1, (const unsigned char*)s, n) != 0) return std_err("net::io", "send failed (the peer may have closed the connection)");
  return std_ok_i64(n);
}
char* ruu_std_net_ws_send(int64_t fdv, const char* b) {
  const unsigned char* d = crypto_data((char*)b);
  int64_t n = crypto_len((char*)b);
  if (net_ws_send_frame((net_fd_t)fdv, 2, d, n) != 0) return std_err("net::io", "send failed (the peer may have closed the connection)");
  return std_ok_i64(n);
}
char* ruu_std_net_ws_recv(int64_t fdv) {
  unsigned char* buf = NULL; int64_t len = 0;
  int r = net_ws_recv_msg((net_fd_t)fdv, &buf, &len);
  if (r == 0) return std_err("net::closed", "the peer closed the connection");
  if (r == -2) return std_err("std::timeout", "no message within 10 seconds");
  if (r == -3) return std_err("net::too_large", "the message is over 16 MiB");
  if (r != 1) return std_err("net::io", g_net_msg);
  char* out = (char*)malloc(8 + (size_t)len);
  memcpy(out, &len, 8);
  memcpy(out + 8, buf, (size_t)len);
  free(buf);
  return std_ok_ptr(out);
}
char* ruu_std_net_ws_recv_text(int64_t fdv) {
  unsigned char* buf = NULL; int64_t len = 0;
  int r = net_ws_recv_msg((net_fd_t)fdv, &buf, &len);
  if (r == 0) return std_err("net::closed", "the peer closed the connection");
  if (r == -2) return std_err("std::timeout", "no message within 10 seconds");
  if (r == -3) return std_err("net::too_large", "the message is over 16 MiB");
  if (r != 1) return std_err("net::io", g_net_msg);
  if ((len > 0 && memchr(buf, 0, (size_t)len)) || !net_valid_utf8(buf, (size_t)len)) { free(buf); return std_err("net::not_utf8", "the message is not valid UTF-8 text without NUL bytes"); }
  size_t from = (len >= 3 && buf[0] == 0xEF && buf[1] == 0xBB && buf[2] == 0xBF) ? 3 : 0;
  char* t = dup_range((const char*)buf + from, (size_t)len - from);
  free(buf);
  return std_ok_ptr(t);
}
int64_t ruu_std_net_ws_close(int64_t fdv) {
  net_fd_t fd = (net_fd_t)fdv;
  ws_push_clear(fd);
  net_ws_send_frame(fd, 8, NULL, 0);
  ws_tls_drop(fd);
  net_unreg(fd);
  net_sock_close(fd);
  return 0;
}
#endif

// ---- img:: image decode (vendored stb_image; PNG + JPEG from bytes) ----
// Compiled only when a stb archive is linked for this target (RUU_VENDOR_STB): without the
// archive these wrappers would be undefined-symbol references, and requireVendor has already
// refused a program that calls img:: on such a target.
#ifdef RUU_VENDOR_STB
unsigned char* stbi_load_from_memory(const unsigned char*, int, int*, int*, int*, int);
void stbi_image_free(void*);
#define RUU_IMG_MAX 64
static struct { int w, h; unsigned char* px; } g_img[RUU_IMG_MAX];
int64_t ruu_std_img_decode(const char* b) {
  int64_t n = crypto_len(b);
  if (n <= 0 || n > 64 * 1024 * 1024) return 0;
  int w = 0, h = 0, ch = 0;
  unsigned char* px = stbi_load_from_memory((const unsigned char*)crypto_data(b), (int)n, &w, &h, &ch, 4);
  if (!px) return 0;
  for (int i = 1; i < RUU_IMG_MAX; i++) {
    if (!g_img[i].px) { ruu_handles_arm(); g_img[i].px = px; g_img[i].w = w; g_img[i].h = h; return i; }
  }
  stbi_image_free(px);
  return 0;
}
int64_t ruu_std_img_width(int64_t hd) { return (hd > 0 && hd < RUU_IMG_MAX && g_img[hd].px) ? g_img[hd].w : 0; }
int64_t ruu_std_img_height(int64_t hd) { return (hd > 0 && hd < RUU_IMG_MAX && g_img[hd].px) ? g_img[hd].h : 0; }
int64_t ruu_std_img_px(int64_t hd, int64_t x, int64_t y) {
  if (hd <= 0 || hd >= RUU_IMG_MAX || !g_img[hd].px || x < 0 || y < 0 || x >= g_img[hd].w || y >= g_img[hd].h) return 0;
  const unsigned char* p = g_img[hd].px + ((size_t)y * (size_t)g_img[hd].w + (size_t)x) * 4;
  return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | p[3];
}
// img::blit(h, dx, dy, dw, dh): draws the decoded image into the software framebuffer at (dx, dy),
// nearest-neighbour scaled to dw x dh (dw == width, dh == height is 1:1), alpha respected. One call
// per sprite instead of one per pixel: the loop is C and rows are blended by the framebuffer seam
// (ruu_gfx_fb_blend_row, declared weak: a target with no framebuffer answers 0). 1 = drawn.
#if defined(RUU_NO_FB)
// A cross build for another OS has no framebuffer seam: nothing links fb/shim_env.c for it, and
// an executable with an undefined weak reference does not link at all on Mach-O ("undefined symbol:
// _ruu_gfx_fb_blend_row", which is how the x86_64-macos cross target failed). So the four drawing
// entry points exist here as stubs, and every one of them traps.
//
// They used to answer 0 - "not drawn" - and that is the failure this file is written against
// everywhere else: a program that believes it drew a frame. There is no caller in this branch that
// legitimately expects nothing to happen; a program that calls img::blit on a target with no
// framebuffer wants a frame, and the honest answer is a trap that names what is missing, not a
// silent no-op that leaves the caller's own output looking fine. A host build keeps the weak
// reference below, which a build that links the seam resolves, and android-gfx defines the symbol
// outright; neither reaches this branch.
static int64_t ruu_img_no_fb(const char* what) {
  ruu_rt_trap("<img>", 0, 0, "img", what);
  return 0; // ruu_rt_trap does not return; this keeps the C compiler happy.
}
int64_t ruu_std_img_blit(int64_t hd, int64_t dx, int64_t dy, int64_t dw, int64_t dh) {
  (void)hd; (void)dx; (void)dy; (void)dw; (void)dh;
  return ruu_img_no_fb("img::blit needs a framebuffer and this target has no fb seam: build for the host or for android, or link one built from fb/shim_env.c (zig cc -O2 -mcpu=baseline -c fb/shim_env.c && ar rcs libshimenv.a shim_env.o)");
}
int64_t ruu_std_img_blit_row(const char* v, int64_t off, int64_t len, int64_t x, int64_t y) {
  (void)v; (void)off; (void)len; (void)x; (void)y;
  return ruu_img_no_fb("img::blit_row needs a framebuffer and this target has no fb seam: build for the host or for android, or link one built from fb/shim_env.c");
}
int64_t ruu_std_img_blit_rect(const char* v, int64_t w, int64_t c0, int64_t r0, int64_t cols, int64_t rows, int64_t x, int64_t y) {
  (void)v; (void)w; (void)c0; (void)r0; (void)cols; (void)rows; (void)x; (void)y;
  return ruu_img_no_fb("img::blit_rect needs a framebuffer and this target has no fb seam: build for the host or for android, or link one built from fb/shim_env.c");
}
int64_t ruu_std_img_blit_rect_scaled(const char* v, int64_t w, int64_t h, int64_t dw, int64_t dh, int64_t c0, int64_t r0, int64_t cols, int64_t rows, int64_t x, int64_t y) {
  (void)v; (void)w; (void)h; (void)dw; (void)dh; (void)c0; (void)r0; (void)cols; (void)rows; (void)x; (void)y;
  return ruu_img_no_fb("img::blit_rect_scaled needs a framebuffer and this target has no fb seam: build for the host or for android, or link one built from fb/shim_env.c");
}
#else
#if !(defined(RUU_ANDROID) && defined(RUU_GFX))
extern void ruu_gfx_fb_blend_row(int64_t, int64_t, int64_t, const unsigned char*) __attribute__((weak));
#endif
int64_t ruu_std_img_blit(int64_t hd, int64_t dx, int64_t dy, int64_t dw, int64_t dh) {
  if (hd <= 0 || hd >= RUU_IMG_MAX || !g_img[hd].px || dw <= 0 || dh <= 0 || dw > 8192 || dh > 8192) return 0;
  if (!ruu_gfx_fb_blend_row) return 0;
  const int64_t w = g_img[hd].w, h = g_img[hd].h;
  const unsigned char* px = g_img[hd].px;
  unsigned char row[8192 * 4];
  for (int64_t r = 0; r < dh; r++) {
    int64_t sy = (r * h) / dh;
    const unsigned char* srow = px + (size_t)sy * (size_t)w * 4;
    if (dw == w) { ruu_gfx_fb_blend_row(dx, dy + r, dw, srow); continue; }
    for (int64_t c = 0; c < dw; c++) {
      const unsigned char* s = srow + (size_t)((c * w) / dw) * 4;
      row[c * 4] = s[0]; row[c * 4 + 1] = s[1]; row[c * 4 + 2] = s[2]; row[c * 4 + 3] = s[3];
    }
    ruu_gfx_fb_blend_row(dx, dy + r, dw, row);
  }
  return 1;
}
// img::blit_rect(px, w, c0, r0, cols, rows, x, y) and
// img::blit_rect_scaled(px, w, h, dw, dh, c0, r0, cols, rows, x, y): a visible rectangle of packed
// RGBA words from a Vec<uint32>, blended row by row by ruu_gfx_fb_blend_row - the same row blend
// img::blit uses, so there is still one implementation of the blending. One call per sprite, not per
// row and not per pixel: on ARM the Ruu/C boundary was 4.36 ms of the 5.70 ms a per-row call cost
// for 100 sprites, so the loop over rows belongs on this side. The clip-and-span arithmetic stays in
// Ruu (comp::blit_img), which passes only the rectangle that is visible. Vec slots are 8 bytes wide,
// so the words are read as int64 slots. 1 = drawn.
// One 32-bit store per pixel instead of four byte stores. The row is RGBA in memory, which on every
// target Ruu builds for is the big-endian order of the 0xRRGGBBAA word the canvas holds, so the byte
// order is written by bswap and one aligned store rather than by four shifts and four stores. The
// pixels are identical; ruu_img_put is the only place that packs a pixel, so the scaled path and the
// unscaled path cannot drift apart.
static inline void ruu_img_put(unsigned char* row, int64_t i, uint32_t p) {
  p = __builtin_bswap32(p);
  __builtin_memcpy(row + i * 4, &p, 4);
}
static int ruu_img_row_out(unsigned char* row, const int64_t* slots, int64_t base, int64_t from, int64_t n) {
  for (int64_t i = 0; i < n; i++) ruu_img_put(row, i, (uint32_t)slots[base + from + i]);
  return 1;
}
static int ruu_img_rect_ok(const char* v, int64_t cols, int64_t rows, int64_t c0, int64_t r0, int64_t need) {
  if (!v || cols <= 0 || rows <= 0 || c0 < 0 || r0 < 0 || !ruu_gfx_fb_blend_row) return 0;
  if (need > vec_len_of(v)) return 0;
  return vec_data(v) != NULL;
}
int64_t ruu_std_img_blit_rect(const char* v, int64_t w, int64_t c0, int64_t r0, int64_t cols, int64_t rows, int64_t x, int64_t y) {
  if (w <= 0) return 0;
  if (!ruu_img_rect_ok(v, cols, rows, c0, r0, (r0 + rows - 1) * w + c0 + cols)) return 0;
  const int64_t* slots = (const int64_t*)vec_data(v);
  unsigned char row[4096 * 4];
  for (int64_t r = 0; r < rows; r++) {
    const int64_t base = (r0 + r) * w + c0;
    int64_t done = 0;
    while (done < cols) {
      int64_t m = cols - done;
      if (m > 4096) m = 4096;
      ruu_img_row_out(row, slots, base, done, m);
      ruu_gfx_fb_blend_row(x + done, y + r, m, row);
      done += m;
    }
  }
  return 1;
}
int64_t ruu_std_img_blit_rect_scaled(const char* v, int64_t w, int64_t h, int64_t dw, int64_t dh, int64_t c0, int64_t r0, int64_t cols, int64_t rows, int64_t x, int64_t y) {
  if (w <= 0 || h <= 0 || dw <= 0 || dh <= 0 || c0 + cols > dw || r0 + rows > dh) return 0;
  const int64_t sy_last = ((r0 + rows - 1) * h) / dh;
  const int64_t sx_last = ((c0 + cols - 1) * w) / dw;
  if (!ruu_img_rect_ok(v, cols, rows, c0, r0, sy_last * w + sx_last + 1)) return 0;
  const int64_t* slots = (const int64_t*)vec_data(v);
  unsigned char row[4096 * 4];
  for (int64_t r = 0; r < rows; r++) {
    const int64_t sy = ((r0 + r) * h) / dh;
    const int64_t base = sy * w;
    int64_t done = 0;
    while (done < cols) {
      int64_t m = cols - done;
      if (m > 4096) m = 4096;
      for (int64_t i = 0; i < m; i++) ruu_img_put(row, i, (uint32_t)slots[base + (((c0 + done + i) * w) / dw)]);
      ruu_gfx_fb_blend_row(x + done, y + r, m, row);
      done += m;
    }
  }
  return 1;
}
#endif // RUU_NO_FB
int64_t ruu_std_img_free(int64_t hd) {
  if (hd > 0 && hd < RUU_IMG_MAX && g_img[hd].px) { stbi_image_free(g_img[hd].px); g_img[hd].px = NULL; g_img[hd].w = g_img[hd].h = 0; }
  return 0;
}
#endif // RUU_VENDOR_STB

// ---- text:: shaping + raster (vendored FreeType + HarfBuzz + SheenBidi via ruu_text_glue) ----
// Same guard as img:: (RUU_VENDOR_TEXT): only compiled when the text archives are linked.
#ifdef RUU_VENDOR_TEXT
// The glue owns the font/run/bitmap handle tables; these declarations mirror its ABI exactly
// (all handles and positions are long; glyph positions are 26.6 fixed point).
long rt_font_load(const unsigned char* data, long size);
long rt_font_free(long h);
long rt_font_glyphs(long h);
long rt_shape(long font, long px, const char* utf8);
long rt_run_free(long h);
long rt_run_len(long h);
long rt_run_width(long h);
long rt_run_rtl(long h);
long rt_run_gid(long h, long i);
long rt_run_xadv(long h, long i);
long rt_run_xoff(long h, long i);
long rt_run_yoff(long h, long i);
long rt_run_cluster(long h, long i);
long rt_font_ascent(long font, long px);
long rt_font_descent(long font, long px);
long rt_font_height(long font, long px);
long rt_glyph_render(long run, long i);
long rt_bm_w(long h);
long rt_bm_h(long h);
long rt_bm_left(long h);
long rt_bm_top(long h);
long rt_bm_px(long h, long x, long y);
long rt_bm_free(long h);
// Open-handle registries, so exit cleanup (and explicit free) knows what is still live. A full
// table means the handle is not tracked; explicit free still frees it, exit cleanup skips it.
#define RUU_TRK_MAX 512
static long g_trk_font[RUU_TRK_MAX], g_trk_run[RUU_TRK_MAX], g_trk_bm[RUU_TRK_MAX];
static void ruu_trk_add(long* t, long h) { if (!h) return; for (int i = 0; i < RUU_TRK_MAX; i++) if (!t[i]) { t[i] = h; return; } }
static int64_t ruu_trk_free(long* t, long h, long (*fr)(long)) { for (int i = 0; i < RUU_TRK_MAX; i++) if (t[i] == h) { t[i] = 0; break; } return fr(h); }
int64_t ruu_std_text_font_load(const char* b) {
  int64_t n = crypto_len(b);
  if (n <= 0 || n > 64 * 1024 * 1024) return 0;
  long h = rt_font_load((const unsigned char*)crypto_data(b), (long)n);
  if (h) { ruu_handles_arm(); ruu_trk_add(g_trk_font, h); }
  return (int64_t)h;
}
int64_t ruu_std_text_shape(int64_t font, int64_t px, const char* s) {
  long r = rt_shape((long)font, (long)px, s);
  if (r) { ruu_handles_arm(); ruu_trk_add(g_trk_run, r); }
  return (int64_t)r;
}
int64_t ruu_std_text_font_free(int64_t h) { return ruu_trk_free(g_trk_font, (long)h, rt_font_free); }
int64_t ruu_std_text_run_free(int64_t h) { return ruu_trk_free(g_trk_run, (long)h, rt_run_free); }
int64_t ruu_std_text_glyph_render(int64_t run, int64_t i) {
  long b = rt_glyph_render((long)run, (long)i);
  if (b) { ruu_handles_arm(); ruu_trk_add(g_trk_bm, b); }
  return (int64_t)b;
}
int64_t ruu_std_text_bm_free(int64_t h) { return ruu_trk_free(g_trk_bm, (long)h, rt_bm_free); }
#endif // RUU_VENDOR_TEXT

// ---- sql:: embedded database (vendored SQLite amalgamation, public domain) ----
// One archive per target in vendor/sqlite (build.sh), linked when the program names sql::.
// Handles are table slots like img::; 0 is never a valid handle. A statement remembers its
// database so bind/step errors read back through sql::errmsg. The library is built
// THREADSAFE=0: a connection is never shared between threads. Paths go through fs_abs, so a
// database file lives under the same root as fs::; the in-memory name ":memory:" is not a
// path and passes through. wasm never reaches here: the generator refuses sql:: there.
#if defined(RUU_SQLITE) && !defined(__wasi__)
#include "sqlite3.h"
static char* fs_abs(const char* raw, char** err);
#define RUU_SQL_MAX_DB 32
#define RUU_SQL_MAX_STMT 256
static sqlite3* g_sql_db[RUU_SQL_MAX_DB];
static sqlite3_stmt* g_sql_stmt[RUU_SQL_MAX_STMT];
static int g_sql_stmt_db[RUU_SQL_MAX_STMT];
static sqlite3* sql_get_db(int64_t h) { return (h > 0 && h < RUU_SQL_MAX_DB) ? g_sql_db[h] : NULL; }
static sqlite3_stmt* sql_get_stmt(int64_t st) { return (st > 0 && st < RUU_SQL_MAX_STMT) ? g_sql_stmt[st] : NULL; }
char* ruu_std_sql_open(const char* path) {
  char* err = NULL;
  char* resolved = NULL;
  const char* use = path;
  if (strcmp(path, ":memory:") != 0) {
    resolved = fs_abs(path, &err);
    if (!resolved) return err;
    use = resolved;
  }
  sqlite3* db = NULL;
  int rc = sqlite3_open_v2(use, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, NULL);
  if (resolved) free(resolved);
  if (rc != SQLITE_OK) {
    char* r = std_err("sql::open", db ? sqlite3_errmsg(db) : "out of memory");
    if (db) sqlite3_close_v2(db);
    return r;
  }
  for (int i = 1; i < RUU_SQL_MAX_DB; i++) {
    if (!g_sql_db[i]) { ruu_handles_arm(); g_sql_db[i] = db; return std_ok_i64(i); }
  }
  sqlite3_close_v2(db);
  return std_err("sql::open", "too many open databases (32)");
}
int64_t ruu_std_sql_close(int64_t h) {
  if (!sql_get_db(h)) return 1;
  for (int i = 1; i < RUU_SQL_MAX_STMT; i++) {
    if (g_sql_stmt[i] && g_sql_stmt_db[i] == (int)h) { sqlite3_finalize(g_sql_stmt[i]); g_sql_stmt[i] = NULL; }
  }
  sqlite3_close_v2(g_sql_db[h]);
  g_sql_db[h] = NULL;
  return 0;
}
char* ruu_std_sql_exec(int64_t h, const char* sql) {
  sqlite3* db = sql_get_db(h);
  if (!db) return std_err("sql::exec", "not an open database handle");
  char* msg = NULL;
  int rc = sqlite3_exec(db, sql, NULL, NULL, &msg);
  if (rc != SQLITE_OK) {
    char* r = std_err("sql::exec", msg ? msg : sqlite3_errmsg(db));
    sqlite3_free(msg);
    return r;
  }
  return std_ok_i64((int64_t)sqlite3_changes64(db));
}
char* ruu_std_sql_prepare(int64_t h, const char* sql) {
  sqlite3* db = sql_get_db(h);
  if (!db) return std_err("sql::prepare", "not an open database handle");
  sqlite3_stmt* st = NULL;
  int rc = sqlite3_prepare_v2(db, sql, -1, &st, NULL);
  if (rc != SQLITE_OK) return std_err("sql::prepare", sqlite3_errmsg(db));
  if (!st) return std_err("sql::prepare", "the statement is empty");
  for (int i = 1; i < RUU_SQL_MAX_STMT; i++) {
    if (!g_sql_stmt[i]) { g_sql_stmt[i] = st; g_sql_stmt_db[i] = (int)h; return std_ok_i64(i); }
  }
  sqlite3_finalize(st);
  return std_err("sql::prepare", "too many open statements (256)");
}
int64_t ruu_std_sql_bind_text(int64_t st, int64_t idx, const char* s) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_bind_text(p, (int)idx, s, -1, SQLITE_TRANSIENT) : -1;
}
int64_t ruu_std_sql_bind_int(int64_t st, int64_t idx, int64_t v) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_bind_int64(p, (int)idx, v) : -1;
}
int64_t ruu_std_sql_bind_float(int64_t st, int64_t idx, double v) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_bind_double(p, (int)idx, v) : -1;
}
int64_t ruu_std_sql_bind_null(int64_t st, int64_t idx) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_bind_null(p, (int)idx) : -1;
}
int64_t ruu_std_sql_bind_bytes(int64_t st, int64_t idx, const char* b) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_bind_blob(p, (int)idx, crypto_data((char*)b), (int)crypto_len(b), SQLITE_TRANSIENT) : -1;
}
int64_t ruu_std_sql_step(int64_t st) {
  sqlite3_stmt* p = sql_get_stmt(st);
  if (!p) return -1;
  int rc = sqlite3_step(p);
  if (rc == SQLITE_ROW) return 1;
  if (rc == SQLITE_DONE) return 0;
  return -(int64_t)rc;
}
int64_t ruu_std_sql_reset(int64_t st) {
  sqlite3_stmt* p = sql_get_stmt(st);
  if (!p) return -1;
  sqlite3_reset(p);
  return 0;
}
int64_t ruu_std_sql_clear_bindings(int64_t st) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_clear_bindings(p) : -1;
}
int64_t ruu_std_sql_column_count(int64_t st) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return p ? sqlite3_column_count(p) : 0;
}
static int sql_col_ok(sqlite3_stmt* p, int64_t i) { return p && i >= 0 && i < sqlite3_column_count(p); }
char* ruu_std_sql_column_name(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  const char* n = sql_col_ok(p, i) ? sqlite3_column_name(p, (int)i) : NULL;
  if (!n) n = "";
  return dup_range(n, strlen(n));
}
int64_t ruu_std_sql_column_type(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return sql_col_ok(p, i) ? sqlite3_column_type(p, (int)i) : 5; // out of range reads as NULL
}
int64_t ruu_std_sql_column_int(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return sql_col_ok(p, i) ? (int64_t)sqlite3_column_int64(p, (int)i) : 0;
}
double ruu_std_sql_column_float(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  return sql_col_ok(p, i) ? sqlite3_column_double(p, (int)i) : 0.0;
}
char* ruu_std_sql_column_text(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  if (sql_col_ok(p, i)) {
    const unsigned char* t = sqlite3_column_text(p, (int)i);
    if (t) return dup_range((const char*)t, strlen((const char*)t));
  }
  return dup_range("", 0);
}
char* ruu_std_sql_column_bytes(int64_t st, int64_t i) {
  sqlite3_stmt* p = sql_get_stmt(st);
  int64_t n = 0;
  const void* d = NULL;
  if (sql_col_ok(p, i)) {
    n = sqlite3_column_bytes(p, (int)i);
    d = sqlite3_column_blob(p, (int)i);
  }
  if (!d) n = 0;
  char* out = crypto_block(n);
  if (n > 0) memcpy(crypto_data(out), d, (size_t)n);
  return out;
}
int64_t ruu_std_sql_finalize(int64_t st) {
  sqlite3_stmt* p = sql_get_stmt(st);
  if (!p) return 0;
  sqlite3_finalize(p);
  g_sql_stmt[st] = NULL;
  return 0;
}
char* ruu_std_sql_errmsg(int64_t h) {
  sqlite3* db = sql_get_db(h);
  const char* m = db ? sqlite3_errmsg(db) : "not an open database handle";
  return dup_range(m, strlen(m));
}
char* ruu_std_sql_changes(int64_t h) {
  sqlite3* db = sql_get_db(h);
  if (!db) return std_err("sql::changes", "not an open database handle");
  return std_ok_i64((int64_t)sqlite3_changes64(db));
}
char* ruu_std_sql_last_insert_id(int64_t h) {
  sqlite3* db = sql_get_db(h);
  if (!db) return std_err("sql::last_insert_id", "not an open database handle");
  return std_ok_i64((int64_t)sqlite3_last_insert_rowid(db));
}
char* ruu_std_sql_libversion(void) {
  const char* v = sqlite3_libversion();
  return dup_range(v, strlen(v));
}
#endif

// Runs at process exit (atexit, armed on the first opened handle). Frees whatever the program
// left open, in dependency order: statements before databases, glyph bitmaps before runs, runs
// before fonts. Silent: a leaked handle is the program's bug, but exit cleanup must never add
// output. (ruu audit reports unclosed handles statically as E-A120.)
static void ruu_handles_cleanup(void) {
#if !defined(__wasi__)
  net_close_all();
#endif
#if defined(RUU_SQLITE) && !defined(__wasi__)
  for (int i = 1; i < RUU_SQL_MAX_STMT; i++) if (g_sql_stmt[i]) { sqlite3_finalize(g_sql_stmt[i]); g_sql_stmt[i] = NULL; }
  for (int i = 1; i < RUU_SQL_MAX_DB; i++) if (g_sql_db[i]) { sqlite3_close_v2(g_sql_db[i]); g_sql_db[i] = NULL; }
#endif
#ifdef RUU_VENDOR_STB
  for (int i = 1; i < RUU_IMG_MAX; i++) if (g_img[i].px) { stbi_image_free(g_img[i].px); g_img[i].px = NULL; g_img[i].w = g_img[i].h = 0; }
#endif
#ifdef RUU_VENDOR_TEXT
  for (int i = 0; i < RUU_TRK_MAX; i++) {
    if (g_trk_bm[i]) { rt_bm_free(g_trk_bm[i]); g_trk_bm[i] = 0; }
  }
  for (int i = 0; i < RUU_TRK_MAX; i++) {
    if (g_trk_run[i]) { rt_run_free(g_trk_run[i]); g_trk_run[i] = 0; }
  }
  for (int i = 0; i < RUU_TRK_MAX; i++) {
    if (g_trk_font[i]) { rt_font_free(g_trk_font[i]); g_trk_font[i] = 0; }
  }
#endif
}

// ---- std::filesystem ----
// Paths are resolved lexically against the root baked in at build time (RUU_FS_ROOT, the
// program's directory, or --fs-root), the way the interpreter does; --fs-open bakes no root
// and a relative path then resolves against the working directory. Symlinks are followed by
// the operating system, as in the interpreter: the confinement is a lexical check.
#if defined(_WIN32)
#include <io.h>
#include <direct.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <dirent.h>
#elif !defined(RUU_ANDROID)
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/stat.h>
#include <dirent.h>
#endif
#if defined(_WIN32)
// mingw-w64's plain stat is 32-bit off_t; the explicit 64-bit calls keep sizes exact.
// The narrow CRT path APIs interpret bytes in the ANSI codepage, not UTF-8, so every
// filesystem call goes through the wide wrappers below (defined just after win_widen).
#define fs_stat_t struct _stat64
#define fs_fstat _fstat64
static int fs_stat(const char* p, fs_stat_t* st);
static int fs_mkdir1(const char* p);
static int fs_open_flags(const char* p, int oflag);
static int fs_unlink1(const char* p);
static int fs_rmdir1(const char* p);
static int fs_rename1(const char* a, const char* b);
static char* fs_getcwd(char* buf, size_t cap);
#else
#define fs_stat_t struct stat
#define fs_stat stat
#define fs_fstat fstat
#define fs_mkdir1(p) mkdir((p), 0777)
#define fs_open_flags(p, f) open((p), (f), 0666)
#define fs_unlink1 unlink
#define fs_rmdir1 rmdir
#define fs_rename1 rename
#define fs_getcwd(b, c) getcwd((b), (c))
#endif
#ifndef O_BINARY
#define O_BINARY 0 // POSIX has no text translation; Windows opens must not mangle CRLF
#endif
#ifndef RUU_FS_OPEN
// The build bakes the filesystem root into the program object, not into this runtime, so one
// compiled runtime serves every program. A build that links this object must define the symbol;
// a link that forgets it fails here rather than running with a NULL root and confining every
// path to the working directory.
extern const char* const ruu_fs_root_default;
#endif
static RUU_TLS const char* g_fs_ecode;
static RUU_TLS char g_fs_emsg[1200];
static char* fs_errv(const char* code, const char* fmt, const char* a) {
  snprintf(g_fs_emsg, sizeof g_fs_emsg, fmt, a);
  return std_err(code, g_fs_emsg);
}
static char* fs_errno(int en, const char* shown) {
  switch (en) {
    case ENOENT: return fs_errv("fs::not_found", "no such file or directory: %s", shown);
    case EEXIST: return fs_errv("fs::exists", "already exists: %s", shown);
    case ENOTDIR: return fs_errv("fs::not_a_dir", "not a directory: %s", shown);
    case EISDIR: return fs_errv("fs::is_dir", "is a directory: %s", shown);
    case EACCES: case EPERM: case EROFS: return fs_errv("fs::permission", "permission denied: %s", shown);
  }
  char buf[1100];
  snprintf(buf, sizeof buf, "%s: %s", shown, strerror(en));
  return std_err("fs::io", buf);
}
// Lexical resolve: returns a malloc'd absolute path with "." and ".." folded, or NULL with
// *err set (an Err result) when the path is empty or leaves the root.
#if defined(_WIN32)
static wchar_t* win_widen(const char* s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
  if (n <= 0) return NULL;
  wchar_t* w = (wchar_t*)malloc((size_t)n * 2);
  if (!w || MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n) <= 0) { free(w); return NULL; }
  return w;
}
static int fs_stat(const char* p, fs_stat_t* st) { wchar_t* w = win_widen(p); if (!w) { errno = ENOENT; return -1; } int r = _wstat64(w, st); free(w); return r; }
static int fs_mkdir1(const char* p) { wchar_t* w = win_widen(p); if (!w) { errno = ENOENT; return -1; } int r = _wmkdir(w); free(w); return r; }
static int fs_open_flags(const char* p, int oflag) { wchar_t* w = win_widen(p); if (!w) { errno = ENOENT; return -1; } int r = _wopen(w, oflag, 0666); free(w); return r; }
static int fs_unlink1(const char* p) { wchar_t* w = win_widen(p); if (!w) { errno = ENOENT; return -1; } int r = _wunlink(w); free(w); return r; }
static int fs_rmdir1(const char* p) { wchar_t* w = win_widen(p); if (!w) { errno = ENOENT; return -1; } int r = _wrmdir(w); free(w); return r; }
static int fs_rename1(const char* a, const char* b) {
  wchar_t* wa = win_widen(a); wchar_t* wb = win_widen(b);
  if (!wa || !wb) { free(wa); free(wb); errno = ENOENT; return -1; }
  int r = _wrename(wa, wb); free(wa); free(wb); return r;
}
static char* fs_getcwd(char* buf, size_t cap) {
  wchar_t* w = _wgetcwd(NULL, 0);
  if (!w) return NULL;
  int r = WideCharToMultiByte(CP_UTF8, 0, w, -1, buf, (int)cap, NULL, NULL);
  free(w);
  if (r <= 0) return NULL;
  // _wgetcwd returns backslashes (unlike mingw's narrow getcwd); fs_abs folds '/'.
  for (char* c = buf; *c; c++) if (*c == '\\') *c = '/';
  return buf;
}
static int fs_real(const char* path, char* res, size_t cap) {
  size_t n = strlen(path);
  char* tmp = (char*)malloc(n + 2);
  memcpy(tmp, path, n + 1);
  char rest[8192]; rest[0] = 0;
  for (;;) {
    wchar_t* w = win_widen(tmp);
    if (!w) { free(tmp); return -1; }
    HANDLE h = CreateFileW(w, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (h == INVALID_HANDLE_VALUE) {
      // A reparse point whose target is missing: the dangling-symlink case, like lstat.
      HANDLE h2 = CreateFileW(w, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
      free(w);
      if (h2 != INVALID_HANDLE_VALUE) { CloseHandle(h2); free(tmp); return -1; }
      char* sl = strrchr(tmp, '/');
      if (!sl) { free(tmp); return -1; }
      char piece[4096];
      snprintf(piece, sizeof piece, "%s%s", sl, rest);
      snprintf(rest, sizeof rest, "%s", piece);
      if (sl == tmp) tmp[1] = 0; else *sl = 0;
      continue;
    }
    free(w);
    wchar_t rp[4096];
    DWORD rn = GetFinalPathNameByHandleW(h, rp, 4096, VOLUME_NAME_DOS);
    CloseHandle(h);
    if (rn == 0 || rn >= 4096) { free(tmp); return -1; }
    char nb[8192];
    if (WideCharToMultiByte(CP_UTF8, 0, rp, -1, nb, sizeof nb, NULL, NULL) <= 0) { free(tmp); return -1; }
    char* rp8 = nb;
    if (strncmp(rp8, "\\\\?\\", 4) == 0) rp8 += 4; // the \\?\ device prefix
    for (char* c = rp8; *c; c++) if (*c == '\\') *c = '/';
    int wn = snprintf(res, cap, "%s%s", strcmp(rp8, "/") == 0 ? "" : rp8, rest);
    free(tmp);
    return (wn < 0 || (size_t)wn >= cap) ? -1 : 0;
  }
}
#elif !defined(__wasi__)
// Symlinks: resolve the nearest existing ancestor of a path; -1 for a dangling symlink.
static int fs_real(const char* path, char* res, size_t cap) {
  size_t n = strlen(path);
  char* tmp = (char*)malloc(n + 2);
  memcpy(tmp, path, n + 1);
  char rest[8192]; rest[0] = 0;
  for (;;) {
    char rp[4096];
    if (realpath(tmp, rp)) {
      int w = snprintf(res, cap, "%s%s", strcmp(rp, "/") == 0 ? "" : rp, rest);
      free(tmp);
      return (w < 0 || (size_t)w >= cap) ? -1 : 0;
    }
    struct stat ls;
    if (lstat(tmp, &ls) == 0 && S_ISLNK(ls.st_mode)) { free(tmp); return -1; }
    char* sl = strrchr(tmp, '/');
    if (!sl) { free(tmp); return -1; }
    char piece[4096];
    snprintf(piece, sizeof piece, "%s%s", sl, rest);
    snprintf(rest, sizeof rest, "%s", piece);
    if (sl == tmp) tmp[1] = 0; else *sl = 0;
  }
}
#endif
#if !defined(__wasi__)
static int fs_real_inside(const char* abs, const char* root) {
  char a[8192], r[8192];
  if (fs_real(abs, a, sizeof a) != 0 || fs_real(root, r, sizeof r) != 0) return 0;
  size_t rn = strlen(r);
  return strncmp(a, r, rn) == 0 && (a[rn] == 0 || a[rn] == '/' || (rn == 1 && r[0] == '/'));
}
#endif
static char* fs_abs(const char* raw, char** err) {
  if (raw[0] == 0) { *err = std_err("fs::bad_path", "path is empty"); return NULL; }
  char cwd[4096];
#ifdef RUU_FS_OPEN
  const char* root = NULL;
#else
  const char* root = ruu_fs_root_default;
#endif
#ifndef RUU_FS_OPEN
  const char* override = getenv("RUU_FS_ROOT");
  if (override && override[0]) root = override;
  if (!root) {
#if defined(__wasi__)
    const char* wc = getenv("RUU_CWD");
    if (wc && wc[0] == '/') snprintf(cwd, sizeof cwd, "%s", wc); else
#endif
    if (!fs_getcwd(cwd, sizeof cwd)) { cwd[0] = '/'; cwd[1] = 0; }
    root = cwd;
  }
#else
  root = NULL;
#endif
#if defined(_WIN32)
  // The lexical fold works on '/' separators; a drive letter makes a path absolute.
  char* rawbuf = (char*)malloc(strlen(raw) + 1);
  { size_t bn = strlen(raw); memcpy(rawbuf, raw, bn + 1); for (size_t i = 0; i < bn; i++) if (rawbuf[i] == '\\') rawbuf[i] = '/'; }
  raw = rawbuf;
#endif
  size_t rl = strlen(raw);
  char* joined;
#if defined(_WIN32)
  int is_abs = raw[0] == '/' || (rl >= 3 && ((raw[0] >= 'A' && raw[0] <= 'Z') || (raw[0] >= 'a' && raw[0] <= 'z')) && raw[1] == ':' && raw[2] == '/');
#else
  int is_abs = raw[0] == '/';
#endif
  if (is_abs) {
    joined = (char*)malloc(rl + 2); memcpy(joined, raw, rl + 1);
  } else {
    const char* base = root;
    if (!base) {
#if defined(__wasi__)
      const char* wc = getenv("RUU_CWD"); // node:wasi has no working directory; the harness passes it
      if (wc && wc[0] == '/') { snprintf(cwd, sizeof cwd, "%s", wc); } else
#endif
      if (!fs_getcwd(cwd, sizeof cwd)) { cwd[0] = '/'; cwd[1] = 0; }
      base = cwd;
    }
    size_t bl = strlen(base);
    joined = (char*)malloc(bl + rl + 3);
    memcpy(joined, base, bl); joined[bl] = '/'; memcpy(joined + bl + 1, raw, rl + 1);
  }
#if defined(_WIN32)
  char rootbuf[4096];
  if (root) { snprintf(rootbuf, sizeof rootbuf, "%s", root); for (char* c = rootbuf; *c; c++) if (*c == '\\') *c = '/'; root = rootbuf; }
#endif
  size_t jl = strlen(joined);
  char* out = (char*)malloc(jl + 2);
  size_t on = 0;
  const char* p = joined;
#if defined(_WIN32)
  if (joined[0] && joined[1] == ':' && joined[2] == '/') { out[on++] = joined[0]; out[on++] = ':'; p = joined + 2; }
#endif
  while (*p) {
    while (*p == '/') p++;
    if (!*p) break;
    const char* q = p;
    while (*q && *q != '/') q++;
    size_t n = (size_t)(q - p);
    if (n == 1 && p[0] == '.') { }
    else if (n == 2 && p[0] == '.' && p[1] == '.') { while (on > 0 && out[on - 1] != '/') on--; if (on > 0) on--; }
    else { out[on++] = '/'; memcpy(out + on, p, n); on += n; }
    p = q;
  }
  if (on == 0) out[on++] = '/';
  out[on] = 0;
  free(joined);
  if (root) {
    size_t rn = strlen(root);
    int inside = strncmp(out, root, rn) == 0 && (out[rn] == 0 || out[rn] == '/' || (rn == 1 && root[0] == '/'));
#if !defined(__wasi__)
    if (inside && !fs_real_inside(out, root)) inside = 0;
#endif
    if (!inside) { free(out); *err = fs_errv("fs::outside_root", "path escapes the filesystem root: %s (this binary's root, baked in at build time; rebuild with --fs-root=<dir> or --fs-open)", raw);
#if defined(_WIN32)
      free(rawbuf);
#endif
      return NULL; }
  }
#if defined(_WIN32)
  free(rawbuf);
#endif
  return out;
}
static int fs_pred(const char* raw, int kind) {
  char* err = NULL;
  char* a = fs_abs(raw, &err);
  if (!a) return 0;
  fs_stat_t st;
  int ok = fs_stat(a, &st) == 0;
  free(a);
  if (!ok) return 0;
  if (kind == 1) return S_ISREG(st.st_mode) != 0;
  if (kind == 2) return S_ISDIR(st.st_mode) != 0;
  return 1;
}
int32_t ruu_std_fs_exists(const char* p) { return fs_pred(p, 0); }
int32_t ruu_std_fs_is_file(const char* p) { return fs_pred(p, 1); }
int32_t ruu_std_fs_is_dir(const char* p) { return fs_pred(p, 2); }
static char* fs_unit(void) { int64_t z = 0; return std_res(0, &z); }
static int fs_read_all(const char* a, unsigned char** buf, size_t* n, int* en) {
  int fd = fs_open_flags(a, O_RDONLY | O_BINARY);
  if (fd < 0) { *en = errno; return 0; }
  fs_stat_t fst;
  if (fs_fstat(fd, &fst) == 0 && S_ISDIR(fst.st_mode)) { *en = EISDIR; close(fd); return 0; }
  size_t cap = 4096, len = 0;
  unsigned char* b = (unsigned char*)malloc(cap);
  for (;;) {
    if (len == cap) { cap *= 2; b = (unsigned char*)realloc(b, cap); }
    ssize_t r = read(fd, b + len, cap - len);
    if (r < 0) { *en = errno; close(fd); free(b); return 0; }
    if (r == 0) break;
    len += (size_t)r;
  }
  close(fd);
  *buf = b; *n = len;
  return 1;
}
static int fs_write_all(const char* a, const unsigned char* d, size_t n, int flags, int* en) {
  int fd = fs_open_flags(a, O_WRONLY | O_CREAT | O_BINARY | flags);
  if (fd < 0) { *en = errno; return 0; }
  size_t at = 0;
  while (at < n) {
    ssize_t w = write(fd, d + at, n - at);
    if (w < 0) { *en = errno; close(fd); return 0; }
    at += (size_t)w;
  }
  close(fd);
  return 1;
}
// WHATWG fatal UTF-8 check: no overlong forms, no surrogates, nothing past U+10FFFF.
static int fs_valid_utf8(const unsigned char* s, size_t n) {
  size_t i = 0;
  while (i < n) {
    unsigned char c = s[i];
    if (c < 0x80) { i++; continue; }
    size_t k; unsigned char lo = 0x80, hi = 0xBF;
    if (c >= 0xC2 && c <= 0xDF) k = 1;
    else if (c >= 0xE0 && c <= 0xEF) { k = 2; if (c == 0xE0) lo = 0xA0; if (c == 0xED) hi = 0x9F; }
    else if (c >= 0xF0 && c <= 0xF4) { k = 3; if (c == 0xF0) lo = 0x90; if (c == 0xF4) hi = 0x8F; }
    else return 0;
    if (i + k >= n) return 0;
    if (i + 1 >= n || s[i + 1] < lo || s[i + 1] > hi) return 0;
    for (size_t j = 2; j <= k; j++) if (i + j >= n || (s[i + j] & 0xC0) != 0x80) return 0;
    i += k + 1;
  }
  return 1;
}
char* ruu_std_fs_read_text(const char* p, const char* file, int32_t line, int32_t col) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  unsigned char* b; size_t n; int en = 0;
  int ok = fs_read_all(a, &b, &n, &en);
  free(a);
  if (!ok) return fs_errno(en, p);
  if (!fs_valid_utf8(b, n)) { free(b); return fs_errv("fs::not_utf8", "file is not valid UTF-8: %s", p); }
  size_t from = (n >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF) ? 3 : 0;
  if (memchr(b + from, 0, n - from)) { free(b); std_value_trap(file, line, col, "fs::read_text: the file contains a NUL byte, which a string cannot hold in the llvm backend (std::bad_arg)"); }
  char* t = dup_range((const char*)b + from, n - from);
  free(b);
  return std_ok_ptr(t);
}
char* ruu_std_fs_read_bytes(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  unsigned char* b; size_t n; int en = 0;
  int ok = fs_read_all(a, &b, &n, &en);
  free(a);
  if (!ok) return fs_errno(en, p);
  char* blk = crypto_block((int64_t)n);
  memcpy(crypto_data(blk), b, n);
  free(b);
  return std_ok_ptr(blk);
}
// A window into a file: at most len bytes starting at offset. pread is the portable way to do this
// on POSIX (Linux, bionic, WASI): it reads at an offset without moving the file position, so one
// descriptor per call is all the state there is. Windows has no pread, so it seeks once and reads.
// The runtime compiles as plain C99 with no feature macros, so <unistd.h> does not declare pread;
// declaring it here is the whole cost of using the call that needs no seek state. The declaration
// matches Linux, bionic and WASI, and a platform that also declares it sees the same signature.
#if !defined(_WIN32)
extern ssize_t pread(int, void*, size_t, off_t);
#endif
// A read that ends early (the file is shorter than the window) returns what it got, never an
// error, and the length is bounded so a wrong size cannot ask for an unbounded allocation.
char* ruu_std_fs_read_range(const char* p, int64_t off, int64_t len) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  if (off < 0) { free(a); return std_err("std::bad_arg", "offset must not be negative"); }
  if (len < 0) { free(a); return std_err("std::bad_arg", "len must not be negative"); }
  if (len > 67108864) { free(a); return std_err("std::bad_arg", "len must be at most 67108864 bytes"); }
  int fd = fs_open_flags(a, O_RDONLY | O_BINARY);
  if (fd < 0) { int en = errno; free(a); return fs_errno(en, p); }
  unsigned char* buf = (unsigned char*)malloc((size_t)(len > 0 ? len : 1));
  if (!buf) { close(fd); free(a); return fs_errv("std::bad_alloc", "out of memory reading %s", p); }
#if defined(_WIN32)
  if (_lseeki64(fd, (__int64)off, SEEK_SET) < 0) {
    int en = errno; free(buf); close(fd); free(a); return fs_errno(en, p);
  }
#endif
  size_t got = 0;
  while (got < (size_t)len) {
    long long r;
#if defined(_WIN32)
    r = _read(fd, buf + got, (unsigned)(len - got));
#else
    r = (long long)pread(fd, buf + got, (size_t)(len - got), (off_t)(off + (int64_t)got));
#endif
    if (r < 0) {
      if (errno == EINTR) continue;
      int en = errno; free(buf); close(fd); free(a); return fs_errno(en, p);
    }
    if (r == 0) break;
    got += (size_t)r;
  }
  close(fd);
  free(a);
  char* blk = crypto_block((int64_t)got);
  memcpy(crypto_data(blk), buf, got);
  free(buf);
  return std_ok_ptr(blk);
}
char* ruu_std_fs_write_text(const char* p, const char* s) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  int en = 0; int ok = fs_write_all(a, (const unsigned char*)s, strlen(s), O_TRUNC, &en);
  free(a);
  return ok ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_append_text(const char* p, const char* s) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  int en = 0; int ok = fs_write_all(a, (const unsigned char*)s, strlen(s), O_APPEND, &en);
  free(a);
  return ok ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_write_bytes(const char* p, const char* blk) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  int en = 0; int ok = fs_write_all(a, (const unsigned char*)crypto_data((char*)blk), (size_t)crypto_len(blk), O_TRUNC, &en);
  free(a);
  return ok ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_size(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  fs_stat_t st; int r = fs_stat(a, &st); int en = errno;
  free(a);
  return r == 0 ? std_ok_i64((int64_t)st.st_size) : fs_errno(en, p);
}
char* ruu_std_fs_list_dir(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
#if defined(_WIN32)
  wchar_t* wp = win_widen(a);
  free(a);
  if (!wp) return fs_errv("fs::bad_path", "path is not valid UTF-8: %s", p);
  _WDIR* d = _wopendir(wp);
  free(wp);
  if (!d) return fs_errno(errno, p);
  char* v = ruu_rt_vec_new();
  struct _wdirent* e;
  while ((e = _wreaddir(d)) != NULL) {
    if (wcscmp(e->d_name, L".") == 0 || wcscmp(e->d_name, L"..") == 0) continue;
    char nb[1200];
    if (WideCharToMultiByte(CP_UTF8, 0, e->d_name, -1, nb, sizeof nb, NULL, NULL) <= 0) continue;
    std_vec_push_range(v, nb, strlen(nb));
  }
  _wclosedir(d);
  return std_ok_ptr(ruu_std_vec_sort_string(v));
#else
  DIR* d = opendir(a);
  int en = errno;
  free(a);
  if (!d) return fs_errno(en, p);
  char* v = ruu_rt_vec_new();
  struct dirent* e;
  while ((e = readdir(d)) != NULL) {
    if (strcmp(e->d_name, ".") == 0 || strcmp(e->d_name, "..") == 0) continue;
    std_vec_push_range(v, e->d_name, strlen(e->d_name));
  }
  closedir(d);
  return std_ok_ptr(ruu_std_vec_sort_string(v));
#endif
}
char* ruu_std_fs_create_dir(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  int r = fs_mkdir1(a); int en = errno;
  free(a);
  return r == 0 ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_create_dir_all(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  size_t n = strlen(a);
  size_t i0 = 1;
#if defined(_WIN32)
  if (n >= 2 && a[1] == ':') i0 = 3; // "D:" is a drive, not a directory to create
#endif
  for (size_t i = i0; i <= n; i++) {
    if (a[i] != '/' && a[i] != 0) continue;
    char save = a[i]; a[i] = 0;
    if (fs_mkdir1(a) != 0) {
      int en = errno;
      fs_stat_t st;
      if (en == EEXIST && fs_stat(a, &st) == 0 && S_ISDIR(st.st_mode)) { a[i] = save; continue; }
      if (en == EEXIST && save != 0) en = ENOTDIR;
      free(a);
      return fs_errno(en, p);
    }
    a[i] = save;
  }
  free(a);
  return fs_unit();
}
char* ruu_std_fs_remove_file(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  fs_stat_t st;
  int r;
#if defined(_WIN32)
  // Windows has no lstat: a symlink to a directory stats as a directory and is refused
  // (EISDIR) instead of being unlinked; a symlink to a file stats as a file and unlink
  // removes the link itself, which matches the POSIX behavior.
  if (fs_stat(a, &st) != 0) r = -1;
#else
  if (lstat(a, &st) != 0) r = -1;
#endif
  else if (S_ISDIR(st.st_mode)) { errno = EISDIR; r = -1; }
  else r = fs_unlink1(a);
  int en = errno;
  free(a);
  return r == 0 ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_remove_dir(const char* p) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  int r = fs_rmdir1(a); int en = errno;
  if (r != 0 && en == ENOTEMPTY) { // the one fs::io message that is worth matching word for word
    char buf[3000]; snprintf(buf, sizeof buf, "%s: ENOTEMPTY: directory not empty, rmdir '%s'", p, a);
    free(a);
    return std_err("fs::io", buf);
  }
  free(a);
  return r == 0 ? fs_unit() : fs_errno(en, p);
}
char* ruu_std_fs_rename(const char* p, const char* q) {
  char* err = NULL; char* a = fs_abs(p, &err);
  if (!a) return err;
  char* b = fs_abs(q, &err);
  if (!b) { free(a); return err; }
  int r = fs_rename1(a, b); int en = errno;
  free(a); free(b);
  char shown[2200]; snprintf(shown, sizeof shown, "%s -> %s", p, q);
  return r == 0 ? fs_unit() : fs_errno(en, shown);
}

char* ruu_std_str_join(const char* v, const char* sep) {
  int64_t n = vec_len_of(v);
  size_t ls = strlen(sep), total = 1;
  for (int64_t i = 0; i < n; i++) { const char* e; memcpy(&e, vec_data(v) + i * 8, 8); total += strlen(e) + (i ? ls : 0); }
  char* out = (char*)ruu_rt_alloc((int64_t)total);
  char* o = out;
  for (int64_t i = 0; i < n; i++) {
    const char* e; memcpy(&e, vec_data(v) + i * 8, 8);
    if (i) { memcpy(o, sep, ls); o += ls; }
    size_t le = strlen(e); memcpy(o, e, le); o += le;
  }
  *o = 0;
  return out;
}

// ---- persistent Map (string -> int64), sorted by UTF-16 key order ----
typedef struct RuuMapNode {
  const char* key; int64_t value;
  struct RuuMapNode *left, *right;
  uint64_t pre; // the key's first 8 bytes, big-endian and NUL padded, when all are ASCII (bit 63 clear); else bit 63 set
  int32_t height, count;
} RuuMapNode;
static int64_t pm_h(const RuuMapNode* n) { return n ? n->height : 0; }
static int64_t pm_n(const RuuMapNode* n) { return n ? n->count : 0; }
// Most comparisons are settled by the 8-byte prefix without touching the key's own memory (one cache miss
// less per tree level). ASCII bytes order the same in UTF-8 and UTF-16, and a NUL pad sorts before any
// character, exactly like str_compare's end-of-string rule. Anything else falls back to the full compare.
static uint64_t pm_prefix(const char* k) {
  uint64_t p = 0; const unsigned char* u = (const unsigned char*)k;
  for (int i = 0; i < 8; i++) {
    if (!u[i]) { p <<= 8 * (8 - i); return p; }
    if (u[i] >= 0x80) return (uint64_t)1 << 63;
    p = (p << 8) | u[i];
  }
  return p;
}
static int64_t pm_cmp(const char* k, uint64_t kp, const RuuMapNode* n) {
  if (!((kp | n->pre) >> 63)) {
    if (kp != n->pre) return kp < n->pre ? -1 : 1;
    if (!(kp & 0xff)) return 0; // both ended inside the prefix, and equal
  }
  return ruu_std_str_compare(k, n->key);
}
static RuuMapNode* pm_node(const char* k, uint64_t pre, int64_t v, RuuMapNode* l, RuuMapNode* r) {
  static RuuMapNode* chunk = NULL; static size_t used = 32768;
  if (used == 32768) { chunk = (RuuMapNode*)ruu_rt_alloc(32768 * sizeof(RuuMapNode)); used = 0; }
  RuuMapNode* n = &chunk[used++];
  n->key=k; n->pre=pre; n->value=v; n->left=l; n->right=r;
  n->height=1+(pm_h(l)>pm_h(r)?pm_h(l):pm_h(r)); n->count=1+pm_n(l)+pm_n(r);
  return n;
}
static RuuMapNode* pm_balance(const char* k, uint64_t pre, int64_t v, RuuMapNode* l, RuuMapNode* r) {
  if(pm_h(l)>pm_h(r)+1) {
    if(pm_h(l->left)<pm_h(l->right)) { RuuMapNode* q=l->right; return pm_node(q->key,q->pre,q->value,pm_node(l->key,l->pre,l->value,l->left,q->left),pm_node(k,pre,v,q->right,r)); }
    return pm_node(l->key,l->pre,l->value,l->left,pm_node(k,pre,v,l->right,r));
  }
  if(pm_h(r)>pm_h(l)+1) {
    if(pm_h(r->right)<pm_h(r->left)) { RuuMapNode* q=r->left; return pm_node(q->key,q->pre,q->value,pm_node(k,pre,v,l,q->left),pm_node(r->key,r->pre,r->value,q->right,r->right)); }
    return pm_node(r->key,r->pre,r->value,pm_node(k,pre,v,l,r->left),r->right);
  }
  return pm_node(k,pre,v,l,r);
}
// Keys live as long as the persistent nodes. Pool small copies without aliasing input.
static const char* pm_key_copy(const char* k) {
  static char* chunk = NULL; static size_t used = 65536;
  size_t len = strlen(k);
  if (len >= 65536) return dup_range(k, len);
  size_t size = len + 1;
  if (size > 65536 - used) { chunk = (char*)ruu_rt_alloc(65536); used = 0; }
  char* out = chunk + used; used += size; memcpy(out, k, size); return out;
}
static RuuMapNode* pm_put2(RuuMapNode* n, const char* k, uint64_t kp, int64_t v) {
  if(!n)return pm_node(pm_key_copy(k),kp,v,NULL,NULL);
  int64_t c=pm_cmp(k,kp,n);
  if(!c)return n->value == v ? n : pm_node(n->key,n->pre,v,n->left,n->right);
  if(c<0) { RuuMapNode* l=pm_put2(n->left,k,kp,v); return l==n->left ? n : pm_balance(n->key,n->pre,n->value,l,n->right); }
  RuuMapNode* r=pm_put2(n->right,k,kp,v); return r==n->right ? n : pm_balance(n->key,n->pre,n->value,n->left,r);
}
static RuuMapNode* pm_put(RuuMapNode* n, const char* k, int64_t v) { return pm_put2(n,k,pm_prefix(k),v); }
static RuuMapNode* pm_find2(RuuMapNode* n, const char* k, uint64_t kp) {
  while(n) { int64_t c=pm_cmp(k,kp,n); if(!c)return n; n=c<0?n->left:n->right; } return NULL;
}
static RuuMapNode* pm_find(RuuMapNode* n, const char* k) { return pm_find2(n,k,pm_prefix(k)); }
static RuuMapNode* pm_remove2(RuuMapNode* n, const char* k, uint64_t kp) {
  if(!n)return NULL;
  int64_t c=pm_cmp(k,kp,n);
  if(c<0) { RuuMapNode* l=pm_remove2(n->left,k,kp); return l==n->left ? n : pm_balance(n->key,n->pre,n->value,l,n->right); }
  if(c>0) { RuuMapNode* r=pm_remove2(n->right,k,kp); return r==n->right ? n : pm_balance(n->key,n->pre,n->value,n->left,r); }
  if(!n->left)return n->right; if(!n->right)return n->left;
  RuuMapNode* q=n->right; while(q->left)q=q->left;
  return pm_balance(q->key,q->pre,q->value,n->left,pm_remove2(n->right,q->key,q->pre));
}
static RuuMapNode* pm_remove(RuuMapNode* n, const char* k) { return pm_remove2(n,k,pm_prefix(k)); }
char* ruu_std_map_new(void) { return NULL; }
int64_t ruu_std_map_len(const char* m) { return pm_n((RuuMapNode*)m); }
char* ruu_std_map_set(const char* m, const char* k, int64_t v) { return (char*)pm_put((RuuMapNode*)m,k,v); }
char* ruu_std_map_get(const char* m, const char* k) { RuuMapNode* n=pm_find((RuuMapNode*)m,k); return n?std_opt_i64(n->value):NULL; }
int32_t ruu_std_map_has(const char* m, const char* k) { return pm_find((RuuMapNode*)m,k)!=NULL; }
char* ruu_std_map_remove(const char* m, const char* k) { return (char*)pm_remove((RuuMapNode*)m,k); }
static void pm_emit(RuuMapNode* n, char* v, int kind) {
  if(!n)return; pm_emit(n->left,v,kind);
  if(kind==0)std_vec_push_ptr(v,(char*)n->key);
  else if(kind==1){ char* slot=ruu_rt_vec_push_slot(v);memcpy(slot,&n->value,8); }
  else { char* t=(char*)ruu_rt_alloc(16);uint64_t p=(uint64_t)(uintptr_t)n->key;memcpy(t,&p,8);memcpy(t+8,&n->value,8);std_vec_push_ptr(v,t); }
  pm_emit(n->right,v,kind);
}
char* ruu_std_map_keys(const char* m) { char* v=ruu_rt_vec_new();pm_emit((RuuMapNode*)m,v,0);return v; }
char* ruu_std_map_values(const char* m) { char* v=ruu_rt_vec_new();pm_emit((RuuMapNode*)m,v,1);return v; }
char* ruu_std_map_pairs(const char* m) { char* v=ruu_rt_vec_new();pm_emit((RuuMapNode*)m,v,2);return v; }
static RuuMapNode* pm_merge(RuuMapNode* a,RuuMapNode* b) { if(!b)return a; a=pm_merge(a,b->left);a=pm_put(a,b->key,b->value);return pm_merge(a,b->right); }
char* ruu_std_map_merge(const char* a,const char* b) { return (char*)pm_merge((RuuMapNode*)a,(RuuMapNode*)b); }

// ---- StrMap and StrSet retain the sorted-block layout ----
// StrMap: n, then n key pointers, then n values. StrSet: n, then n keys.
// Keys use the same UTF-16 order as string::compare. Updates copy the block.
static int64_t map_n(const char* m) { int64_t n; memcpy(&n, m, 8); return n; }
static const char* map_key(const char* m, int64_t i) { uint64_t p; memcpy(&p, m + 8 + 8 * i, 8); return (const char*)(uintptr_t)p; }
static int64_t map_val(const char* m, int64_t i) { int64_t v; memcpy(&v, m + 8 + 8 * map_n(m) + 8 * i, 8); return v; }
static int64_t map_search(const char* m, const char* key) { // index, or -(insertion point) - 1
  int64_t lo = 0, hi = map_n(m) - 1;
  while (lo <= hi) {
    int64_t mid = (lo + hi) >> 1;
    int64_t c = ruu_std_str_compare(map_key(m, mid), key);
    if (c == 0) return mid;
    if (c < 0) lo = mid + 1; else hi = mid - 1;
  }
  return -lo - 1;
}
static char* map_block(int64_t n, int with_vals) {
  char* b = (char*)ruu_rt_alloc(8 + 8 * n + (with_vals ? 8 * n : 0) + 8);
  memcpy(b, &n, 8);
  return b;
}
static void map_put(char* b, int64_t i, const char* key, int64_t v, int with_vals) {
  uint64_t p = (uint64_t)(uintptr_t)key;
  memcpy(b + 8 + 8 * i, &p, 8);
  if (with_vals) memcpy(b + 8 + 8 * map_n(b) + 8 * i, &v, 8);
}
static char* legacy_map_new(void) { return map_block(0, 1); }
static int64_t legacy_map_len(const char* m) { return map_n(m); }
static char* map_insert(const char* m, const char* key, int64_t v, int with_vals) {
  int64_t n = map_n(m), at = map_search(m, key);
  if (at >= 0) {
    if (!with_vals) return (char*)m;
    char* b = map_block(n, 1);
    for (int64_t i = 0; i < n; i++) map_put(b, i, map_key(m, i), i == at ? v : map_val(m, i), 1);
    return b;
  }
  int64_t ins = -at - 1;
  char* b = map_block(n + 1, with_vals);
  for (int64_t i = 0, j = 0; i <= n; i++) {
    if (i == ins) { map_put(b, i, dup_range(key, strlen(key)), v, with_vals); continue; }
    map_put(b, i, map_key(m, j), with_vals ? map_val(m, j) : 0, with_vals);
    j++;
  }
  return b;
}
static char* legacy_map_set(const char* m, const char* key, int64_t v) { return map_insert(m, key, v, 1); }
// Text form and equality of the three blocks, as the interpreter shows them:
// kind 0 Map (persistent tree, walked in key order), 1 StrSet and 2 StrMap (flat blocks).
// Strings are shown bare.
static char* blk_cat(char* buf, size_t* len, size_t* cap, const char* s) {
  size_t n = strlen(s);
  if (*len + n + 1 > *cap) {
    size_t nc = (*cap + n + 1) * 2;
    char* nb = (char*)ruu_rt_alloc((int64_t)nc);
    memcpy(nb, buf, *len);
    buf = nb; *cap = nc;
  }
  memcpy(buf + *len, s, n); *len += n; buf[*len] = 0;
  return buf;
}
static void blk_walk(const RuuMapNode* n, const char** keys, int64_t* vals, int64_t* at) {
  if (!n) return;
  blk_walk(n->left, keys, vals, at);
  keys[*at] = n->key; vals[*at] = n->value; (*at)++;
  blk_walk(n->right, keys, vals, at);
}
static int64_t blk_load(const char* m, int64_t kind, const char*** keys, int64_t** vals) {
  int64_t n = kind == 0 ? pm_n((const RuuMapNode*)m) : map_n(m);
  *keys = (const char**)ruu_rt_alloc((n + 1) * 8);
  *vals = (int64_t*)ruu_rt_alloc((n + 1) * 8);
  if (kind == 0) { int64_t at = 0; blk_walk((const RuuMapNode*)m, *keys, *vals, &at); }
  else for (int64_t i = 0; i < n; i++) { (*keys)[i] = map_key(m, i); (*vals)[i] = kind == 2 ? map_val(m, i) : 0; }
  return n;
}
char* ruu_std_blk_tos(const char* m, int64_t kind) {
  size_t len = 0, cap = 64;
  char* b = (char*)ruu_rt_alloc((int64_t)cap);
  b[0] = 0;
  const char** keys; int64_t* vals;
  int64_t n = blk_load(m, kind, &keys, &vals);
  b = blk_cat(b, &len, &cap, kind == 1 ? "StrSet { items: [" : kind == 0 ? "Map { keys: [" : "StrMap { keys: [");
  for (int64_t i = 0; i < n; i++) { if (i) b = blk_cat(b, &len, &cap, ", "); b = blk_cat(b, &len, &cap, keys[i]); }
  if (kind != 1) {
    b = blk_cat(b, &len, &cap, "], values: [");
    for (int64_t i = 0; i < n; i++) {
      if (i) b = blk_cat(b, &len, &cap, ", ");
      if (kind == 0) b = blk_cat(b, &len, &cap, ruu_rt_i64_to_string(vals[i], "int64"));
      else b = blk_cat(b, &len, &cap, (const char*)(uintptr_t)vals[i]);
    }
  }
  b = blk_cat(b, &len, &cap, "] }");
  return b;
}
int32_t ruu_std_blk_eq(const char* a, const char* b, int64_t kind) {
  const char **ka, **kb; int64_t *va, *vb;
  int64_t n = blk_load(a, kind, &ka, &va);
  if (n != blk_load(b, kind, &kb, &vb)) return 0;
  for (int64_t i = 0; i < n; i++) {
    if (strcmp(ka[i], kb[i]) != 0) return 0;
    if (kind == 0 && va[i] != vb[i]) return 0;
    if (kind == 2 && strcmp((const char*)(uintptr_t)va[i], (const char*)(uintptr_t)vb[i]) != 0) return 0;
  }
  return 1;
}
char* ruu_std_smap_set(const char* m, const char* key, const char* v) { return map_insert(m, key, (int64_t)(uintptr_t)dup_range(v, strlen(v)), 1); }
static char* legacy_map_get(const char* m, const char* key) {
  int64_t at = map_search(m, key);
  return at >= 0 ? std_opt_i64(map_val(m, at)) : NULL;
}
static int32_t legacy_map_has(const char* m, const char* key) { return map_search(m, key) >= 0; }
static char* map_remove_at(const char* m, int64_t at, int with_vals) {
  int64_t n = map_n(m);
  char* b = map_block(n - 1, with_vals);
  for (int64_t i = 0, j = 0; i < n; i++) {
    if (i == at) continue;
    map_put(b, j, map_key(m, i), with_vals ? map_val(m, i) : 0, with_vals);
    j++;
  }
  return b;
}
static char* legacy_map_remove(const char* m, const char* key) {
  int64_t at = map_search(m, key);
  return at < 0 ? (char*)m : map_remove_at(m, at, 1);
}
static char* map_keys_vec(const char* m) {
  char* v = ruu_rt_vec_new();
  for (int64_t i = 0; i < map_n(m); i++) std_vec_push_ptr(v, (char*)map_key(m, i));
  return v;
}
static char* legacy_map_keys(const char* m) { return map_keys_vec(m); }
static char* legacy_map_values(const char* m) {
  char* v = ruu_rt_vec_new();
  for (int64_t i = 0; i < map_n(m); i++) { int64_t x = map_val(m, i); char* slot = ruu_rt_vec_push_slot(v); memcpy(slot, &x, 8); }
  return v;
}
static char* legacy_map_pairs(const char* m) {
  char* v = ruu_rt_vec_new();
  for (int64_t i = 0; i < map_n(m); i++) {
    char* t = (char*)ruu_rt_alloc(16);
    uint64_t p = (uint64_t)(uintptr_t)map_key(m, i); int64_t x = map_val(m, i);
    memcpy(t, &p, 8); memcpy(t + 8, &x, 8);
    std_vec_push_ptr(v, t);
  }
  return v;
}
static char* legacy_map_merge(const char* a, const char* b) {
  char* out = (char*)a;
  for (int64_t i = 0; i < map_n(b); i++) out = map_insert(out, map_key(b, i), map_val(b, i), 1);
  return out;
}
char* ruu_std_smap_new(void) { return legacy_map_new(); }
int64_t ruu_std_smap_len(const char* m) { return map_n(m); }
char* ruu_std_smap_get(const char* m, const char* key) { return legacy_map_get(m, key); }
int32_t ruu_std_smap_has(const char* m, const char* key) { return map_search(m, key) >= 0; }
char* ruu_std_smap_remove(const char* m, const char* key) { return legacy_map_remove(m, key); }
char* ruu_std_smap_keys(const char* m) { return map_keys_vec(m); }
char* ruu_std_smap_values(const char* m) { return legacy_map_values(m); }
char* ruu_std_smap_pairs(const char* m) { return legacy_map_pairs(m); }
char* ruu_std_smap_merge(const char* a, const char* b) { return legacy_map_merge(a, b); }
char* ruu_std_set_new(void) { return map_block(0, 0); }
int64_t ruu_std_set_len(const char* s) { return map_n(s); }
char* ruu_std_set_add(const char* s, const char* x) { return map_insert(s, x, 0, 0); }
int32_t ruu_std_set_has(const char* s, const char* x) { return map_search(s, x) >= 0; }
char* ruu_std_set_remove(const char* s, const char* x) {
  int64_t at = map_search(s, x);
  return at < 0 ? (char*)s : map_remove_at(s, at, 0);
}
char* ruu_std_set_items(const char* s) { return map_keys_vec(s); }
char* ruu_std_set_union(const char* a, const char* b) {
  char* out = (char*)a;
  for (int64_t i = 0; i < map_n(b); i++) out = map_insert(out, map_key(b, i), 0, 0);
  return out;
}
static char* set_filter(const char* a, const char* b, int keep_if_in) {
  int64_t n = 0;
  for (int64_t i = 0; i < map_n(a); i++) if ((map_search(b, map_key(a, i)) >= 0) == keep_if_in) n++;
  char* out = map_block(n, 0);
  for (int64_t i = 0, j = 0; i < map_n(a); i++) if ((map_search(b, map_key(a, i)) >= 0) == keep_if_in) map_put(out, j++, map_key(a, i), 0, 0);
  return out;
}
char* ruu_std_set_intersect(const char* a, const char* b) { return set_filter(a, b, 1); }
char* ruu_std_set_difference(const char* a, const char* b) { return set_filter(a, b, 0); }
int32_t ruu_std_set_is_subset(const char* a, const char* b) {
  for (int64_t i = 0; i < map_n(a); i++) if (map_search(b, map_key(a, i)) < 0) return 0;
  return 1;
}

// join, basename and dirname are text operations (POSIX path semantics, like node's path).
static char* fs_normalize(const char* in) {
  size_t n = strlen(in);
  int abs = n > 0 && in[0] == '/';
  int trail = n > 0 && in[n - 1] == '/';
  char* out = (char*)malloc(n + 3);
  size_t on = 0;
  const char* p = in;
  size_t depth = 0;
  if (abs) out[on++] = '/';
  size_t floor_on = on;
  while (*p) {
    while (*p == '/') p++;
    if (!*p) break;
    const char* q = p;
    while (*q && *q != '/') q++;
    size_t m = (size_t)(q - p);
    if (m == 1 && p[0] == '.') { }
    else if (m == 2 && p[0] == '.' && p[1] == '.') {
      if (depth > 0 && !(on >= 3 && out[on - 1] == '.' && out[on - 2] == '.' && (on == 2 || out[on - 3] == '/'))) {
        while (on > floor_on && out[on - 1] != '/') on--;
        if (on > floor_on) on--;
        depth--;
      } else if (!abs) { if (on > 0) out[on++] = '/'; out[on++] = '.'; out[on++] = '.'; }
    } else {
      if (on > floor_on || (on > 0 && !abs)) out[on++] = '/';
      memcpy(out + on, p, m); on += m; depth++;
    }
    p = q;
  }
  if (on == floor_on && !abs) { out[on++] = '.'; }
  if (trail && on > 0 && out[on - 1] != '/') out[on++] = '/';
  out[on] = 0;
  return out;
}
char* ruu_std_fs_join(const char* a, const char* b) {
  if (a[0] == 0 && b[0] == 0) return dup_range(".", 1);
  size_t la = strlen(a), lb = strlen(b);
  char* j = (char*)malloc(la + lb + 2);
  memcpy(j, a, la);
  size_t at = la;
  if (la && lb) j[at++] = '/';
  memcpy(j + at, b, lb); j[at + lb] = 0;
  char* r = fs_normalize(j);
  char* out = dup_range(r, strlen(r));
  free(j); free(r);
  return out;
}
char* ruu_std_fs_basename(const char* p) {
  size_t n = strlen(p);
  while (n > 1 && p[n - 1] == '/') n--;
  if (n == 1 && p[0] == '/') return dup_range("", 0);
  size_t s = n;
  while (s > 0 && p[s - 1] != '/') s--;
  return dup_range(p + s, n - s);
}
char* ruu_std_fs_dirname(const char* p) {
  size_t n = strlen(p);
  if (n == 0) return dup_range(".", 1);
  int has_root = p[0] == '/';
  long end = -1;
  int matched = 1;
  for (long i = (long)n - 1; i >= 1; i--) {
    if (p[i] == '/') { if (!matched) { end = i; break; } }
    else matched = 0;
  }
  if (end == -1) return has_root ? dup_range("/", 1) : dup_range(".", 1);
  if (has_root && end == 1) return dup_range("//", 2);
  return dup_range(p, (size_t)end);
}

// ---- std::float: the IEEE-754 float64 surface. Total: nothing traps, NaN propagates. ----
#ifndef RUU_NAN
#define RUU_NAN (0.0 / 0.0)
#endif
#ifndef RUU_INF
#define RUU_INF (1.0 / 0.0)
#endif
double ruu_std_float_pi(void) { return 3.14159265358979323846; }
double ruu_std_float_e(void) { return 2.71828182845904523536; }
double ruu_std_float_epsilon(void) { return 2.22044604925031308085e-16; }
double ruu_std_float_max_value(void) { return 1.79769313486231570815e308; }
double ruu_std_float_min_positive(void) { return 4.94065645841246544177e-324; }
double ruu_std_float_infinity(void) { return RUU_INF; }
double ruu_std_float_nan(void) { return RUU_NAN; }
int32_t ruu_std_float_is_nan(double x) { return x != x; }
int32_t ruu_std_float_is_finite(double x) { return isfinite(x) ? 1 : 0; }
int32_t ruu_std_float_is_infinite(double x) { return isinf(x) ? 1 : 0; }
// NaN in, NaN out; +-0 keeps its sign; everything else is +-1.
double ruu_std_float_sign(double x) { if (x != x) return x; return x > 0 ? 1.0 : x < 0 ? -1.0 : x; }
double ruu_std_float_abs(double x) { return fabs(x); }
double ruu_std_float_floor(double x) { return floor(x); }
double ruu_std_float_ceil(double x) { return ceil(x); }
double ruu_std_float_trunc(double x) { return trunc(x); }
double ruu_std_float_round(double x) { return round(x); }
double ruu_std_float_round_half_even(double x) { return rint(x); }
double ruu_std_float_fract(double x) { return x - trunc(x); }
double ruu_std_float_sqrt(double x) { return sqrt(x); }
double ruu_std_float_lerp(double a, double b, double t) { return a + (b - a) * t; }
double ruu_std_float_clamp(double x, double lo, double hi) { if (lo > hi) return RUU_NAN; return x < lo ? lo : x > hi ? hi : x; }

// ---- std::path: lexical paths in the forward-slash form, the same rules as std/path.js ----
static void path_file_span(const char* p, size_t n, size_t* out_s, size_t* out_e) {
  size_t e = n;
  while (e > 0 && p[e - 1] == '/') e--;
  size_t s = e;
  while (s > 0 && p[s - 1] != '/') s--;
  *out_s = s; *out_e = e;
}
static void path_ext_span(const char* p, size_t n, size_t* out_s, size_t* out_e) {
  size_t s, e;
  path_file_span(p, n, &s, &e);
  size_t dot = e;
  for (size_t i = e; i > s; i--) if (p[i - 1] == '.') { dot = i - 1; break; }
  if (dot == e || dot == s || dot + 1 == e) { *out_s = 0; *out_e = 0; return; }
  *out_s = dot + 1; *out_e = e;
}
char* ruu_std_path_separator(void) {
#if defined(_WIN32)
  return dup_range("\\", 1);
#else
  return dup_range("/", 1);
#endif
}
int32_t ruu_std_path_is_absolute(const char* p) { return p[0] == '/'; }
char* ruu_std_path_normalize(const char* p) {
  size_t n = strlen(p);
  int abs = n > 0 && p[0] == '/';
  char* buf = (char*)malloc(n + 1);
  memcpy(buf, p, n + 1);
  typedef struct { const char* s; size_t n; } path_seg;
  path_seg* stack = (path_seg*)malloc(sizeof(path_seg) * (n / 2 + 2));
  int top = 0;
  size_t i = 0;
  while (i < n) {
    while (i < n && buf[i] == '/') i++;
    if (i >= n) break;
    size_t s = i;
    while (i < n && buf[i] != '/') i++;
    path_seg g; g.s = buf + s; g.n = i - s;
    if (g.n == 1 && g.s[0] == '.') continue;
    if (g.n == 2 && g.s[0] == '.' && g.s[1] == '.') {
      if (top > 0 && !(stack[top - 1].n == 2 && stack[top - 1].s[0] == '.' && stack[top - 1].s[1] == '.')) { top--; continue; }
      if (abs) continue;
      stack[top++] = g;
      continue;
    }
    stack[top++] = g;
  }
  char* out = (char*)malloc(n + 3);
  size_t at = 0;
  if (abs) out[at++] = '/';
  for (int k = 0; k < top; k++) {
    if (k) out[at++] = '/';
    memcpy(out + at, stack[k].s, stack[k].n);
    at += stack[k].n;
  }
  if (at == 0) out[at++] = '.';
  out[at] = 0;
  char* res = dup_range(out, at);
  free(out); free(stack); free(buf);
  return res;
}
char* ruu_std_path_file_name(const char* p) {
  size_t s, e;
  path_file_span(p, strlen(p), &s, &e);
  return dup_range(p + s, e - s);
}
char* ruu_std_path_extension(const char* p) {
  size_t s, e;
  path_ext_span(p, strlen(p), &s, &e);
  return dup_range(p + s, e - s);
}
char* ruu_std_path_stem(const char* p) {
  size_t n = strlen(p), s, e, xs, xe;
  path_file_span(p, n, &s, &e);
  path_ext_span(p, n, &xs, &xe);
  size_t end = xe > xs ? xs - 1 : e;
  return dup_range(p + s, end - s);
}
char* ruu_std_path_parent(const char* p) {
  size_t n = strlen(p);
  size_t e = n;
  while (e > 0 && p[e - 1] == '/') e--;
  if (e == 0) return n > 0 ? dup_range("/", 1) : dup_range(".", 1);
  size_t s = e;
  while (s > 0 && p[s - 1] != '/') s--;
  if (s == 0) return dup_range(".", 1);
  size_t t = s;
  while (t > 0 && p[t - 1] == '/') t--;
  if (t == 0) return dup_range("/", 1);
  return dup_range(p, t);
}
char* ruu_std_path_with_extension(const char* p, const char* ext) {
  const char* x = ext;
  if (x[0] == '.') x++;
  size_t n = strlen(p), s, e, xs, xe;
  path_file_span(p, n, &s, &e);
  path_ext_span(p, n, &xs, &xe);
  size_t stem_end = xe > xs ? xs - 1 : e;
  size_t xl = strlen(x);
  char* out = (char*)malloc(stem_end + xl + 2);
  memcpy(out, p, stem_end);
  size_t at = stem_end;
  if (xl) { out[at++] = '.'; memcpy(out + at, x, xl); at += xl; }
  out[at] = 0;
  char* res = dup_range(out, at);
  free(out);
  return res;
}
char* ruu_std_path_components(const char* p) {
  char* norm = ruu_std_path_normalize(p);
  char* v = ruu_rt_vec_new();
  if (strcmp(norm, ".") == 0) { free(norm); return v; }
  int abs = norm[0] == '/';
  if (abs) std_vec_push_range(v, "/", 1);
  const char* q = norm + (abs ? 1 : 0);
  while (*q) {
    const char* at = strchr(q, '/');
    size_t len = at ? (size_t)(at - q) : strlen(q);
    if (len) std_vec_push_range(v, q, len);
    if (!at) break;
    q = at + 1;
  }
  free(norm);
  return v;
}

// ---- std::rand: xoshiro256** (Blackman and Vigna 2018), seeded through splitmix64.
// The same generator and the same sequence as std/rand.js, so a seeded run repeats on
// every backend. Not cryptographic: crypto::random_bytes is the OS CSPRNG. ----
static uint64_t rand_state[4];
static int rand_ready = 0;
static uint64_t rand_rotl(uint64_t x, int k) { return (x << k) | (x >> (64 - k)); }
static uint64_t rand_splitmix(uint64_t* x) {
  uint64_t z = (*x += 0x9E3779B97F4A7C15ULL);
  z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
  z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
  return z ^ (z >> 31);
}
static void rand_seed_state(uint64_t seed) {
  uint64_t x = seed;
  for (int i = 0; i < 4; i++) rand_state[i] = rand_splitmix(&x);
  rand_ready = 1;
}
static uint64_t rand_next(void) {
  if (!rand_ready) {
    unsigned char b[8];
    crypto_entropy(b, 8);
    uint64_t s = 0;
    for (int i = 7; i >= 0; i--) s = (s << 8) | (uint64_t)b[i];
    rand_seed_state(s);
  }
  uint64_t result = rand_rotl(rand_state[1] * 5, 7) * 9;
  uint64_t t = rand_state[1] << 17;
  rand_state[2] ^= rand_state[0];
  rand_state[3] ^= rand_state[1];
  rand_state[1] ^= rand_state[2];
  rand_state[0] ^= rand_state[3];
  rand_state[2] ^= t;
  rand_state[3] = rand_rotl(rand_state[3], 45);
  return result;
}
// Uniform in [0, range) with rejection instead of a remainder, so there is no modulo bias.
// range == 0 stands for 2^64, the whole 64-bit space.
static uint64_t rand_uniform(uint64_t range) {
  if (range == 0) return rand_next();
  uint64_t limit = (uint64_t)(0ULL - range) % range;
  for (;;) {
    uint64_t x = rand_next();
    if (x >= limit) return x % range;
  }
}
void ruu_std_rand_seed(int64_t s) { rand_seed_state((uint64_t)s); }
char* ruu_std_rand_int_in(int64_t lo, int64_t hi) {
  if (lo > hi) {
    char msg[96];
    snprintf(msg, sizeof msg, "int_in needs low <= high, got %lld > %lld", (long long)lo, (long long)hi);
    return std_err("std::bad_arg", msg);
  }
  uint64_t range = (uint64_t)hi - (uint64_t)lo + 1ULL;
  return std_ok_i64((int64_t)((uint64_t)lo + rand_uniform(range)));
}
char* ruu_std_rand_pick(int64_t n) {
  if (n <= 0) {
    char msg[64];
    snprintf(msg, sizeof msg, "pick needs a count above zero, got %lld", (long long)n);
    return std_err("std::bad_arg", msg);
  }
  return std_ok_i64((int64_t)rand_uniform((uint64_t)n));
}
double ruu_std_rand_float01(void) { return (double)(rand_next() >> 11) / 9007199254740992.0; }
int32_t ruu_std_rand_bool(void) { return (int32_t)(rand_next() & 1); }
char* ruu_std_rand_shuffle_int(const char* v) {
  int64_t n = vec_len_of(v);
  int64_t* a = (int64_t*)malloc(sizeof(int64_t) * (size_t)(n > 0 ? n : 1));
  for (int64_t i = 0; i < n; i++) a[i] = vec_i64_at(v, i);
  for (int64_t i = n - 1; i > 0; i--) {
    int64_t j = (int64_t)rand_uniform((uint64_t)(i + 1));
    int64_t t = a[i]; a[i] = a[j]; a[j] = t;
  }
  char* out = ruu_rt_vec_new();
  for (int64_t i = 0; i < n; i++) {
    char* slot = ruu_rt_vec_push_slot(out);
    memcpy(slot, &a[i], 8);
  }
  free(a);
  return out;
}

#if defined(RUU_WASM_HOST)
// wasm host imports (extern "js" on the wasm backend): what the page or harness calls back.
//   ruu_alloc(n)      memory the host fills with a string (NUL-terminated) or bytes (u64 length + data)
//   ruu_cb0(h)        run a fn() closure the program handed over
//   ruu_cb1(h, s)     run a fn(string) closure; s is a string made with ruu_alloc
//   ruu_cbf(h, x)     run a fn(float64) closure
__attribute__((export_name("ruu_alloc"))) void* ruu_alloc(int32_t n) { return ruu_xmalloc((size_t)n); }
#if defined(RUU_WASM_GC)
#define RUU_CB_IN() ruu_gc_depth++
#define RUU_CB_OUT() ruu_gc_depth--
#else
#define RUU_CB_IN() ((void)0)
#define RUU_CB_OUT() ((void)0)
#endif
__attribute__((export_name("ruu_cb0"))) void ruu_cb0(void* env) { RUU_CB_IN(); ((void (*)(void*))(*(void**)env))(env); ruu_rt_flush(); RUU_CB_OUT(); }
// Bytes ever carved from the program's heap, for host-side memory measurements.
__attribute__((export_name("ruu_heap_top"))) uint32_t ruu_heap_top(void) { return (uint32_t)ruu_taken; }
__attribute__((export_name("ruu_cbf"))) void ruu_cbf(void* env, double x) { RUU_CB_IN(); ((void (*)(void*, double))(*(void**)env))(env, x); ruu_rt_flush(); RUU_CB_OUT(); }
__attribute__((export_name("ruu_cb1"))) void ruu_cb1(void* env, const char* s) { RUU_CB_IN(); ((void (*)(void*, const char*))(*(void**)env))(env, s); ruu_rt_flush(); RUU_CB_OUT(); }
#endif
`;

llvmInternals.RUU_RT_C = RUU_RT_C;
llvmInternals.STD_NATIVES = STD_NATIVES;
llvmInternals.requireVendor = requireVendor;
llvmInternals.fsDefines = fsDefines;
llvmInternals.capDefines = capDefines;
