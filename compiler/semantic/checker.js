// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { parse } from '../parser/parser.js';
import * as ty from '../types/types.js';
import { STD, stdTypeFor, splitTypeArgs, stdParseType, SIGNATURES_PROBLEM } from './stdlib.js';
import { RENAMED_STD } from './renamed.js';


import { withPrelude, PRELUDE_PROBLEM } from './prelude.js';
import { checkOwnership, isCopyType } from './ownership.js';
import { checkDefiniteAssignment } from './definite-assignment.js';

const { UNIT, NEVER, ERR } = ty;
const prim = ty.prim;
const LITERALS = new Set(['IntLit', 'FloatLit', 'DecimalLit', 'NoneLit']);
const COMPARE = new Set(['<', '>', '<=', '>=']);
// WHICH TRAIT AN OPERATOR IS, and the method that trait declares. An operator on a user type is the
// trait's method: `a + b` is `a.add(b)`. Only the operators a program can define today are listed;
// one line here is the whole of what a new one costs in this file.
const OP_TRAITS = {
  '+': { trait: 'Add', method: 'add' },
  '*': { trait: 'Mul', method: 'mul' },
  '-': { trait: 'Sub', method: 'sub' },
  '/': { trait: 'Div', method: 'div' },
  '%': { trait: 'Rem', method: 'rem' },
};
// Names a reader reaches for when they want the length of a string, none of which is a method.
const LENGTHISH = new Set(['len', 'length', 'lenght', 'size', 'char_count', 'len_chars', 'count_chars']);
// The names people reach for when they want one byte of a string. They have no method, and the
// near-miss suggester below used to answer `s.byte_at(0)` with `string::byte_len(s, ...)`: a
// function that returns a LENGTH and takes one argument, so the reader who followed it got an
// arity error next. A byte is read from bytes, and the route is short enough to spell out.
const BYTE_READERS = new Set(['byte_at', 'byte', 'at', 'get', 'bytes', 'byte_len_at']);
// The operations `concurrent::` accepts, as plain names, for the unknown-name suggestion only.
// `concurrentCall` owns the real table; this copy can only ever cost a suggestion, never a
// check, so a name added there and missing here makes the compiler quieter and never wrong.
const CONCURRENT_NAMES = [
  'spawn_int64', 'join_int64', 'spawn_sender_int64', 'spawn_receiver_int64', 'spawn_atomic_int64',
  'spawn_mutex_int64', 'spawn_string', 'spawn_bytes', 'spawn_vec_int64', 'spawn_sender_string', 'spawn_receiver_string',
  'spawn_sender_bytes', 'spawn_receiver_bytes', 'spawn_atomic_bool', 'channel_int64', 'send_int64',
  'recv_int64', 'try_send_int64', 'try_recv_int64', 'close_sender', 'close_receiver', 'clone_sender',
  'channel_string', 'send_string', 'recv_string', 'try_send_string', 'try_recv_string',
  'close_sender_string', 'close_receiver_string', 'clone_sender_string', 'channel_bytes',
  'send_bytes', 'recv_bytes', 'try_send_bytes', 'try_recv_bytes', 'close_sender_bytes',
  'close_receiver_bytes', 'clone_sender_bytes', 'atomic_int64', 'atomic_bool', 'clone_atomic',
  'clone_atomic_bool', 'atomic_load', 'atomic_store', 'atomic_add', 'atomic_load_bool',
  'atomic_store_bool', 'atomic_swap_bool', 'atomic_compare_swap_bool', 'mutex_int64', 'clone_mutex',
  'mutex_update', 'mutex_try_update', 'start_int64', 'task_result', 'cancel_task', 'sleep_int64',
];
const BITWISE = new Set(['&', '|', '^']);

const isLiteralish = (e) =>
  LITERALS.has(e.type) || (e.type === 'Unary' && e.op === '-' && LITERALS.has(e.operand.type)) ||
  (e.type === 'Paren' && isLiteralish(e.expr));

// Does a `break` in this subtree belong to the enclosing loop?
function hasBreak(n) {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some(hasBreak);
  if (n.type === 'Break') return true;
  if (n.type === 'While' || n.type === 'Loop' || n.type === 'For' || n.type === 'Closure') return false;
  return Object.entries(n).some(([k, v]) => k !== 'ty' && hasBreak(v));
}

// Does a resolved type contain an already-reported error anywhere inside it?
function hasErr(t) {
  if (!t) return false;
  if (t.k === 'err') return true;
  if (t.k === 'ref' || t.k === 'opt') return hasErr(t.inner);
  if (t.k === 'array') return hasErr(t.elem);
  if (t.k === 'tuple') return t.elems.some(hasErr);
  if (t.k === 'fn') return t.params.some(hasErr) || hasErr(t.ret);
  return false;
}

// The first `return <value>` in a subtree, skipping nested closures (they have their own).
function firstReturn(n) {
  if (!n || typeof n !== 'object') return null;
  if (Array.isArray(n)) {
    for (const x of n) { const r = firstReturn(x); if (r) return r; }
    return null;
  }
  if (n.type === 'Return') return n.value ? n : null;
  if (n.type === 'Closure') return null;
  for (const [k, v] of Object.entries(n)) {
    if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs') continue;
    if (v && typeof v === 'object') { const r = firstReturn(v); if (r) return r; }
  }
  return null;
}

function exprDiverges(e) {
  switch (e.type) {
    case 'Block': return blockDiverges(e);
    case 'UnsafeBlock': case 'AtomicBlock': return blockDiverges(e.body);
    case 'If': return !!e.otherwise && exprDiverges(e.then) && exprDiverges(e.otherwise);
    case 'Match': return e.arms.length > 0 && e.arms.every((a) => exprDiverges(a.body));
    default: return false;
  }
}
function stmtDiverges(s) {
  if (s.type === 'Return') return true;
  if (s.type === 'ExprStmt') return exprDiverges(s.expr);
  if (s.type === 'Loop') return !hasBreak(s.body);
  return false;
}
function blockDiverges(b) {
  return b.stmts.some(stmtDiverges) || (!!b.tail && exprDiverges(b.tail));
}

// Expressions that only read a value: evaluating one cannot change anything, so a
// statement made of just this expression is dead code.
function pureRead(e) {
  switch (e.type) {
    case 'IntLit': case 'FloatLit': case 'DecimalLit': case 'StringLit': case 'BoolLit': case 'NoneLit':
    case 'Path':
      return true;
    case 'Interp': return e.parts.every((p) => p.kind !== 'expr' || pureRead(p.expr));
    case 'Paren': return pureRead(e.expr);
    case 'OptRecv': return pureRead(e.inner);
    case 'Unary': return pureRead(e.operand);
    case 'Cast': return pureRead(e.expr);
    case 'Field': case 'OptionalField': return pureRead(e.object);
    case 'Index': return pureRead(e.object) && pureRead(e.index);
    case 'Binary': return pureRead(e.left) && pureRead(e.right);
    case 'TupleLit': case 'ArrayLit': return e.elems.every(pureRead);
    default: return false;
  }
}

// The statement kinds the type checker dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_STMT_KINDS = new Set(['Assert', 'Break', 'Continue', 'ExprStmt', 'For', 'Let', 'Loop', 'Return', 'Splice', 'Verify', 'While']);

// The expression kinds the type checker dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_EXPR_KINDS = new Set(['ArrayLit', 'Assign', 'AtomicBlock', 'Await', 'Binary', 'Block', 'BoolLit', 'Borrow', 'Call', 'Cast', 'Closure', 'DecimalLit', 'Field', 'FloatLit', 'If', 'Index', 'IntLit', 'Interp', 'Match', 'NoneLit', 'Old', 'OptRecv', 'OptionalField', 'Paren', 'Path', 'Range', 'StringLit', 'StructLit', 'Try', 'TupleLit', 'Unary', 'UnsafeBlock']);

// The type kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_TYPEWALK_KINDS = new Set(['CBytesType', 'CStrType', 'ArrayType', 'DynType', 'FnType', 'NamedType', 'OptionalType', 'RefType', 'TupleType']);

// The literal kinds a struct field default may be. A default is copied into every literal that
// omits the field, so it has to be a value with no names in it: anything that names a function,
// a constant or a type would be resolved in the module that writes the literal instead of the
// module that declares the field. E0236 is the refusal. A leading minus is part of a number
// rather than an operation on one, so `-1` is allowed too.
const CONST_DEFAULT_KINDS = new Set(['IntLit', 'FloatLit', 'DecimalLit', 'StringLit', 'BoolLit', 'NoneLit']);
const CONST_DEFAULT_OPERAND_KINDS = new Set(['IntLit', 'FloatLit', 'DecimalLit']);
const isConstDefault = (n) => CONST_DEFAULT_KINDS.has(n.type)
  || (n.type === 'Unary' && n.op === '-' && !!n.operand && CONST_DEFAULT_OPERAND_KINDS.has(n.operand.type));

// A copy of a default's declaration node, for the literal that omits the field. Only the kind and
// the value travel: the checker's annotations (`.ty`) belong to the declaration site, and the
// literal site types the copy itself.
const defaultCopy = (n) => {
  if (n.type === 'NoneLit') return { type: 'NoneLit', line: n.line, col: n.col };
  if (n.type === 'Unary') return { type: 'Unary', op: n.op, line: n.line, col: n.col, operand: defaultCopy(n.operand) };
  return { type: n.type, line: n.line, col: n.col, value: n.value };
};

// Whether two defaults are the same value. The trait and the implementation of a method both carry
// a default for the same parameter, and only one of them can apply: a call through `&dyn Trait` has
// the trait's declaration in hand and a call through the concrete type has the impl's. Two different
// values are therefore two different programs behind one name, and they are refused where both are
// visible rather than answered by whichever path the caller happens to take.
const defText = (n) => (n.type === 'Unary' ? `${n.op}${defText(n.operand)}` : n.type === 'StringLit' ? JSON.stringify(n.value) : n.type === 'BoolLit' ? String(n.value) : n.type === 'NoneLit' ? 'none' : String(n.value));
const sameDef = (a, b) => {
  const x = defaultCopy(a), y = defaultCopy(b);
  if (x.type !== y.type) return false;
  if (x.type === 'Unary') return x.op === y.op && sameDef(x.operand, y.operand);
  if (x.type === 'NoneLit') return true;
  return x.value === y.value;
};

// The item kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_ITEM_KINDS = new Set(['Const', 'Enum', 'Fn', 'GlobalVar', 'Impl', 'Import', 'Module', 'Struct', 'Trait', 'TypeAlias']);

// The type kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_RESOLVE_KINDS = new Set(['ArrayType', 'DynType', 'FnType', 'NamedType', 'OptionalType', 'RefType', 'TupleType']);

// The type kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_INFER_KINDS = new Set(['ArrayType', 'FnType', 'NamedType', 'OptionalType', 'RefType', 'TupleType']);

// The type kinds this switch dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
const CHECKER_MENTIONS_KINDS = new Set(['ArrayType', 'FnType', 'NamedType', 'OptionalType', 'RefType', 'TupleType']);

// The item kinds resolveSignature dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
// Import and Module carry no signature to resolve: they are listed so they are skipped on
// purpose rather than by falling out of the switch.
const CHECKER_SIGNATURE_KINDS = new Set(['Const', 'Enum', 'Fn', 'GlobalVar', 'Impl', 'Import', 'Module', 'Struct', 'Trait', 'TypeAlias']);

export // A byte element: the two primitive names whose storage a byte window treats as packed.
function isByteElem(t) {
  return !!t && t.k === 'prim' && (t.name === 'uint8' || t.name === 'int8');
}

export class Checker {
  constructor(opts = {}) {
    this.file = opts.file ?? null;
    this.diags = [];
    // Warnings are opt-in: with the flag off, the checker produces exactly what it always has.
    this.warnings = !!opts.warnings;
    this.quiet = [];              // warnings held back until the check ends without errors
    // Warnings that do not wait for --warn, because the program they describe fails without
    // saying so. Only E0235 (a dropped Result) is one: the whole point of failures being
    // values is that a failure cannot disappear, and a statement that throws the value away
    // is the one place where it does.
    this.always = [];
    this.structs = new Map(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].map(name=>[name,{node:null,fields:new Map()}]));
    this.enums = new Map();
    this.aliases = new Map();
    this.fns = new Map();
    this.consts = new Map();
    // `impl S { const N: T = v; }` - a constant that belongs to a type, keyed by the type's name.
    // Read as `S::N`, and replaced by its declared literal at the reference, so no backend sees it.
    this.assocConsts = new Map();
    this.globals=new Map();
    this.traits = new Map();
    this.genericFns = new Map();   // templates, instantiated per set of type arguments
    this.genericTypes = new Map();
    this.genericImpls = [];
    // Vec<T> is a built-in generic type: a template with no fields whose methods are native.
    this.genericTypes.set('Vec', { type: 'Struct', name: 'Vec', generics: [{ name: 'T', bounds: [] }], fields: [], invariants: [], builtin: 'Vec', line: 0, col: 0 });
    this.instanceInfo = new Map(); // instance name -> { base, args }
    this.implsOf = new Map();      // type name -> Set of trait names
    this.pending = [];             // instance bodies still to be checked
    this.stdSigs = new Map();      // std function name -> its resolved signature type
    this.tyEnv = null;             // type parameter -> concrete type, while resolving an instance
    this.instanceCount = 0;
    this.methods = new Map(); // type name -> Map(method name -> signature)
    this.methodTemplates = new Map(); // type name -> Map(method name -> generic method node)
    this.traitDefaults = new Map();   // trait name -> Map(method name -> node with a body)
    this.traitSigs = new Map();       // trait name -> Map(method name -> signature, self = dyn)
    this.selfType = null;
    this.scopes = [];
    this.ctx = null;
  }

  report(severity, code, message, n) {
    // A node from an imported module carries the file it was read from.
    const file = n?.file ?? this.file;
    this.diags.push({ severity, code, message, line: n?.line ?? 0, col: n?.col ?? 0, ...(file ? { file } : {}) });
  }
  err(code, message, n) { this.report('error', code, message, n); return ERR; }

  // An arity refusal used to say how many were wanted and how many arrived, which is a fact about
  // the call and not an action. A call has to match the declaration, and for the builtins that take
  // one value the answer is a format string or a join rather than a second argument, so the message
  // says which of those it is.
  arityErr(want, got, n) {
    const fix = want === 1 && got > 1
      ? '; this takes one value: join with `+` or use a "{a} {b}" format string'
      : `; pass exactly ${want} argument(s), or change the declaration to take ${got}`;
    return this.err('E0216', `expected ${want} argument(s), found ${got}${fix}`, n);
  }

  // Member privacy mirrors the top-level E0404 rule: a struct field or an impl
  // method crosses a module (file) boundary only when it is marked `pub`.
  sameModule(defNode, n) {
    const a = defNode?.file, b = n?.file ?? this.file;
    return !a || !b || a === b;
  }

  memberVisible(defNode, n) {
    return !defNode || !!defNode.pub || this.sameModule(defNode, n);
  }

  memberPrivate(what, owner, n) {
    return this.err('E0404', `${what} of '${owner}' is not marked 'pub' and is private to its module`, n);
  }
  unsupported(what, n) {
    return this.err('E0900', `${what} is not supported by the checker yet`, n);
  }

  // ---- scopes ----
  push() { this.scopes.push(new Map()); }
  // `testing::check(c, "m");` and its siblings return Result<()> so they can be used anywhere a
  // Result is, but their failure IS the trap: there is nothing for the caller to handle, and
  // warning about them would fire on the language's own assertion idiom in every test function.
  isAssertionCall(e) {
    const x = e?.type === 'Paren' ? e.expr : e;
    return x?.type === 'Call' && x.callee?.type === 'Path' && x.callee.segments?.[0] === 'testing';
  }

  pop() {
    const scope = this.scopes.pop();
    if (!scope) return;
    for (const [name, b] of scope) {
      // A JOIN HANDLE IS MUST-USE. Dropping one abandons a thread nobody can wait for and hides the
      // failure of the work it was running, which is the same silent failure E0235 refuses for a
      // Result - so this is an error rather than a warning, and it fires whether or not the binding
      // was otherwise read. It is checked here, before the unused-binding rule, because a handle that
      // was read but never joined is the case that matters.
      if (b.ty?.k === 'named' && b.ty.name === 'JoinInt64' && !b.joined && b.node && b.node.type === 'Let') {
        this.err('E0800', `'${name}' is a join handle and is never joined: call concurrent::join_int64(${name}) where its work ends, so the thread is waited for and its failure is not lost`, b.node);
        continue;
      }
      if (b.used || !b.node || b.node.type !== 'Let') continue;
      // A leading underscore is the way to say the binding is deliberately unused.
      if (name.startsWith('_')) continue;
      // A binding that holds `Result<()>` and is never read is the same silent failure as
      // throwing the call away: `let r = fs::write_text(p, t);` and never looking at `r` leaves
      // the program unable to tell that the write failed, which is exactly what E0235 is for.
      // It is reported without --warn, and it takes the place of E0228 for this binding rather
      // than joining it, because the reader needs one message about one line.
      const res = b.ty?.k === 'named' ? this.instanceInfo.get(b.ty.name) : null;
      if (res?.base === 'Result' && res.args[0]?.k === 'unit' && !this.isAssertionCall(b.node.init)) {
        this.always.push({
          severity: 'warning', code: 'E0235',
          message: `'${name}' holds ${ty.show(b.ty)} and is never read, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`,
          line: b.node.line ?? 0, col: b.node.col ?? 0, ...((b.node.file ?? this.file) ? { file: b.node.file ?? this.file } : {}),
        });
        continue;
      }
      if (!this.warnings) continue;
      this.quiet.push({
        severity: 'warning', code: 'E0228',
        message: `'${name}' is declared here and never used; remove it, or name it '_${name}' if that is intended`,
        line: b.node.line ?? 0, col: b.node.col ?? 0, ...((b.node.file ?? this.file) ? { file: b.node.file ?? this.file } : {}),
      });
    }
  }
  declare(name, type, mutable, n, shield = false) {
    const top = this.scopes[this.scopes.length - 1];
    if (top.has(name)) this.err('E0102', `'${name}' is already declared in this scope`, n);
    top.set(name, { ty: type, mutable, shield, node: n ?? null, used: false, joined: false });
  }

  // ---- shield: no silent copies of sensitive values ----
  // The expressions whose value ends up as the result of `e` (through blocks, if, match).
  leaves(e) {
    switch (e.type) {
      case 'Paren': return this.leaves(e.expr);
      case 'Block': return e.tail ? this.leaves(e.tail) : [];
      case 'UnsafeBlock': case 'AtomicBlock': return this.leaves(e.body);
      case 'If': return [...this.leaves(e.then), ...(e.otherwise ? this.leaves(e.otherwise) : [])];
      case 'Match': return e.arms.flatMap((a) => this.leaves(a.body));
      default: return [e];
    }
  }
  isShielded(e) {
    if (e.type === 'Path' && e.segments.length === 1) return !!this.lookup(e.segments[0])?.shield;
    // A match whose arm yields a shielded value is that value: the pattern binding is popped with
    // the arm's scope, so the provenance has to be recorded on the match itself or it is lost
    // between the arm and whatever copies the result.
    if (e.type === 'Match') return !!e.shieldedResult;
    // Reading through a reference to a secret copies it out of whatever shields it.
    return e.type === 'Unary' && e.op === '*' && !!e.ty && ty.isPrim(e.ty, 'secret');
  }
  // RULE: A NODE REPORTS A PROVENANCE DEFECT ABOVE ITS LEAVES ONLY WHEN NO LEAF CAN ANSWER FOR IT.
  // Provenance is read from a leaf wherever a leaf holds it, and the copy guard's loop over leaves
  // covers every such case, so a node that also reports itself gives one violation two diagnostics:
  // `fn leak(s: &secret) { let c = *s; }` printed two E0312 because a `*s` is one of its own leaves.
  // A node reports itself only when the fact lives on the node because no leaf can carry it, and
  // today that is exactly one node: a match, whose pattern binding is popped with the arm's scope, so
  // the result's provenance is recorded on the match node and nowhere a leaf could reach.
  // This is stated as a predicate rather than a condition inside the one caller that needs it today,
  // because the next node that records provenance above its leaves asks this same question, and the
  // answer is this rule, not another special case.
  provenanceIsOnTheNode(e) {
    return e.type === 'Match' && !!e.shieldedResult;
  }
  copyGuard(e) {
    if (this.provenanceIsOnTheNode(e) && this.isShielded(e)) this.err('E0312', 'a shielded value cannot be copied; borrow it with & or pass it straight to a crypto function', e);
    for (const l of this.leaves(e)) {
      if (this.isShielded(l)) this.err('E0312', 'a shielded value cannot be copied; borrow it with & or pass it straight to a crypto function', l);
    }
  }
  // A borrowed parameter is the caller's value. Reading it, comparing it, taking its length and
  // passing it on are all fine; keeping it is not, because the caller frees it when the call
  // returns. The positions below are the ones where a value is kept, and E0708 names the parameter
  // and the position rather than only the rule.
  borrowEscape(e, where) {
    const borrowed = this.ctx?.borrowed;
    if (!e || !borrowed || !borrowed.size) return;
    for (const l of this.leaves(e)) {
      if (l.type !== 'Path' || l.segments?.length !== 1) continue;
      const name = l.segments[0];
      if (!borrowed.has(name)) continue;
      this.err('E0708', `'${name}' is a borrowed parameter, so it cannot be ${where}: the caller keeps it and frees it when the call returns; take it by value if this function keeps it, or copy the bytes with a clone`, l);
    }
  }
  // A function value, bare or inside a tuple, array, optional, reference, struct or enum.
  containsFn(t, seen = new Set()) {
    switch (t.k) {
      case 'fn': return true;
      // A TRAIT OBJECT IS OPAQUE, so every containment question about it is answered YES. The
      // payload's type is the implementor's, chosen where the value is built, and the checker
      // cannot see it here - so "this holds no function value" is not something it can know, and
      // answering false (which is what falling to the default did) made every rule below vacuous
      // on the one type that can hide anything.
      case 'dyn': return true;
      case 'opt': case 'ref': return this.containsFn(t.inner, seen);
      case 'array': return this.containsFn(t.elem, seen);
      case 'tuple': return t.elems.some((x) => this.containsFn(x, seen));
      case 'named': {
        if (seen.has(t.name)) return false;
        seen.add(t.name);
        if (t.kind === 'struct') {
          const info = this.structs.get(t.name);
          return !!info && [...info.fields.values()].some((x) => this.containsFn(x, seen));
        }
        const info = this.enums.get(t.name);
        return !!info && [...info.variants.values()].some((vs) => vs.some((x) => this.containsFn(x, seen)));
      }
      default: return false;
    }
  }

  // Borrowed vectors do not yet have a shared string representation on every backend.
  containsBorrowedVec(t, borrowed = false, seen = new Set()) {
    if (!t) return false;
    if (t.k === 'dyn') return true; // opaque: see containsFn
    if (t.k === 'ref') return this.containsBorrowedVec(t.inner, true, seen);
    if (t.k === 'opt') return this.containsBorrowedVec(t.inner, borrowed, seen);
    if (t.k === 'array') return this.containsBorrowedVec(t.elem, borrowed, seen);
    if (t.k === 'tuple') return t.elems.some(x => this.containsBorrowedVec(x, borrowed, seen));
    if (t.k !== 'named') return false;
    if (this.vecElem(t)) return borrowed || this.containsBorrowedVec(this.vecElem(t), false, seen);
    const key = `${borrowed}:${t.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const fields = t.kind === 'struct' ? [...(this.structs.get(t.name)?.fields.values() ?? [])]
      : [...(this.enums.get(t.name)?.variants.values() ?? [])].flat();
    return fields.some(x => this.containsBorrowedVec(x, borrowed, seen));
  }
  // Whether a type holds a join handle anywhere. Narrower than containsJoin: the move-closure
  // capture rule allows every other handle, because a copy of a lock or a queue endpoint is the same
  // lock or the same queue, and a copy of a join handle is a second join.
  containsJoinHandle(t, seen=new Set()) {
    if(!t)return false;
    if(t.name==='JoinInt64')return true;
    if(t.inner)return this.containsJoinHandle(t.inner,seen);
    if(t.elem)return this.containsJoinHandle(t.elem,seen);
    if(t.elems)return t.elems.some(x=>this.containsJoinHandle(x,seen));
    if(t.k==='named'&&!seen.has(t.name)){
      seen.add(t.name);
      const fields=t.kind==='struct'?[...(this.structs.get(t.name)?.fields.values()??[])]:[...(this.enums.get(t.name)?.variants.values()??[])].flat();
      return fields.some(x=>this.containsJoinHandle(x,seen));
    }
    return false;
  }
  containsJoin(t, seen=new Set()) {
    if(!t)return false;
    // NOT for a trait object, and the reason is mechanical rather than a preference: a dyn value is
    // a pointer to a box, so COPYING one copies the pointer and not the handle inside it - which is
    // why `for x in vec_of_dyn` must stay legal. Answering yes here refused every iteration over a
    // Vec<dyn Trait> with "iteration cannot copy concurrency handles", a sentence about a handle
    // that is not there.
    if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(t.name))return true;
    if(t.inner)return this.containsJoin(t.inner,seen);
    if(t.elem)return this.containsJoin(t.elem,seen);
    if(t.elems)return t.elems.some(x=>this.containsJoin(x,seen));
    if(t.k==='named'&&!seen.has(t.name)){
      seen.add(t.name);
      const fields=t.kind==='struct'?[...(this.structs.get(t.name)?.fields.values()??[])]:[...(this.enums.get(t.name)?.variants.values()??[])].flat();
      return fields.some(x=>this.containsJoin(x,seen));
    }
    return false;
  }
  // A trait object whose payload type the checker cannot see. The scans answer yes to everything
  // about it (see containsFn), which is right for the verdict and wrong for the sentence: a dyn
  // value that holds no secret would be told it holds one. The two consumers that would say that
  // ask this first and say what is actually true - the payload is unknown - instead.
  isOpaque(t, seen = new Set()) {
    if (!t) return false;
    if (t.k === 'dyn') return true;
    if (t.k === 'opt' || t.k === 'ref') return this.isOpaque(t.inner, seen);
    if (t.k === 'array') return this.isOpaque(t.elem, seen);
    if (t.k === 'tuple') return t.elems.some((x) => this.isOpaque(x, seen));
    if (t.k !== 'named' || seen.has(t.name)) return false;
    seen.add(t.name);
    const fields = t.kind === 'struct' ? [...(this.structs.get(t.name)?.fields.values() ?? [])]
      : [...(this.enums.get(t.name)?.variants.values() ?? [])].flat();
    return fields.some((x) => this.isOpaque(x, seen));
  }
  checkStringValue(t, n) {
    // ONE CONVERSION, ONE DIAGNOSTIC. An opaque type is the whole verdict here and it silences the
    // three scans below rather than joining them: containsJoin, containsSecret and
    // containsBorrowedVec each answer yes about a dyn on purpose (see containsFn - the verdict has to
    // be conservative), so each of them would be stating something the checker cannot see about a
    // payload chosen somewhere else: "it holds a secret", "it holds a borrowed Vec". One conversion
    // at 7:11 printed three diagnostics, two of them claims about a type nobody can see. The opaque
    // sentence says the true thing instead: this cannot tell. The `==` check below already reads as
    // this ladder; this one did not.
    if (this.isOpaque(t)) {
      this.err('E0303', 'a trait object cannot be converted to a string: the type behind it is chosen where the value is built, so this cannot tell whether it holds a secret. Call a trait method and format its result instead', n);
      return;
    }
    if(this.containsJoin(t))this.err('E0800','worker handles cannot be converted to strings',n);
    if (this.containsSecret(t)) this.err('E0303', "values containing a 'secret' cannot be converted to a string", n);
    if (this.containsBorrowedVec(t)) this.err('E0200', 'borrowed Vec values cannot be converted to a string; format their elements instead', n);
  }
  containsSecret(t, seen = new Set()) {
    switch (t.k) {
      case 'prim': return t.name === 'secret';
      case 'dyn': return true; // opaque: see containsFn
      case 'opt': case 'ref': return this.containsSecret(t.inner, seen);
      case 'array': return this.containsSecret(t.elem, seen);
      case 'tuple': return t.elems.some((x) => this.containsSecret(x, seen));
      case 'named': {
        if (seen.has(t.name)) return false;
        seen.add(t.name);
        // A type the checker has not declared (a standard-library instance name, for one)
        // holds no secret as far as this check can tell.
        if (t.kind === 'struct') {
          const info = this.structs.get(t.name);
          if (!info) return false;
          return [...info.fields.values()].some((x) => this.containsSecret(x, seen));
        }
        const info = this.enums.get(t.name);
        if (!info) return false;
        return [...info.variants.values()].some((vs) => vs.some((x) => this.containsSecret(x, seen)));
      }
    }
    return false;
  }
  hasReference(t,seen=new Set()){
    if(!t)return false;if(t.k==='ref')return true;
    if(t.k==='dyn')return true; // opaque: a trait can be implemented for a reference type
    if(t.inner)return this.hasReference(t.inner,seen);if(t.elem)return this.hasReference(t.elem,seen);if(t.elems)return t.elems.some(x=>this.hasReference(x,seen));
    if(t.k==='named'&&!seen.has(t.name)){seen.add(t.name);const fields=t.kind==='struct'?[...(this.structs.get(t.name)?.fields.values()??[])]:[...(this.enums.get(t.name)?.variants.values()??[])].flat();return fields.some(x=>this.hasReference(x,seen));}return false;
  }
  // ` (did you mean 'x'?)` for the closest name in scope, or '' when nothing is close.
  // Closest candidate(s) to `name` among `cands`, as a message suffix; '' when none is close.
  suggest(name, cands, many = 3) {
    const list = [...new Set(cands)].filter((c) => typeof c === 'string' && c !== name && !c.startsWith('__'));
    const limit = name.length <= 3 ? 1 : 2;
    const near = list.filter((c) => Math.abs(c.length - name.length) <= limit
      && (editDistance(c, name) <= limit || c.toLowerCase() === name.toLowerCase()))
      .sort((a, b) => editDistance(a, name) - editDistance(b, name) || a.localeCompare(b));
    if (!near.length) return '';
    if (near.length === 1) return ` (did you mean '${near[0]}'?)`;
    return ` (did you mean ${near.slice(0, many).map((n) => `'${n}'`).join(', ')}?)`;
  }

  didYouMean(name) {
    const cands = new Set();
    for (const sc of this.scopes) for (const k of sc.keys()) cands.add(k);
    for (const k of this.globals.keys()) cands.add(k);
    for (const k of this.consts.keys()) cands.add(k);
    for (const k of this.fns.keys()) cands.add(k);
    return this.suggest(name, cands, 1);
  }

  // Every type name a `NamedType` may resolve to.
  typeNames() {
    const s = new Set();
    for (const k of this.structs.keys()) s.add(k);
    for (const k of this.enums.keys()) s.add(k);
    for (const k of this.traits.keys()) s.add(k);
    for (const k of this.aliases.keys()) s.add(k);
    for (const k of this.genericTypes.keys()) s.add(k);
    for (const k of ty.PRIM_NAMES) s.add(k);
    return s;
  }

  didYouMeanType(name) { return this.suggest(name, this.typeNames()); }

  didYouMeanTrait(name) { return this.suggest(name, this.traits.keys()); }

  didYouMeanField(typeName, name) {
    const info = this.structs.get(typeName);
    return info ? this.suggest(name, info.fields.keys()) : '';
  }

  didYouMeanMethod(typeName, name) {
    const cands = new Set();
    for (const k of this.methods.get(typeName)?.keys() ?? []) cands.add(k);
    for (const k of this.methodTemplates.get(typeName)?.keys() ?? []) cands.add(k);
    return this.suggest(name, cands);
  }

  didYouMeanVariant(typeName, name) {
    const info = this.enums.get(typeName);
    const cands = new Set(info ? info.variants.keys() : []);
    for (const k of this.methods.get(typeName)?.keys() ?? []) cands.add(k);
    return this.suggest(name, cands);
  }

  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const b = this.scopes[i].get(name);
      // Resolving a name is using it, so an unused-binding warning never fires on a name
      // that was read, borrowed or assigned anywhere.
      if (b) { b.used = true; return b; }
    }
    return this.globals.get(name)??null;
  }

  // ---- declarations ----
  run(program) {
    for (const it of program.items) this.collect(it);
    // Trait facts are needed by bounds before any impl has been fully resolved.
    for (const it of program.items) {
      if (it.type === 'Impl' && it.trait && !it.generics.length && it.target.type === 'NamedType' && !it.target.args.length) {
        this.noteImpl(it.target.name, it.trait.name);
      }
    }
    for (const it of program.items) this.resolveSignature(it);
    // After the fields are resolved and before anything consumes a size: a struct that contains
    // itself by value has no size, and nothing was asking.
    this.checkValueCycles();
    for (const it of program.items) this.checkPublicInterface(it);
    for (const it of program.items) this.checkItem(it);
    this.drainPending();
    const env = {
      structs: this.structs, enums: this.enums, fns: this.fns, consts: this.consts, globals:this.globals,
      methods: this.methods, traits: this.traits, instanceInfo: this.instanceInfo,
      // type name -> traits it implements, and the trait signatures: the js backend builds
      // one vtable per (trait, type) pair from these two.
      implsOf: this.implsOf, traitSigs: this.traitSigs,
    };
    // Ownership runs on the checked program: it needs the resolved types and methods.
    if (!this.diags.some((d) => d.code === 'E0900')) {
      this.diags.push(...checkDefiniteAssignment(program, { file: this.file }));
      this.diags.push(...checkOwnership(program, env, { file: this.file }));
    }
    // Warnings are about code that is legal but probably wrong, so they are only worth
    // reading when nothing above failed: a half-checked body makes "never used" untrue.
    // Generic instances check the same body more than once, so identical warnings collapse.
    // `always` holds the ones that do not wait for --warn; they take the same gate.
    if (!this.diags.some((d) => d.severity === 'error')) {
      const seen = new Set();
      for (const w of this.warnings ? this.quiet : []) {
        const key = `${w.code}|${w.file ?? ''}|${w.line}|${w.col}|${w.message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.diags.push(w);
      }
      for (const w of this.always) {
        const key = `${w.code}|${w.file ?? ''}|${w.line}|${w.col}|${w.message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.diags.push(w);
      }
    }
    return {
      diagnostics: this.diags,
      ok: !this.diags.some((d) => d.severity === 'error'),
      env,
    };
  }

  // A module's pub items are its contract: every type a pub signature names must be
  // visible outside the module too, or callers receive values they cannot even name
  // (and whose members then answer to no export check). The entry file has no export
  // boundary, so only mangled (module) names are checked.
  checkPublicInterface(it) {
    const declOf = (name) =>
      this.structs.get(name)?.node ?? this.enums.get(name)?.node ??
      this.traits.get(name) ?? this.genericTypes.get(name) ?? null;
    const walkType = (label) => {
      const go = (t) => {
        if (!t || typeof t !== 'object') return;
        switch (t.type) {
          case 'NamedType': case 'DynType': {
            const d = declOf(t.name);
            // Only mangled (module-declared) names: builtins like Vec/Map/Result are
            // registered without pub and are public by nature.
            if (d && !d.pub && t.name.includes('::'))
              this.err('E0404', `pub item '${label}' names '${t.name}', which is not marked 'pub'`, t);
            (t.args ?? []).forEach(go);
            return;
          }
          case 'OptionalType': go(t.inner); return;
          // A dynamic type carries a trait name and nothing nested - `dyn Show` is one identifier -
          // so there is nothing inside it for this walk to reach, and returning here is complete
          // rather than a skip. If dyn types ever grow nested contents, this case has to walk them.
          case 'DynType': return;
          case 'RefType': go(t.inner); return;
          case 'ArrayType': go(t.elem); return;
          case 'TupleType': (t.elems ?? []).forEach(go); return;
          case 'FnType': (t.params ?? []).forEach(go); go(t.ret); return;
          // `bytes(len)` and `cstr` carry no nested TYPE: bytes names the PARAMETER that carries
          // its length, and cstr is a spelling of string at the C boundary. Returning here is
          // complete rather than a skip, and it is what a `pub extern "C"` declaration in a module
          // needs: without these two cases every such declaration stopped the compiler with
          // "does not handle a 'CBytesType' type", which is the shape a generated binding module
          // has - one pub extern per symbol, several of them taking a buffer.
          case 'CBytesType': case 'CStrType': return;
        }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!CHECKER_TYPEWALK_KINDS.has(t.type)) {
      const at = t.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${t.type}' type at ${name}:${t.line ?? 0}:${t.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
      };
      return go;
    };
    if (it.type === 'Fn') {
      if (!it.pub || !it.name?.includes('::')) return;
      const go = walkType(it.name);
      for (const p of it.params) if (p.ty) go(p.ty);
      if (it.ret) go(it.ret);
    } else if (it.type === 'Struct') {
      if (!it.pub || !it.name?.includes('::')) return;
      const go = walkType(it.name);
      for (const f of it.fields) if (f.pub && f.ty) go(f.ty);
    } else if (it.type === 'Impl') {
      // Only impls inside a module have an export boundary; the target's mangled
      // name carries the prefix.
      if (!(it.target?.name ?? '').includes('::')) return;
      for (const m of it.methods) {
        if (!m.pub) continue;
        const go = walkType(`${it.target.name}::${m.name}`);
        for (const p of m.params) if (p.ty) go(p.ty);
        if (m.ret) go(m.ret);
      }
    }
  }

  typeNameTaken(name) {
    return this.structs.has(name) || this.enums.has(name) || this.aliases.has(name) || this.traits.has(name) ||
      this.genericTypes.has(name) || ty.PRIM_NAMES.has(name);
  }

  collect(it) {
    const dupType = (n) => this.err('E0102', `type '${it.name}' is already defined`, n);
    switch (it.type) {
      case 'Struct':
        if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(it.name)){this.err('E0800','this name is reserved for opaque concurrency handles',it);break;}
        if (this.typeNameTaken(it.name)) return dupType(it);
        if (it.generics.length) this.genericTypes.set(it.name, it);
        else this.structs.set(it.name, { node: it, fields: new Map(), defaults: new Map(), pubFields: new Set(it.fields.filter((f) => f.pub).map((f) => f.name)) });
        break;
      case 'Enum':
        if (this.typeNameTaken(it.name)) return dupType(it);
        if (it.generics.length) this.genericTypes.set(it.name, it);
        else this.enums.set(it.name, { node: it, variants: new Map() });
        break;
      case 'Impl':
        if (it.generics.length) this.genericImpls.push(it);
        break;
      case 'TypeAlias':
        if (this.typeNameTaken(it.name)) return dupType(it);
        this.aliases.set(it.name, { node: it, resolving: false, ty: null });
        break;
      case 'Fn':
        if (this.globals.has(it.name)||this.fns.has(it.name) || this.genericFns.has(it.name)) return this.err('E0102', `function '${it.name}' is already defined`, it);
        if (it.extern && it.generics.length) return this.err('E0901', 'extern functions cannot be generic', it);
        if (it.generics.length) this.genericFns.set(it.name, it);
        else this.fns.set(it.name, null);
        break;
      case 'GlobalVar':
        if(this.globals.has(it.name)||this.consts.has(it.name)||this.fns.has(it.name))return this.err('E0102',`value '${it.name}' is already defined`,it);
        this.globals.set(it.name,{ty:null,mutable:true,global:true,node:it});break;
      case 'Const':
        if (this.globals.has(it.name)||this.consts.has(it.name)) return this.err('E0102', `constant '${it.name}' is already defined`, it);
        this.consts.set(it.name, null);
        break;
      case 'Import':
        this.report('warning', 'W0001', `import '${it.path.join('.')}' was not resolved by the module loader`, it);
        break;
      case 'Module': break;
      case 'Trait':
        if (this.typeNameTaken(it.name)) return dupType(it);
        this.traits.set(it.name, it);
        break;
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!CHECKER_ITEM_KINDS.has(it.type)) {
      const at = it.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${it.type}' item at ${name}:${it.line ?? 0}:${it.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
  }

  // Does a declared type name one of these type parameters? Used by the field-default rule, which
  // refuses a default only where the type it would be checked against is not known yet.
  mentionsParam(t, params) {
    if (!t) return false;
    switch (t.type) {
      case 'NamedType': return (t.args.length === 0 && params.has(t.name)) || t.args.some((a) => this.mentionsParam(a, params));
      case 'OptionalType': return this.mentionsParam(t.inner, params);
      case 'RefType': return this.mentionsParam(t.inner, params);
      case 'ArrayType': return this.mentionsParam(t.elem, params);
      case 'TupleType': return t.elems.some((e) => this.mentionsParam(e, params));
      case 'FnType': return t.params.some((p) => this.mentionsParam(p, params)) || this.mentionsParam(t.ret, params);
      default: return false;
    }
  }

  resolveType(t) {
    switch (t.type) {
      case 'OptionalType': return ty.opt(this.resolveType(t.inner));
      case 'RefType': return ty.ref(t.mut, this.resolveType(t.inner));
      // `bytes(len)`: a C buffer return whose length the library writes through a named parameter.
      case 'CBytesType': return { k: 'prim', name: 'bytes', clen: t.len };
      // A `cstr` parameter IS a string as far as the language is concerned - any Ruu string can be
      // passed, and the `cstr` flag is what tells the C ABI to cross it as one pointer instead of
      // pointer plus length. One pointer is enough because the string holds no NUL, and that is true
      // of every string this boundary can see, not of every string in the language: a `cstr` exists
      // only in an `extern "C"` declaration, only the llvm backend can call one, and llvm refuses a
      // NUL at every door that would admit one - a literal at build time, binary::to_utf8 and
      // fs::read_text at run time, each a located error. The interpreter and js do let a string hold
      // a NUL (measured, byte_len reports the full length) and they are also the backends that
      // refuse the C boundary outright. So this comment must not say "every Ruu string is NUL-free":
      // that is false on two of four backends, and a claim in the compiler is the one a person reads
      // at the moment they hit the error.
      case 'CStrType': return { k: 'prim', name: 'string', cstr: true };
      case 'ArrayType': return ty.array(this.resolveType(t.elem), t.len);
      case 'TupleType': return t.elems.length ? ty.tuple(t.elems.map((e) => this.resolveType(e))) : UNIT;
      case 'FnType': return ty.fnType(t.params.map((p) => this.resolveType(p)), t.ret ? this.resolveType(t.ret) : UNIT);
      case 'DynType': {
        const name = this.typeName(t.name);
        if (!this.traits.has(name)) return this.err('E0101', `unknown trait '${t.name}'${this.didYouMeanTrait(name)}`, t);
        return ty.dynType(name);
      }
      case 'NamedType': {
        if (this.tyEnv && !t.args.length && this.tyEnv.has(t.name)) return this.tyEnv.get(t.name);
        if (t.name === 'Self') {
          if (!this.selfType) return this.err('E0224', "'Self' can only be used inside an impl block", t);
          return this.selfType;
        }
        const gt = this.genericTypes.get(t.name);
        if (gt) return this.instantiateType(gt, t.args.map((a) => this.resolveType(a)), t);
        if (t.args.length) return this.err('E0232', `type '${t.name}' takes no type arguments`, t);
        if (ty.PRIM_NAMES.has(t.name)) return prim(t.name);
        if (this.structs.has(t.name)) return ty.named('struct', t.name);
        if (this.enums.has(t.name)) return ty.named('enum', t.name);
        // A trait used as a type is a trait object, so `Shape` and `dyn Shape` are the
        // same type. Both spellings are accepted; neither is a separate concept.
        if (this.traits.has(t.name)) return ty.dynType(t.name);
        const al = this.aliases.get(t.name);
        if (al) {
          if (al.resolving) return this.err('E0103', `type alias '${t.name}' refers to itself`, t);
          if (!al.ty) { al.resolving = true; al.ty = this.resolveType(al.node.ty); al.resolving = false; }
          return al.ty;
        }
        return this.err('E0101', `unknown type '${t.name}'${this.didYouMeanType(t.name)}`, t);
      }
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!CHECKER_RESOLVE_KINDS.has(t.type)) {
      const at = t.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${t.type}' type at ${name}:${t.line ?? 0}:${t.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    return ERR;
  }

  typeName(n) {
    return n === 'Self' && this.selfType && this.selfType.k === 'named' ? this.selfType.name : n;
  }

  sigOf(f) {
    const params = f.params.map((p) => {
      if (p.name === 'self' && !p.ty) {
        if (!this.selfType) {
          this.err('E0224', "'self' can only be used inside an impl block", f);
          return { name: 'self', mut: p.mut, ty: ERR, isSelf: true };
        }
        return { name: 'self', mut: p.mut, ty: p.ref ? ty.ref(!!p.refMut, this.selfType) : this.selfType, isSelf: true };
      }
      return { name: p.name, mut: p.mut, ty: p.ty ? this.resolveType(p.ty) : ERR, def: p.def ?? null, borrowed: !!p.borrowed, node: p };
    });
    return { params, ret: f.ret ? this.resolveType(f.ret) : UNIT, node: f };
  }

  resolveImpl(it) {
    if (it.generics.length) {
      if (!(it.target.type === 'NamedType' && this.genericTypes.has(it.target.name))) {
        this.err('E0234', 'an impl with type parameters must target a generic struct or enum', it);
      }
      // A constant is a value the declaration supplies, and its type is read at the declaration:
      // on an impl with type parameters that type is only known once the type is instantiated, so
      // there is nothing to check the value against. Refuse it by name, as a field default whose
      // type names a parameter is refused.
      for (const c of it.consts ?? []) this.err('E0246', `constant '${c.name}' cannot be declared on an impl with type parameters: its type would only be known once the type is instantiated`, c);
      return; // a template: instantiated together with each instance of its type
    }
    const target = this.resolveType(it.target);
    if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(target.name))return void this.err('E0800','opaque concurrency types cannot have user impl blocks',it);
    if (target.k === 'err') return;
    if (target.k !== 'named' && target.k !== 'prim') return void this.err('E0223', 'impl blocks are only supported for structs, enums and primitive types', it);
    // `Eq` ON A PRIMITIVE IS REFUSED, and the refusal says why: structural equality on an `int64` is
    // its value, so letting a program redefine it would let two equal numbers compare unequal - which
    // does not give a type its own meaning, it breaks arithmetic. Its own class of refusal rather
    // than a generic one, so a reader who tries it is told the rule and not that the trait is
    // unknown. Nothing is registered, so `1 == 1` keeps meaning what it means.
    if (it.trait?.name === 'Eq' && target.k === 'prim') {
      return void this.err('E0247', `'Eq' cannot be implemented for the primitive type '${target.name}': its equality is its value, so redefining it would let two equal numbers compare unequal. Implement Eq on a struct or an enum, where equality is your own rule`, it.trait);
    }
    it.targetTy = target;
    const saved = this.selfType;
    this.selfType = target;
    let table = this.methods.get(target.name);
    if (!table) { table = new Map(); this.methods.set(target.name, table); }
    for (const m of it.methods) {
      if (table.has(m.name)) { this.err('E0102', `method '${m.name}' is already defined for '${target.name}'`, m); continue; }
      if (m.isAsync) { this.unsupported('async methods', m); continue; }
      if (m.generics.length) { this.templateFor(target.name, m); continue; }
      table.set(m.name, this.sigOf(m));
    }
    if ((it.consts ?? []).length) {
      let consts = this.assocConsts.get(target.name);
      if (!consts) { consts = new Map(); this.assocConsts.set(target.name, consts); }
      for (const c of it.consts) {
        if (consts.has(c.name) || table.has(c.name)) { this.err('E0102', `'${c.name}' is already defined for '${target.name}'`, c); continue; }
        const ct = this.resolveType(c.ty);
        // Only a constant literal: it names nothing, so a reference cannot resolve a name in the
        // wrong module, and there is no evaluation order to define - the rule a field default and a
        // parameter default already follow.
        if (!isConstDefault(c.value)) {
          this.err('E0244', `the value of constant '${c.name}' of '${target.name}' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a constant is a value the declaration supplies, not an expression evaluated where it is read`, c.value);
          continue;
        }
        const vt = this.expr(c.value, ct);
        if (!this.fits(vt, ct)) { this.mismatch(ct, vt, c.value); continue; }
        consts.set(c.name, { ty: ct, node: c });
      }
    }
    if (it.trait) { this.conform(it, table); this.noteImpl(target.name, it.trait.name); }
    this.selfType = saved;
  }

  // A generic method is a template too: each call with a new set of type arguments
  // produces a concrete method named `m<T,...>`, checked like ordinary code.
  templateFor(typeName, m) {
    if (!this.methodTemplates.has(typeName)) this.methodTemplates.set(typeName, new Map());
    const table = this.methodTemplates.get(typeName);
    if (table.has(m.name)) return void this.err('E0102', `method '${m.name}' is already defined for '${typeName}'`, m);
    // The impl's own type parameters are part of the template's environment.
    table.set(m.name, { node: m, env: this.tyEnv ? new Map(this.tyEnv) : new Map() });
  }

  // Trait method signatures, resolved once with `self` standing for the trait object,
  // plus the table of methods that have default bodies.
  resolveTrait(it) {
    const saved = this.selfType;
    this.selfType = ty.dynType(it.name);
    const sigs = new Map(), defaults = new Map();
    for (const m of it.methods) {
      if (sigs.has(m.name)) { this.err('E0102', `method '${m.name}' is declared twice in trait '${it.name}'`, m); continue; }
      if (m.generics.length) { this.unsupported('generic trait methods', m); continue; }
      sigs.set(m.name, this.sigOf(m));
      if (m.body) defaults.set(m.name, m);
    }
    this.selfType = saved;
    this.traitSigs.set(it.name, sigs);
    this.traitDefaults.set(it.name, defaults);
  }

  // A value of type `from` may be used where `to` is expected. On top of the plain type
  // rules, `&T` becomes `&dyn Trait` when T implements the trait.
  fits(from, to) {
    if (ty.assignable(from, to)) return true;
    if (from.k === 'named' && to.k === 'named') {
      const source = this.instanceInfo.get(from.name), target = this.instanceInfo.get(to.name);
      if (source?.base === 'Result' && target?.base === 'Result' && source.args[0]?.k === 'never') return true;
    }
    if (to.k === 'opt' && this.fits(from, to.inner)) return true;
    // THE LENGTH IS PART OF THE TYPE. This case exists for the element coercion (a literal array
    // of int32 widened into [int64; n]); it used to answer for the whole question, so a [int32;3]
    // fitted a [int32;5] and index() then believed the declared length, which is the only thing
    // the length is consumed for (E0218). ty.assignable above has already refused a mismatched
    // pair, so what is left here is the coercion - with the lengths still required to agree, or a
    // slice target (len null) which has no length to agree with.
    if (to.k === 'array' && from.k === 'array' && (to.len === null || to.len === from.len)) {
      // A BYTE WINDOW IS OVER A STRING'S BYTES, and only a string's: a string is a packed run of
      // bytes, while an array (and a Vec) is a block of eight-byte slots whatever the element type
      // is, so a byte window over one would read the byte after the element instead of the next one.
      // Refused rather than answered wrongly; `binary::get` reads a byte out of a byte container.
      if (to.len === null && isByteElem(to.elem) && from.len !== null) return false;
      return this.fits(from.elem, to.elem);
    }
    // A VEC FITS A WINDOW. `fn sum(xs: [int64])` is the only way to hand a function a view of a Vec
    // without the caller building a second Vec of the right shape; the window is borrowed, so the
    // callee reads the Vec's buffer and length and neither owns nor frees either.
    if (to.k === 'array' && to.len === null) {
      const el = this.vecElem(from);
      if (el) {
        if (isByteElem(to.elem)) return false; // the same reason as the array case above
        return this.fits(el, to.elem);
      }
      // A STRING FITS A WINDOW OF BYTES, the same way a Vec fits a window of its elements. The window
      // is over BYTES, not characters: five Arabic letters are ten bytes, and a window over letters
      // is not this.
      if (ty.isPrim(from, 'string') && ty.isPrim(to.elem, 'uint8')) return true;
    }
    // AND A BORROW OF ONE: `&mut Vec<int64>` fits `&mut [int64]`, which is how a function writes into
    // the caller's buffer instead of returning a new one. A `&mut` window needs a `&mut` argument - a
    // shared borrow cannot be written through - and a shared window takes either.
    if (to.k === 'ref' && to.inner.k === 'array' && to.inner.len === null
      && from.k === 'ref' && (!to.mut || from.mut)) {
      const el = this.vecElem(from.inner);
      if (el) return this.fits(el, to.inner.elem);
      if (ty.isPrim(from.inner, 'string') && ty.isPrim(to.inner.elem, 'uint8')) return true;
      if (from.inner.k === 'array' && from.inner.len !== null) return this.fits(from.inner.elem, to.inner.elem);
    }
    if (to.k === 'ref' && to.inner.k === 'dyn' && from.k === 'ref') {
      const src = from.inner;
      if (to.mut && !from.mut) return false;
      return (src.k === 'named' || src.k === 'prim') && this.implements(src, to.inner.name);
    }
    // A concrete value moves into an owning trait object: `let x: Shape = Sq { s: 2.0 };`.
    // A struct or enum carries its own type name at run time, which is what dispatch reads.
    // A primitive carries nothing, so that one coercion is refused in `mismatch` (E0602).
    if (to.k === 'dyn' && from.k === 'named') return this.implements(from, to.name);
    return false;
  }

  // A standard library signature, with the generic instances it names actually created in
  // this checker. Cached per checker, so a signature is instantiated once.
  // ---- std signatures with a type variable (`&Vec<T>`) ----
  hasTvar(t) {
    if (!t || typeof t !== 'object') return false;
    if (t.k === 'named') return t.kind === 'tvar' || /[<,]\s*[A-Z]\s*[>,]/.test(t.name);
    if (t.k === 'ref') return this.hasTvar(t.inner);
    if (t.k === 'opt') return this.hasTvar(t.inner);
    if (t.k === 'array') return this.hasTvar(t.elem);
    if (t.k === 'tuple') return t.elems.some((x) => this.hasTvar(x));
    if (t.k === 'fn') return t.params.some((x) => this.hasTvar(x)) || this.hasTvar(t.ret);
    return false;
  }

  // Splits a spelled-out instance `Vec<T>` into its base and parsed argument types.
  instanceParts(t) {
    const i = t.name.indexOf('<');
    return { base: t.name.slice(0, i), args: splitTypeArgs(t.name.slice(i + 1, -1)).map((a) => stdParseType(a)) };
  }

  bindTvar(want, got, map) {
    if (!want || !got) return;
    if (want.k === 'fn') {
      if (got.k === 'fn' && got.params.length === want.params.length) {
        want.params.forEach((w, i) => this.bindTvar(w, got.params[i], map));
        this.bindTvar(want.ret, got.ret, map);
      }
      return;
    }
    if (want.k === 'ref') return this.bindTvar(want.inner, got.k === 'ref' ? got.inner : got, map);
    if (want.k === 'named' && want.kind === 'tvar') {
      if (!map.has(want.name)) map.set(want.name, got);
      return;
    }
    if (want.k === 'named' && want.name.includes('<') && got.k === 'named') {
      const info = this.instanceInfo.get(got.name);
      const parts = this.instanceParts(want);
      if (info && info.base === parts.base) parts.args.forEach((a, i) => this.bindTvar(a, info.args[i], map));
    }
  }

  substTvar(t, map, at) {
    if (!t || typeof t !== 'object') return t;
    if (t.k === 'ref') return ty.ref(t.mut, this.substTvar(t.inner, map, at));
    if (t.k === 'opt') return ty.opt(this.substTvar(t.inner, map, at));
    if (t.k === 'array') return ty.array(this.substTvar(t.elem, map, at), t.len);
    if (t.k === 'tuple') return ty.tuple(t.elems.map((x) => this.substTvar(x, map, at)));
    if (t.k === 'fn') return ty.fnType(t.params.map((x) => this.substTvar(x, map, at)), this.substTvar(t.ret, map, at));
    if (t.k === 'named' && t.kind === 'tvar') return map.get(t.name) ?? ERR;
    if (t.k === 'named' && t.name.includes('<') && this.hasTvar(t)) {
      const { base, args } = this.instanceParts(t);
      const g = this.genericTypes.get(base);
      const real = args.map((a) => this.substTvar(a, map, at));
      if (!g || real.some((a) => a.k === 'err')) return ERR;
      return this.instantiateType(g, real, at);
    }
    return t;
  }

  // A call to a std function whose signature mentions a type variable. T is read off the
  // arguments, then the parameters and the result are instantiated for that T.
  genericStdCall(e, sig) {
    if (e.args.length !== sig.params.length) {
      this.arityErr(sig.params.length, e.args.length, e);
      e.args.forEach((a) => this.expr(a, null));
      return ERR;
    }
    const got = new Array(e.args.length);
    const map = new Map();
    const at0 = { line: e.line ?? 0, col: e.col ?? 0 };
    // Value arguments first, so a function argument (a closure for map or filter) is
    // checked knowing what T is; its result type then binds U.
    const isFn = (i) => sig.params[i].k === 'fn';
    e.args.forEach((a, i) => {
      if (isFn(i)) return;
      got[i] = this.expr(a, this.hasTvar(sig.params[i]) ? null : sig.params[i]);
      if (this.hasTvar(sig.params[i])) this.bindTvar(sig.params[i], got[i], map);
    });
    e.args.forEach((a, i) => {
      if (!isFn(i)) return;
      got[i] = this.expr(a, this.substTvar(sig.params[i], map, at0));
      this.bindTvar(sig.params[i], got[i], map);
    });
    if (got.some((g, i) => this.hasTvar(sig.params[i]) && g.k === 'err')) return ERR;
    const at = { line: e.line ?? 0, col: e.col ?? 0 };
    const params = sig.params.map((p) => this.substTvar(p, map, at));
    sig.params.forEach((p, i) => {
      if (this.hasTvar(p) && params[i].k === 'err') {
        this.err('E0231', `cannot work out the element type for argument ${i + 1}; annotate the type of the value you pass`, e.args[i]);
      }
    });
    e.args.forEach((a, i) => {
      if (params[i].k === 'err') return;
      if (this.borrowArg(e, i, params[i], got[i])) return;
      // Std adapters read the value behind shared borrows and never retain them.
      // A temporary such as core::clone(&v) can be read for this call too, even
      // though it has no place to borrow. Mutable parameters still need a place.
      if (params[i].k === 'ref' && !params[i].mut && this.fits(got[i], params[i].inner)) return;
      if (!this.fits(got[i], params[i])) this.mismatch(params[i], got[i], a);
    });
    return this.substTvar(sig.ret, map, at);
  }

  stdSignature(key, sig) {
    const hit = this.stdSigs.get(key);
    if (hit) return hit;
    // A signature with a type variable is instantiated per call, in genericStdCall.
    if (sig.params.some((p) => this.hasTvar(p)) || this.hasTvar(sig.ret)) {
      const raw = ty.fnType(sig.params, sig.ret);
      this.stdSigs.set(key, raw);
      return raw;
    }
    const params = sig.params.map((p) => stdTypeFor(this, p));
    const ret = stdTypeFor(this, sig.ret);
    const t = ty.fnType(params, ret);
    this.stdSigs.set(key, t);
    return t;
  }

  // A place of type `T` where `&T` or `&mut T` is expected is borrowed implicitly, so a
  // function that only reads its argument does not take it away from the caller. This is
  // the same courtesy a method receiver already gets: `json::kind(v)` leaves `v` usable.
  borrowArg(e, i, want, got) {
    if (!want || want.k !== 'ref') return false;
    if (got && got.k === 'ref') return false;
    if (!this.fits(got, want.inner)) return false;
    const arg = e.args[i];
    if (!arg) return false;
    const placeable = arg.type === 'Path' || arg.type === 'Field' || arg.type === 'Index' ||
      (arg.type === 'Unary' && arg.op === '*');
    if (!placeable) return false;
    // An implicit `&mut` borrow needs exactly what an explicit one needs: a mutable place.
    // Without this, `let p = P{...}; bump(p);` writes through the parameter and mutates a
    // binding the program declared immutable.
    if (want.mut) this.requireMutablePlace(arg, 'borrow as mutable');
    e.args[i] = { type: 'Borrow', mut: !!want.mut, operand: arg, ty: want, line: arg.line, col: arg.col, file: arg.file, implicit: true };
    return true;
  }

  noteImpl(typeName, trait) {
    if (!this.implsOf.has(typeName)) this.implsOf.set(typeName, new Set());
    this.implsOf.get(typeName).add(trait);
  }
  implements(t, trait) {
    return (t.k === 'named' || t.k === 'prim') && !!this.implsOf.get(t.name)?.has(trait);
  }

  // ---- generics: monomorphization ----
  // A generic definition is a template. Each distinct list of type arguments produces a
  // concrete copy (`Pair<int32,string>`) whose body is checked like ordinary code, so a
  // generic function that is never used is only checked for syntax.
  withEnv(env, fn) {
    const saved = this.tyEnv;
    this.tyEnv = env;
    try { return fn(); } finally { this.tyEnv = saved; }
  }

  // Reports every unmet bound. A failed instantiation is dropped, so its body is never
  // checked and cannot produce follow-on errors about the wrong type.
  checkBounds(generics, args, at) {
    let ok = true;
    generics.forEach((g, i) => {
      for (const b of g.bounds) {
        if (!this.traits.has(b.name)) { this.err('E0101', `unknown trait '${b.name}'${this.didYouMeanTrait(b.name)}`, b); ok = false; }
        else if (!this.implements(args[i], b.name)) {
          this.err('E0230', `type ${ty.show(args[i])} does not implement trait '${b.name}' (required by '${g.name}')`, at);
          ok = false;
        }
      }
    });
    return ok;
  }

  instantiateType(node, args, at) {
    const params = node.generics.map((g) => g.name);
    if (args.length !== params.length) {
      return this.err('E0232', `'${node.name}' expects ${params.length} type argument(s), found ${args.length}`, at);
    }
    if (args.some((a) => a.k === 'err')) return ERR;
    const kind = node.type === 'Struct' ? 'struct' : 'enum';
    const key = `${node.name}<${args.map(ty.show).join(',')}>`;
    if (this.instanceInfo.has(key)) return ty.named(kind, key);
    if (++this.instanceCount > 500) return this.err('E0233', 'too many generic instantiations (is a generic type or function instantiating itself with ever-growing types?)', at);
    if (!this.checkBounds(node.generics, args, at)) return ERR;
    const env = new Map(params.map((p, i) => [p, args[i]]));
    const clone = structuredClone(node);
    clone.generics = [];
    clone.name = key;
    this.instanceInfo.set(key, { base: node.name, args });
    const savedSelf = this.selfType;
    this.selfType = null;
    this.withEnv(env, () => {
      if (kind === 'struct') {
        const info = { node: clone, fields: new Map(), defaults: new Map(), pubFields: new Set(clone.fields.filter((f) => f.pub).map((f) => f.name)) };
        this.structs.set(key, info); // registered first so recursive types resolve
        for (const f of clone.fields) info.fields.set(f.name, this.resolveType(f.ty));
        // THE FIELDS WHOSE TYPE NAMED NO PARAMETER KEPT THEIR DEFAULTS, and this is where the
        // instance's field types are known, so this is where those defaults are checked and
        // recorded - with the same two rules the ordinary path applies: a default must be a
        // constant literal (E0237), and it must fit the field's type. Recording them here is what
        // lets the literal fill them in; a default on a field whose type named a parameter was
        // already refused at the declaration (E0238), and a generic struct that is never
        // instantiated is only syntax-checked, like every other generic body.
        for (const f of clone.fields) {
          if (!f.def) continue;
          const ft = info.fields.get(f.name);
          if (!isConstDefault(f.def)) {
            this.err('E0237', `the default for field '${f.name}' of '${key}' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a default is a value the declaration supplies, not an expression evaluated where the literal is written`, f.def);
            continue;
          }
          const dt = this.expr(f.def, ft);
          if (!this.fits(dt, ft)) this.mismatch(ft, dt, f.def);
          else info.defaults.set(f.name, f.def);
        }
        if (node.builtin === 'Vec') {
          info.fields.set('$items', ty.array(args[0])); // lets secret-containment see the element type
          this.installVec(key, args[0]);
        }
        this.pending.push({ kind: 'struct', node: clone, env });
      } else {
        const info = { node: clone, variants: new Map() };
        this.enums.set(key, info);
        for (const v of clone.variants) info.variants.set(v.name, v.fields.map((f) => this.resolveType(f)));
      }
    });
    this.selfType = savedSelf;
    for (const im of this.genericImpls) this.instantiateImpl(im, node.name, key, kind, args);
    return ty.named(kind, key);
  }

  vecElem(t) {
    if (t.k !== 'named') return null;
    const info = this.instanceInfo.get(t.name);
    return info && info.base === 'Vec' ? info.args[0] : null;
  }

  lenable(a) {
    const t = a.k === 'ref' ? a.inner : a;
    return t.k === 'err' || t.k === 'array' || ty.isPrim(t, 'string') || ty.isPrim(t, 'bytes') || !!this.vecElem(t);
  }

  installVec(key, elem) {
    const vecT = ty.named('struct', key);
    const self = (mut) => ({ name: 'self', mut: false, isSelf: true, ty: ty.ref(mut, vecT) });
    const p = (name, t) => ({ name, mut: false, ty: t });
    const u64 = prim('uint64');
    const m = (params, ret, native) => ({ params, ret, native, node: null });
    this.methods.set(key, new Map(Object.entries({
      new: m([], vecT, 'vec_new'),
      from: m([p('items', ty.array(elem))], vecT, 'vec_from'),
      len: m([self(false)], u64, 'vec_len'),
      is_empty: m([self(false)], prim('bool'), 'vec_is_empty'),
      get: m([self(false), p('i', u64)], ty.opt(elem), 'vec_get'),
      push: m([self(true), p('x', elem)], UNIT, 'vec_push'),
      pop: m([self(true)], ty.opt(elem), 'vec_pop'),
      set: m([self(true), p('i', u64), p('x', elem)], UNIT, 'vec_set'),
      insert: m([self(true), p('i', u64), p('x', elem)], UNIT, 'vec_insert'),
      remove: m([self(true), p('i', u64)], elem, 'vec_remove'),
      clear: m([self(true)], UNIT, 'vec_clear'),
    })));
  }

  // Vec::new() (type from context) and Vec::from([..]) (type from the elements).
  builtinTypeCall(e, g, name, exp) {
    const c = e.callee;
    const params = new Set(['T']);
    const binds = new Map();
    this.preBind(g, exp?.k === 'opt' ? exp.inner : exp, params, binds);
    const arity = (n) => {
      if (e.args.length === n) return false;
      e.args.forEach((a) => this.expr(a, null));
      this.arityErr(n, e.args.length, e);
      return true;
    };
    if (name === 'new') {
      if (arity(0)) return ERR;
    } else if (name === 'from') {
      if (arity(1)) return ERR;
      const arrNode = { type: 'ArrayType', elem: { type: 'NamedType', name: 'T', args: [] }, len: null };
      const types = this.inferArgs(e.args, [arrNode], params, binds, null);
      const bad = this.unbound(g.generics, binds, 'Vec', e);
      if (bad) return bad;
      const inst = this.instantiateType(g, [binds.get('T')], e);
      if (inst.k === 'err') return ERR;
      if (!this.fits(types[0], ty.array(binds.get('T')))) this.mismatch(ty.array(binds.get('T')), types[0], e.args[0]);
      c.resolvedSegs = [inst.name, 'from'];
      return inst;
    } else {
      e.args.forEach((a) => this.expr(a, null));
      return this.err('E0100', `Vec has no associated function '${name}'`, e);
    }
    const bad = this.unbound(g.generics, binds, 'Vec', e);
    if (bad) return bad;
    const inst = this.instantiateType(g, [binds.get('T')], e);
    if (inst.k === 'err') return ERR;
    c.resolvedSegs = [inst.name, 'new'];
    return inst;
  }

  instantiateImpl(im, base, key, kind, instArgs) {
    if (im.target.type !== 'NamedType' || im.target.name !== base) return;
    const params = new Set(im.generics.map((g) => g.name));
    const binds = new Map();
    if (!im.target.args.every((tn, i) => this.infer(tn, instArgs[i], params, binds))) return;
    if (im.generics.some((g) => !binds.has(g.name))) return;
    for (const g of im.generics) {
      for (const b of g.bounds) if (!this.traits.has(b.name) || !this.implements(binds.get(g.name), b.name)) return;
    }
    const clone = structuredClone(im);
    clone.generics = [];
    const selfType = ty.named(kind, key);
    const savedSelf = this.selfType;
    this.selfType = selfType;
    this.withEnv(binds, () => {
      let table = this.methods.get(key);
      if (!table) { table = new Map(); this.methods.set(key, table); }
      for (const m of clone.methods) {
        if (table.has(m.name)) { this.err('E0102', `method '${m.name}' is already defined for '${key}'`, m); continue; }
        if (m.generics.length) { this.templateFor(key, m); continue; }
        table.set(m.name, this.sigOf(m));
      }
      if (clone.trait) { this.conform(clone, table); this.noteImpl(key, clone.trait.name); }
      this.pending.push({ kind: 'impl', node: clone, env: binds, selfType, table });
    });
    this.selfType = savedSelf;
  }

  instantiateFn(node, typeArgs, at) {
    const key = `${node.name}<${typeArgs.map(ty.show).join(',')}>`;
    const existing = this.fns.get(key);
    if (existing) return existing;
    if (++this.instanceCount > 500) {
      this.err('E0233', 'too many generic instantiations (is a generic function instantiating itself with ever-growing types?)', at);
      return null;
    }
    if (!this.checkBounds(node.generics, typeArgs, at)) return null;
    const env = new Map(node.generics.map((g, i) => [g.name, typeArgs[i]]));
    const clone = structuredClone(node);
    clone.generics = [];
    clone.name = key;
    const saved = this.selfType;
    this.selfType = null;
    const sig = this.withEnv(env, () => this.sigOf(clone));
    this.selfType = saved;
    this.fns.set(key, sig);
    this.pending.push({ kind: 'fn', node: clone, sig, env });
    return sig;
  }

  drainPending() {
    while (this.pending.length) {
      const j = this.pending.shift();
      this.tyEnv = j.env;
      this.selfType = j.kind === 'impl' ? j.selfType : null;
      if (j.kind === 'fn') this.checkBody(j.node, j.sig);
      else if (j.kind === 'struct') this.checkStructInvariants(j.node);
      else for (const m of j.node.methods) {
        const sig = j.table.get(m.name);
        if (sig && sig.node === m) this.checkBody(m, sig);
      }
    }
    this.tyEnv = null;
    this.selfType = null;
  }

  // Matches a declared type (an AST node mentioning type parameters) against a concrete type,
  // recording what each parameter stands for. Returns false on a structural mismatch.
  infer(tn, actual, params, binds, selfNode = null) {
    if (actual.k === 'err') return true;
    switch (tn.type) {
      case 'NamedType': {
        if (tn.name === 'Self' && selfNode) return this.infer(selfNode, actual, params, binds, null);
        if (params.has(tn.name) && !tn.args.length) {
          if (binds.has(tn.name)) return ty.equal(binds.get(tn.name), actual);
          binds.set(tn.name, actual);
          return true;
        }
        if (tn.args.length) {
          if (actual.k !== 'named') return false;
          const info = this.instanceInfo.get(actual.name);
          if (!info || info.base !== tn.name || info.args.length !== tn.args.length) return false;
          return tn.args.every((a, i) => this.infer(a, info.args[i], params, binds, selfNode));
        }
        return true;
      }
      case 'OptionalType': return actual.k === 'opt' && this.infer(tn.inner, actual.inner, params, binds, selfNode);
      // A reference parameter takes a borrow, and that borrow is inserted AFTER inference, so an
      // argument written bare - `first(v)` for a `&Vec<T>` parameter - arrives here as the value
      // rather than as a `&`. Inferring through the reference is the rule `fits` already applies when
      // it accepts a place for a `&T` parameter; without it, every generic function whose only
      // parameter is a reference had to be called with an explicit type argument. This decides the
      // TYPE only: whether the borrow is allowed - an immutable place for `&mut`, a moved value for
      // `&` - is still decided afterwards by the borrow check, which is not touched here.
      case 'RefType':
        return actual.k === 'ref'
          ? this.infer(tn.inner, actual.inner, params, binds, selfNode)
          : this.infer(tn.inner, actual, params, binds, selfNode);
      case 'ArrayType': return actual.k === 'array' && this.infer(tn.elem, actual.elem, params, binds, selfNode);
      case 'TupleType':
        return actual.k === 'tuple' && actual.elems.length === tn.elems.length &&
          tn.elems.every((x, i) => this.infer(x, actual.elems[i], params, binds, selfNode));
      case 'FnType':
        return actual.k === 'fn' && actual.params.length === tn.params.length &&
          tn.params.every((x, i) => this.infer(x, actual.params[i], params, binds, selfNode)) &&
          (!tn.ret || this.infer(tn.ret, actual.ret, params, binds, selfNode));
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!CHECKER_INFER_KINDS.has(tn.type)) {
      const at = tn.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${tn.type}' type at ${name}:${tn.line ?? 0}:${tn.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    return true;
  }

  mentions(tn, params, out = new Set()) {
    if (!tn) return out;
    switch (tn.type) {
      case 'NamedType':
        if (params.has(tn.name) || tn.name === 'Self') out.add(tn.name);
        tn.args.forEach((a) => this.mentions(a, params, out));
        break;
      case 'OptionalType': case 'RefType': this.mentions(tn.inner, params, out); break;
      case 'ArrayType': this.mentions(tn.elem, params, out); break;
      case 'TupleType': tn.elems.forEach((x) => this.mentions(x, params, out)); break;
      case 'FnType': tn.params.forEach((x) => this.mentions(x, params, out)); this.mentions(tn.ret, params, out); break;
    }
    // A kind with no case here is not a no-op: whatever it holds is not looked at. Fail loudly.
    if (!CHECKER_MENTIONS_KINDS.has(tn.type)) {
      const at = tn.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${tn.type}' type at ${name}:${tn.line ?? 0}:${tn.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    return out;
  }

  // The declared type if every parameter it mentions is already known, else null.
  tryResolve(tn, params, binds) {
    if (!tn) return null;
    const m = this.mentions(tn, params);
    if (m.has('Self')) return null;
    // A name the enclosing impl already bound (its own type parameters) is known too.
    for (const p of m) if (!binds.has(p) && !(this.tyEnv && this.tyEnv.has(p))) return null;
    return this.withEnv(new Map([...(this.tyEnv ?? []), ...binds]), () => this.resolveType(tn));
  }

  // Types each argument exactly once. Non-literal arguments go first so that a literal
  // next to them takes the type they fixed (`same(x_int64, 7)`).
  inferArgs(args, pnodes, params, binds, selfNode) {
    const types = new Array(args.length);
    for (const literals of [false, true]) {
      args.forEach((a, i) => {
        if (isLiteralish(a) !== literals) return;
        types[i] = this.expr(a, this.tryResolve(pnodes[i], params, binds));
        if (pnodes[i]) this.infer(pnodes[i], types[i], params, binds, selfNode);
      });
    }
    return types;
  }

  preBind(g, exp, params, binds) {
    const info = exp && exp.k === 'named' ? this.instanceInfo.get(exp.name) : null;
    if (info && info.base === g.name) g.generics.forEach((x, i) => { if (!binds.has(x.name)) binds.set(x.name, info.args[i]); });
    return info && info.base === g.name ? info : null;
  }

  // Returns false (after reporting) when the explicit type arguments have the wrong count.
  explicitArgs(node, c, binds, at) {
    if (!c.typeArgs || !c.typeArgs.length) return true;
    if (c.typeArgs.length !== node.generics.length) {
      this.err('E0232', `'${node.name}' expects ${node.generics.length} type argument(s), found ${c.typeArgs.length}`, at);
      return false;
    }
    node.generics.forEach((g, i) => binds.set(g.name, this.resolveType(c.typeArgs[i])));
    return true;
  }

  unbound(generics, binds, name, at) {
    const missing = generics.filter((g) => !binds.has(g.name));
    if (!missing.length) return null;
    return this.err('E0231', name === 'Vec' ? "cannot infer type parameter T of 'Vec'; use an annotated binding, for example let v: Vec<int64> = Vec::new();" : `cannot infer type parameter ${missing.map((g) => g.name).join(', ')} of '${name}'; add a type annotation or give it explicitly (${name}::<Type>)`, at);
  }

  genericFnCall(e, exp) {
    const c = e.callee, node = this.genericFns.get(c.segments[0]);
    const params = new Set(node.generics.map((g) => g.name));
    const binds = new Map();
    if (!this.explicitArgs(node, c, binds, e)) { e.args.forEach((a) => this.expr(a, null)); return ERR; }
    if (e.args.length !== node.params.length) {
      e.args.forEach((a) => this.expr(a, null));
      return this.arityErr(node.params.length, e.args.length, e);
    }
    const types = this.inferArgs(e.args, node.params.map((p) => p.ty), params, binds, null);
    if (node.ret && exp) this.infer(node.ret, exp, params, binds);
    const bad = this.unbound(node.generics, binds, node.name, e);
    if (bad) return bad;
    const sig = this.instantiateFn(node, node.generics.map((g) => binds.get(g.name)), e);
    if (!sig) return ERR;
    c.instance = sig.node.name;
    sig.params.forEach((p, i) => {
      if (!this.borrowArg(e, i, p.ty, types[i]) && !this.fits(types[i], p.ty)) this.mismatch(p.ty, types[i], e.args[i]);
    });
    this.guardUserArgs(e);
    return sig.ret;
  }

  genericStructLit(e, exp) {
    const g = this.genericTypes.get(this.typeName(e.path[0]));
    if (g.builtin) return this.err('E0101', `'${g.name}' cannot be built with a struct literal; use ${g.name}::new() or ${g.name}::from([...])`, e);
    if (g.type !== 'Struct') return this.err('E0101', `'${g.name}' is an enum; construct it with ${g.name}::Variant`, e);
    const params = new Set(g.generics.map((x) => x.name));
    const binds = new Map();
    if (!this.explicitArgs(g, e, binds, e)) { e.fields.forEach((f) => this.expr(f.value, null)); return ERR; }
    this.preBind(g, exp, params, binds);
    // A FIELD WITH A DECLARED DEFAULT MAY BE OMITTED FROM A GENERIC LITERAL TOO. Filled here from
    // the declaration, before the arguments are inferred, so inference and the field check see one
    // complete literal exactly as they do for an ordinary struct. A field whose type names a
    // parameter never reaches this point: the declaration refused its default (E0238).
    // Only a constant literal is filled: a default that is an expression is refused by name (E0237)
    // when the instance's signature is resolved, and typing it here would run it in a context the
    // declaration never gave it.
    for (const f of g.fields) {
      if (!f.def || !isConstDefault(f.def) || this.mentionsParam(f.ty, params)) continue;
      if (e.fields.some((x) => x.name === f.name)) continue;
      e.fields.push({ name: f.name, value: defaultCopy(f.def), fromDefault: true });
    }
    const fieldNode = new Map(g.fields.map((f) => [f.name, f.ty]));
    const types = this.inferArgs(e.fields.map((f) => f.value), e.fields.map((f) => fieldNode.get(f.name) ?? null), params, binds, null);
    const bad = this.unbound(g.generics, binds, g.name, e);
    if (bad) return bad;
    const inst = this.instantiateType(g, g.generics.map((x) => binds.get(x.name)), e);
    if (inst.k === 'err') return ERR;
    e.resolved = inst.name;
    const info = this.structs.get(inst.name);
    const seen = new Set();
    e.fields.forEach((f, i) => {
      const want = info.fields.get(f.name);
      if (!want) return void this.err('E0208', `struct '${g.name}' has no field '${f.name}'${this.didYouMeanField(inst.name, f.name)}`, e);
      if (!f.fromDefault && info.pubFields && !info.pubFields.has(f.name) && !this.sameModule(info.node, e)) { seen.add(f.name); return void this.memberPrivate(`field '${f.name}'`, g.name, e); }
      if (seen.has(f.name)) this.err('E0102', `field '${f.name}' given twice`, e);
      seen.add(f.name);
      if (!this.fits(types[i], want)) this.mismatch(want, types[i], f.value);
      this.copyGuard(f.value);
    });
    const missing = [...info.fields.keys()].filter((k) => !seen.has(k));
    if (missing.length) this.err('E0215', `missing field(s) in '${g.name}': ${missing.join(', ')}`, e);
    return inst;
  }

  // `Opt::Some(x)` and `Pair::new(a, b)` where the type is generic.
  genericTypeCall(e, base, name, exp) {
    const c = e.callee, g = this.genericTypes.get(base);
    if (g.builtin) return this.builtinTypeCall(e, g, name, exp);
    const typed = () => e.args.forEach((a) => this.expr(a, null));
    const arity = (n) => {
      if (e.args.length === n) return false;
      typed();
      this.arityErr(n, e.args.length, e);
      return true;
    };
    const variant = g.type === 'Enum' ? g.variants.find((v) => v.name === name) : null;
    if (variant) {
      const params = new Set(g.generics.map((x) => x.name));
      const binds = new Map();
      this.preBind(g, exp, params, binds);
      if (arity(variant.fields.length)) return ERR;
      const types = this.inferArgs(e.args, variant.fields, params, binds, null);
      const bad = this.unbound(g.generics, binds, g.name, e);
      if (bad) return bad;
      const inst = this.instantiateType(g, g.generics.map((x) => binds.get(x.name)), e);
      if (inst.k === 'err') return ERR;
      c.resolvedSegs = [inst.name, name];
      this.enums.get(inst.name).variants.get(name).forEach((ft, i) => {
        if (base === 'Result' && name === 'Err' && types[i].k === 'err') {
          this.err('E0231', 'cannot verify Result::Err payload; expected StdError', e.args[i]);
        } else if (!this.fits(types[i], ft)) this.mismatch(ft, types[i], e.args[i]);
      });
      return inst;
    }
    let found = null;
    for (const im of this.genericImpls) {
      if (im.target.type === 'NamedType' && im.target.name === base) {
        const m = im.methods.find((x) => x.name === name);
        if (m) { found = { im, m }; break; }
      }
    }
    if (!found) {
      typed();
      const vc = new Set((g.variants ?? []).map((v) => v.name));
      for (const im of this.genericImpls) {
        if (im.target.type === 'NamedType' && im.target.name === base) for (const x of im.methods) vc.add(x.name);
      }
      return this.err('E0100', `type '${base}' has no variant or associated function '${name}'${this.suggest(name, vc)}`, e);
    }
    const { im, m } = found;
    const params = new Set(im.generics.map((x) => x.name));
    const binds = new Map();
    const wantInfo = exp && exp.k === 'named' ? this.instanceInfo.get(exp.name) : null;
    if (wantInfo && wantInfo.base === base) im.target.args.forEach((tn, i) => this.infer(tn, wantInfo.args[i], params, binds));
    if (arity(m.params.length)) return ERR;
    const selfRef = { type: 'NamedType', name: 'Self', args: [] };
    const pnodes = m.params.map((p) => p.ty ?? (p.ref ? { type: 'RefType', mut: !!p.refMut, inner: selfRef } : selfRef));
    const types = this.inferArgs(e.args, pnodes, params, binds, im.target);
    if (m.ret && exp) this.infer(m.ret, exp, params, binds, im.target);
    const bad = this.unbound(im.generics, binds, base, e);
    if (bad) return bad;
    const instArgs = im.target.args.map((a) => this.withEnv(binds, () => this.resolveType(a)));
    const inst = this.instantiateType(g, instArgs, e);
    if (inst.k === 'err') return ERR;
    const sig = this.methods.get(inst.name)?.get(name);
    if (!sig) return this.err('E0225', `'${name}' is not available on '${inst.name}' (an impl bound is not satisfied)`, e);
    if (!this.memberVisible(sig.node, e)) return this.memberPrivate(`associated function '${name}'`, inst.name, e);
    c.resolvedSegs = [inst.name, name];
    sig.params.forEach((p, i) => {
      if (!this.borrowArg(e, i, p.ty, types[i]) && !this.fits(types[i], p.ty)) this.mismatch(p.ty, types[i], e.args[i]);
    });
    this.guardUserArgs(e);
    return sig.ret;
  }

  // An `impl Trait for Type` must provide exactly the trait's methods, with matching signatures.
  conform(it, table) {
    if (it.trait.args.length) return void this.unsupported('generic traits', it);
    const trait = this.traits.get(it.trait.name);
    if (!trait) return void this.err('E0101', `unknown trait '${it.trait.name}'${this.didYouMeanTrait(it.trait.name)}`, it.trait);
    const mine = (name) => { const s = table.get(name); return s && it.methods.includes(s.node) ? s : null; };
    for (const tm of trait.methods) {
      const im = mine(tm.name);
      if (!im) {
        // A trait method with a body is a default: the impl inherits a copy of it,
        // checked against this impl's own type.
        if (tm.body) {
          const clone = structuredClone(tm);
          // A trait default is part of the trait's contract: it is exactly as
          // visible as the trait itself, no more.
          clone.pub = !!trait.pub;
          const sig = this.sigOf(clone);
          table.set(tm.name, sig);
          this.pending.push({ kind: 'impl', node: { methods: [clone] }, env: this.tyEnv ?? new Map(), selfType: this.selfType, table });
          continue;
        }
        this.err('E0220', `impl of '${trait.name}' is missing method '${tm.name}'`, it);
        continue;
      }
      // Visibility comes from the trait: a non-pub trait's methods stay private to
      // the module even though the impl itself is visible.
      if (im.node) im.node.pub = !!trait.pub;
      const ts = this.sigOf(tm);
      const same = ts.params.length === im.params.length &&
        ts.params.every((p, i) => ty.equal(p.ty, im.params[i].ty)) && ty.equal(ts.ret, im.ret);
      if (!same) this.err('E0221', `method '${tm.name}' does not match the signature declared in trait '${trait.name}'`, im.node);
      // The names matter even though a call is positional today: a caller holding `&dyn Trait`
      // names the parameter the trait declares, and dispatch lands in this method. A different
      // name here would make a named call right for the trait and wrong for the implementation,
      // and it would type-check either way - so the disagreement is refused where both sides are
      // visible, which is here.
      else for (let i = 0; i < ts.params.length; i++) {
        const want = tm.params[i]?.name, got = im.params[i]?.name;
        if (want && got && want !== got) this.err('E0242', `method '${tm.name}' names parameter ${i + 1} '${want}' in trait '${trait.name}' but '${got}' in this implementation; a caller that holds the trait writes '${want}', so the two must agree`, im.node?.params?.[i]?.ty ?? im.node);
        // The default is the same kind of contract as the name, and for the same reason: a caller
        // holding the trait gets the trait's declaration filled in, and a caller holding the
        // concrete type gets this implementation's. If the two disagree, one method has two
        // answers, so the disagreement is refused here where both declarations are visible.
        const td = tm.params[i]?.def, idf = im.params[i]?.def;
        const at = im.node?.params?.[i]?.def ?? im.node;
        if (td && !idf) this.err('E0243', `method '${tm.name}' declares no default for parameter ${i + 1}, but trait '${trait.name}' gives it ${defText(td)}; a caller that holds the trait leaves it out, so the two must agree`, at);
        else if (!td && idf) this.err('E0243', `method '${tm.name}' gives parameter ${i + 1} a default of ${defText(idf)}, but trait '${trait.name}' declares none; a caller that holds the trait cannot leave it out, so the two must agree`, at);
        else if (td && idf && !sameDef(td, idf)) this.err('E0243', `method '${tm.name}' gives parameter ${i + 1} a default of ${defText(idf)} here but ${defText(td)} in trait '${trait.name}'; the trait's declaration is the one a caller holding the trait uses, so the two must agree`, at);
      }
    }
    for (const m of it.methods) {
      if (!trait.methods.some((tm) => tm.name === m.name)) this.err('E0222', `'${m.name}' is not a method of trait '${trait.name}'`, m);
    }
  }

  // A STRUCT STORED BY VALUE CANNOT CONTAIN ITSELF. resolveSignature resolves a field's type by
  // asking only whether the name exists, so `struct Node { next: Node }` and the mutual pair
  // `struct A { b: B } struct B { a: A }` both checked clean - an infinite-size type, accepted.
  // Nothing can be constructed today, so it bites the first time a backend is asked for a size, or
  // a default/derive path appears; a type with no size should not be a type the checker accepts.
  //
  // The walk follows only the BY-VALUE edges: a field of the struct's own type, or a tuple or fixed
  // array of one. `?T`, `Vec<T>`, `&T` and `Result` are the legal breaks - each holds its payload
  // behind a pointer - and so is any named type the checker has no fields for (a std instance).
  checkValueCycles() {
    const byValue = (t, out) => {
      if (!t) return;
      if (t.k === 'named') {
        // A MONOMORPHISED INSTANCE IS NOT A BY-VALUE EDGE: `Vec<M>`, `?M` and `Result<M>` are
        // instances the checker builds per use, and each holds its payload behind a pointer. Only a
        // struct the program declared can make the size infinite by being stored inside itself.
        if (this.instanceInfo?.has(t.name)) return;
        if (t.kind === 'struct' && this.structs.has(t.name)) out.push(t.name);
        return;
      }
      if (t.k === 'tuple') { t.elems.forEach((x) => byValue(x, out)); return; }
      if (t.k === 'array') byValue(t.elem, out);
    };
    const state = new Map();
    const stack = [];
    const visit = (name) => {
      if (state.get(name) === 'done') return;
      if (state.get(name) === 'open') {
        const at = stack.indexOf(name);
        const path = [...stack.slice(at), name].join(' -> ');
        const node = this.structs.get(name)?.node;
        return this.err('E0104', `struct '${name}' contains itself by value: ${path}. A struct stored by value cannot contain itself, because its size would be infinite; hold the field behind '?' (an optional), 'Vec' or a '&' reference instead`, node);
      }
      state.set(name, 'open');
      stack.push(name);
      const info = this.structs.get(name);
      if (info && info.fields instanceof Map) {
        for (const ft of info.fields.values()) {
          const next = [];
          byValue(ft, next);
          for (const n of next) visit(n);
        }
      }
      stack.pop();
      state.set(name, 'done');
    };
    for (const name of [...this.structs.keys()]) visit(name);
  }

  resolveSignature(it) {
    switch (it.type) {
      case 'Struct': {
        if (it.generics.length) {
          // A default is a value the declaration supplies. A field whose type NAMES A TYPE
          // PARAMETER is not known until the struct is instantiated, so there is no type to check
          // its default against and no order in which to instantiate one; that field is refused by
          // name. A field whose type names no parameter (`n: int32 = 1`, `spare: ?int32 = none`) is
          // known here like any other, so it is not refused: the instance's own signature resolves
          // it, with the parameter substituted, exactly as it resolves the other fields.
          const params = new Set(it.generics.map((g) => g.name));
          for (const f of it.fields) if (f.def && this.mentionsParam(f.ty, params)) this.err('E0238', `field '${f.name}' of generic struct '${it.name}' cannot have a default value: a default is a value the declaration supplies, and a generic declaration's field types are only known once it is instantiated`, f.def);
          return;
        }
        const info = this.structs.get(it.name);
        if (!info || info.node !== it) return;
        for (const f of it.fields) {
          if (info.fields.has(f.name)) this.err('E0102', `duplicate field '${f.name}'`, it);
          const ft = this.resolveType(f.ty);
          info.fields.set(f.name, ft);
          if (!f.def) continue;
          // Only a constant literal may be a default: it names nothing, so copying it into a
          // literal in another module cannot resolve a name in the wrong module, and there is
          // no evaluation order to define.
          if (!isConstDefault(f.def)) {
            this.err('E0237', `the default for field '${f.name}' of '${it.name}' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a default is a value the declaration supplies, not an expression evaluated where the literal is written`, f.def);
            continue;
          }
          const dt = this.expr(f.def, ft);
          if (!this.fits(dt, ft)) this.mismatch(ft, dt, f.def);
          else info.defaults.set(f.name, f.def);
        }
        break;
      }
      case 'Enum': {
        if (it.generics.length) return;
        const info = this.enums.get(it.name);
        if (!info || info.node !== it) return;
        for (const v of it.variants) {
          if (info.variants.has(v.name)) this.err('E0102', `duplicate variant '${v.name}'`, it);
          info.variants.set(v.name, v.fields.map((f) => this.resolveType(f)));
        }
        break;
      }
      case 'Fn': {
        if (it.generics.length){if(it.isAsync)this.err('E0800','generic async functions are not supported',it);return;}
        const sg = this.sigOf(it);
        // A parameter default is a value the declaration supplies, so it is a constant literal for
        // the same reason a struct field default is: it is copied into a call that omits the
        // argument, and a name in it would resolve where the call is written.
        for (const p of sg.params) {
          if (p.def && !isConstDefault(p.def)) this.err('E0239', `the default for parameter '${p.name}' of '${it.name}' must be a constant literal - a number, a string, 'true', 'false', a decimal or 'none' - because a default is a value the declaration supplies, not an expression evaluated where the call is written`, p.def);
        }
        // A borrowed parameter is a promise the checker enforces: the value belongs to the caller
        // and the callee may not keep it. Three spellings cannot mean that, and each is refused by
        // name rather than being accepted and quietly ignored.
        for (const p of sg.params) {
          if (!p.borrowed) continue;
          if (p.mut) this.err('E0709', `parameter '${p.name}' is borrowed and 'mut', which disagree: a borrowed value is the caller's, so the callee may not write it; drop 'mut', or take it by value if the function changes it`, (p.node && p.node.ty) ?? it);
          else if (it.extern) this.err('E0709', `parameter '${p.name}' of extern function '${it.name}' cannot be borrowed: a parameter crossing the C ABI is already the caller's, and 'borrowed' on a declaration says who owns a RESULT`, (p.node && p.node.ty) ?? it);
          else if (p.ty.k !== 'err' && !isCopyType(p.ty, this)) this.err('E0709', `parameter '${p.name}' is borrowed but its type ${ty.show(p.ty)} is a move type: lending a move type needs the rule that says the caller cannot free it during the call, which the language does not have yet; take '&${ty.show(p.ty)}' or pass it by value`, (p.node && p.node.ty) ?? it);
        }
        if(it.isAsync){
          if(it.name.startsWith('test_'))this.err('E0800','async test functions are not supported by the synchronous test runner',it);
          if(it.requires.length||it.ensures.length||sg.params.some(p=>!ty.isPrim(p.ty,'int64'))||(it.name==='main'?sg.ret.k!=='unit':!ty.isPrim(sg.ret,'int64')))this.err('E0800','async gate requires int64 parameters/results, unit main and no contracts',it);
          const scan=(n,parent=null,key=null)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(x=>scan(x,parent,key));return;}
            if(n.type==='Let'&&n.pattern)this.err('E0800','async destructuring is not supported in this gate',n);
            if(n.type==='Await'&&!((parent?.type==='Let'&&key==='init')||(parent?.type==='Return'&&key==='value')||(parent?.type==='ExprStmt'&&key==='expr')))this.err('E0800','await must be a let initializer, return value or statement in this gate',n);
            if(['Closure','Borrow','AtomicBlock','UnsafeBlock','For','Match','Try'].includes(n.type))this.err('E0800',`${n.type} is not supported in async functions yet`,n);
            for(const [k,v]of Object.entries(n))if(!['ty','resolved'].includes(k))scan(v,n,k);
          };scan(it.body);
          const hasAwait=n=>n&&typeof n==='object'&&(n.type==='Await'||Object.entries(n).some(([k,v])=>!['ty','resolved'].includes(k)&&(Array.isArray(v)?v.some(hasAwait):hasAwait(v))));
          const validate=(n,parent=null,key=null)=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(x=>validate(x,parent,key));return;}
            if(n.type==='Block'&&hasAwait(n)&&parent&&!((['If','While','Loop'].includes(parent.type)&&['then','otherwise','body'].includes(key))))this.err('E0800','await-containing blocks must be statements in this gate',n);
            if(n.type==='If'&&hasAwait(n)&&!(parent?.type==='ExprStmt'&&key==='expr'))this.err('E0800','await-containing if must be a statement in this gate',n);
            if(hasAwait(n)&&!['Block','Let','Return','ExprStmt','While','Loop','If','Await'].includes(n.type))this.err('E0800','this expression cannot contain await in the first async gate',n);
            for(const[k,v]of Object.entries(n))if(!['ty','resolved'].includes(k))validate(v,n,k);
          };validate(it.body);
        }
        if (it.extern && it.extern.abi === 'C') {
          // C ABI, step 1: scalars, plus a string argument that expands to (pointer, byte length).
          // The call itself is unsafe: foreign code can corrupt memory or abort.
          const cScalar = new Set(['bool', 'int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64']);
          const cName = t => t && t.k === 'prim' ? t.name : t && t.k === 'unit' ? 'unit' : null;
          // A callback parameter: fn with 0-3 scalar-or-string parameters and a scalar or unit
          // result. It crosses as a plain C function pointer; a string parameter expands to
          // (pointer, byte length) like an extern "C" argument.
          const cbType = t => {
            if (!t || t.k !== 'fn') return null;
            const ps = t.params.map(p => p && p.k === 'prim' ? p.name : null);
            const r = t.ret && t.ret.k === 'unit' ? 'unit' : t.ret && t.ret.k === 'prim' && cScalar.has(t.ret.name) ? t.ret.name : null;
            return ps.length <= 3 && ps.every(p => p && (cScalar.has(p) || p === 'string')) && r ? 'callback:' + (ps.join(',') || 'unit') + ':' + r : null;
          };
          // A record parameter or result: a named struct whose fields are all scalars. It
          // crosses BY VALUE with the C layout of its fields (bool -> unsigned char, the
          // fixed-width integers at their width, float32 -> float, float64 -> double), so a
          // struct with non-scalar fields, generics or no known fields is refused.
          const cStruct = t => {
            if (!t || t.k !== 'named' || t.kind !== 'struct') return null;
            const info = this.structs.get(t.name);
            if (!info || !(info.fields instanceof Map) || info.fields.size === 0) return null;
            for (const ft of info.fields.values()) {
              const n = ft && ft.k === 'prim' ? ft.name : null;
              if (!n || !cScalar.has(n)) return null;
            }
            return 'struct:' + t.name;
          };
          if (it.body || it.isAsync || it.requires.length || it.ensures.length) this.err('E0901', 'extern functions must have a semicolon, no body, async marker or contracts', it);
          if (it.name === 'main') this.err('E0901', 'main cannot be an extern function', it);
          // An out parameter: `&mut T` over a scalar crosses as a C pointer of T's own width, and
          // the value the C side wrote is copied back into the local the caller passed. EVERY scalar
          // width crosses, because a C library's out parameters are `int*`, `unsigned*`, `size_t*`,
          // `double*` and `bool*` at least as often as they are `int64_t*`, and a program that could
          // only declare the last one had to hand-manage a temporary for all the others.
          const cInt = t => t && t.k === 'prim' && /^u?int(8|16|32|64)$/.test(t.name);
          // A record out parameter: `&mut S` over a struct whose every field is a scalar. The C side
          // fills it through a pointer and the fields are copied back into the local the caller
          // passed. A struct with an owned field does NOT cross - cStruct answers null for it - and
          // that refusal stays: copying a pointer's worth of ownership back from C is a different
          // question, and guessing it is the heap corruption the owned/borrowed split exists for.
          const outStruct = (t) => {
            if (!t || t.k !== 'ref' || !t.inner) return null;
            const s = cStruct(t.inner);
            return s ? 'out:' + s : null;
          };
          const outType = (t) => (t && t.k === 'ref' && t.inner && t.inner.k === 'prim' && cScalar.has(t.inner.name)) ? 'out:' + t.inner.name : outStruct(t);
          const badRef = sg.params.find(p => p.ty && p.ty.k === 'ref' && !outType(p.ty));
          if (badRef) this.err('E0901', `extern "C" parameter '${badRef.name ?? ''}' is a borrow of a type that cannot cross: an out parameter is '&mut' over bool, int8..int64, uint8..uint64, float32 or float64 (one C pointer of that width), or over a struct whose every field is one of those scalars (a pointer to the C record, copied back field by field)`, it);
          // An out parameter is a pointer the C side may write through, so the place behind it has to
          // be mutable. `&n` over a `let` would let a C function change a binding the program declared
          // immutable, and nothing else in the checker looks at this position.
          const sharedOut = sg.params.find(p => p.ty && p.ty.k === 'ref' && !p.ty.mut);
          if (sharedOut) this.err('E0901', `extern "C" parameter '${sharedOut.name ?? ''}' is a shared borrow '&${sharedOut.ty.inner?.name ?? 'T'}' where an out parameter needs '&mut ${sharedOut.ty.inner?.name ?? 'T'}': C writes through the pointer, so the binding behind it must be a 'var' - a shared borrow would let a C function change a binding the program declared immutable`, it);
          // A `cstr` parameter is one NUL-terminated pointer: the C side's own string shape, with no
          // byte length beside it. The ABI token is `zstr`, because `cstr` already names a borrowed
          // string RETURN below and one token with two meanings is a bug waiting to be written.
          const zstr = t => (t && t.k === 'prim' && t.cstr) ? 'zstr' : null;
          // `dest: bytes(destLen)`: ONE pointer, with the count living in the parameter named
          // destLen - the mirror of `-> owned bytes(len)` on the other side of the arrow, so
          // `bytes(len)` means one thing in both positions: the count is the parameter named len.
          // A bare `bytes` parameter is two C arguments (pointer and length), which is what a C
          // function taking `(char *p, size_t n)` wants; a C function taking `(char *p, ...)` with
          // its length in an argument of its own - zlib's compress and uncompress, read, write -
          // wants this.
          const bufptr = t => (t && t.k === 'prim' && t.name === 'bytes' && t.clen) ? 'bytesptr' : null;
          // The named parameter has to be in this declaration and has to be an int64: `&mut int64`
          // when the C side writes the count (compress's destLen), a plain `int64` when it only
          // reads one (compress's sourceLen). Both are one pointer from the ABI's side.
          for (const p of sg.params) {
            if (!bufptr(p.ty)) continue;
            const named = sg.params.find(q => (q.name ?? '') === p.ty.clen);
            const namedTy = named && named.ty;
            const isInt = namedTy && (cInt(namedTy) || (namedTy.k === 'ref' && namedTy.mut && cInt(namedTy.inner)));
            if (!named) this.err('E0901', `extern "C" parameter '${p.name ?? ''}' is bytes(${p.ty.clen}), so the count lives in the parameter named '${p.ty.clen}' - and this declaration has no such parameter. Declare it in the same signature, as \`&mut int64\` (or any other integer width) if the C side writes the count or \`int64\` if it only reads one`, it);
            if (!isInt) this.err('E0901', `extern "C" parameter '${p.name ?? ''}' is bytes(${p.ty.clen}) and '${p.ty.clen}' is not an integer parameter of this declaration: the count has to be an \`&mut\` integer the C side writes (\`&mut int64\`, \`&mut uint32\`, ...) or a plain integer it reads, because a bytes(${p.ty.clen}) parameter crosses as ONE pointer and carries no length of its own`, it);
          }
          const params = sg.params.map(p => outType(p.ty) ?? zstr(p.ty) ?? bufptr(p.ty) ?? cName(p.ty) ?? cbType(p.ty) ?? cStruct(p.ty)), ret = cName(sg.ret) ?? cStruct(sg.ret);
          // A buffer return with its length: `-> owned bytes(len)` or `-> borrowed bytes(len)`,
          // where `len` names an &int64 parameter of this declaration that the library writes the
          // byte count into. The copy takes exactly that length, never strlen.
          const bytesLen = sg.ret && sg.ret.k === 'prim' && sg.ret.name === 'bytes' ? (sg.ret.clen ?? null) : null;
          if (sg.ret && sg.ret.k === 'prim' && sg.ret.name === 'bytes' && !bytesLen) this.err('E0901', 'extern "C" return of bytes must carry its length: write `-> owned bytes(len)` or `-> borrowed bytes(len)`, where `len` is an &int64 parameter of this declaration. A char* carries no length, so a bare bytes return cannot know where the buffer ends - and unlike string it cannot fall back on a NUL terminator', it);
          let cRet = ret;
          if (bytesLen) {
            const lenParam = sg.params.find(p => p.name === bytesLen);
            const lp = lenParam ? params[sg.params.indexOf(lenParam)] : null;
            if (!lenParam) this.err('E0901', `extern "C" return bytes(${bytesLen}) names '${bytesLen}', which is not a parameter of this declaration; the length must come from an &int64 parameter the library writes`, it);
            else if (!(typeof lp === 'string' && lp.startsWith('out:') && cInt({ k: 'prim', name: lp.slice(4) }))) this.err('E0901', `extern "C" return bytes(${bytesLen}) names parameter '${bytesLen}', whose type is '${lenParam.ty && lenParam.ty.k === 'ref' ? '&' + (lenParam.ty.inner?.name ?? '?') : cName(lenParam.ty) ?? 'not a scalar'}': the length must come from an integer out parameter the library writes ('&mut int64', '&mut uint32', ...)`, it);
            if (it.retOwn !== 'owned' && it.retOwn !== 'borrowed') this.err('E0901', 'extern "C" return of bytes must say who owns the pointer, exactly like a string return: `-> owned bytes(len)` when the C side allocated it and Ruu may free it, or `-> borrowed bytes(len)` when the library owns it and Ruu only copies it', it);
            // The length is carried by the parameter's POSITION, not its name.
            cRet = 'bytes:' + sg.params.indexOf(lenParam) + ':' + it.retOwn;
          } else if (ret === 'string' && it.retOwn === 'borrowed') cRet = 'cstr';
          // OWNERSHIP APPLIES TO A POINTER RETURN AND TO NOTHING ELSE. `owned` and `borrowed` say
          // which side frees the block that a string or a bytes(len) buffer points at. On any other
          // return they are a word that reads as an ownership claim and decides nothing, and a
          // declaration that says one of them got no diagnostic at all - the same class as every
          // other absence that reads as an acceptance.
          if (it.retOwn && !bytesLen && !(ret === 'string' && !sg.ret?.cstr)) this.err('E0901', `extern "C" fn '${it.name}' says '${it.retOwn}' on a return that is not a string: owned and borrowed apply to a string return only, because they say which side frees the pointer`, it);
          // `cstr` IS THE BORROWED SPELLING, so a declaration that writes it as a return has already
          // said which side owns the pointer. It is refused by its own name: "returns a string, so
          // the declaration must say which side owns it" is the right instruction for a bare
          // `-> string` and the wrong one for a return that already said it.
          if (sg.ret && sg.ret.cstr) this.err('E0901', `extern "C" fn '${it.name}' returns cstr, which is the spelling a borrowed string takes on the way to the C ABI, not one a declaration writes: write '-> borrowed string' (the C side keeps the pointer and Ruu copies the bytes) or '-> owned string' (the C side allocated it and Ruu frees it)`, it);
          const badP = params.findIndex(t => !(cScalar.has(t) || t === 'string' || t === 'bytes' || t === 'bytesptr' || t === 'zstr' || (t && (t.startsWith('out:') || t.startsWith('callback:') || t.startsWith('struct:')))));
          if (badP >= 0) this.err('E0901', `extern "C" parameter '${sg.params[badP].name ?? badP + 1}' must be a fixed-width integer, float32, float64, bool, string (passed as a pointer and a byte length), bytes (the same, without a NUL requirement), &mut int64 (a C int64_t* the C side writes through), a callback fn with scalar-or-string parameters and a scalar or unit result, or a struct with only scalar fields (passed by value)`, it);
          // A `cstr` return already said which side owns the pointer, and the cstr arm above has
          // already refused it: asking it to say so again is a second diagnostic that names the
          // wrong fact, which is worse than one.
          else if (ret === 'string' && !sg.ret?.cstr && it.retOwn !== 'owned' && it.retOwn !== 'borrowed') this.err('E0901', `extern "C" fn '${it.name}' returns a string, so the declaration must say which side owns it: '-> owned string' when the C side allocated it with the C allocator and Ruu frees it, or '-> borrowed string' when the C side keeps it - a static buffer, a literal, a pointer into a library's own memory - and Ruu copies the bytes instead. There is no default because guessing it is heap corruption with no diagnostic: a borrowed pointer freed by us aborts the program in the allocator, which is what every C getter (sqlite3_errmsg, strerror, getenv) does.`, it);
          else if (!(cRet === 'unit' || cScalar.has(cRet) || cRet === 'string' || cRet === 'cstr' || (cRet && (cRet.startsWith('struct:') || cRet.startsWith('bytes:'))))) this.err('E0901', 'extern "C" return type must be unit, bool, a fixed-width integer, float32, float64, owned string or borrowed string (see docs/FFI.md: owned is a NUL-terminated pointer the C side allocated with the C library\'s own allocator, borrowed is one the C side keeps and Ruu copies), bytes(len) (a C buffer whose length the library wrote through the named parameter), or a struct with only scalar fields (returned by value)', it);
          // `cstr` is the spelling a borrowed string result takes on the way to the C ABI, so it has
          // to keep the ownership the declaration stated. Dropping it here made a borrowed return
          // look like an owned one, the emitter adopted a pointer the C side still owns, and the
          // program died in the allocator with `free(): invalid pointer` - the exact heap corruption
          // the ownership split exists to prevent, reintroduced by a null.
          else it.extern = {...it.extern, params, ret: cRet, retOwn: (cRet === 'string' || cRet === 'cstr') ? it.retOwn : null};
          (this.externC ??= new Set()).add(it.name);
        } else if (it.extern) {
          const allowed = new Set(['bool','string','bytes','int32','uint32','int64','float64']);
          const callbackScalar=t=>t.k==='prim'&&['int32','float64','bool','string'].includes(t.name);
          const abiType=t=>t.k==='fn'?(t.ret.k==='unit'&&t.params.length<=3&&t.params.every(callbackScalar)?'callback:'+(t.params.map(p=>p.name).join(',')||'unit'):null):t.k==='unit'?'unit':t.k==='prim'&&allowed.has(t.name)?t.name:null;
          if (it.extern.abi !== 'js') this.err('E0901', 'supported extern ABI is "js"', it);
          if (it.body || it.isAsync || it.requires.length || it.ensures.length) this.err('E0901', 'extern functions must have a semicolon, no body, async marker or contracts', it);
          if (it.name === 'main') this.err('E0901', 'main cannot be an extern function', it);
          const params = sg.params.map(p => abiType(p.ty)), ret = abiType(sg.ret);
          if (params.some(t => !t || t === 'unit') || !ret || ret.startsWith('callback:')) this.err('E0901', 'extern JS signatures support bool, string, bytes, int32, uint32, int64, float64, unit returns, and unit-returning callback parameters with 0 to 3 int32/float64/bool/string arguments only', it);
          it.extern = {...it.extern, params, ret};
        }
        if (this.fns.get(it.name) === null) this.fns.set(it.name, sg);
        break;
      }
      case 'Trait':
        if (it.generics.length) { this.unsupported('generic traits', it); break; }
        this.resolveTrait(it);
        break;
      case 'Impl': this.resolveImpl(it); break;
      case 'GlobalVar':
        this.globals.get(it.name).ty=this.resolveType(it.ty);
        if(this.hasReference(this.globals.get(it.name).ty))this.err('E0703','module vars cannot store references',it);break;
      case 'Const':
        if (this.consts.get(it.name) === null) this.consts.set(it.name, this.resolveType(it.ty));
        break;
      case 'TypeAlias': this.resolveType({ type: 'NamedType', name: it.name, args: [], line: it.line, col: it.col }); break;
    }
    // A kind with no case here is not a no-op: its signature is never resolved. Fail loudly.
    if (!CHECKER_SIGNATURE_KINDS.has(it.type)) {
      const at = it.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${it.type}' item at ${name}:${it.line ?? 0}:${it.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
  }

  checkItem(it) {
    if (it.type === 'Struct') this.checkStructInvariants(it);
    else if (it.type === 'Fn') this.checkFn(it);
    else if (it.type === 'Impl') this.checkImpl(it);
    else if (it.type === 'Const'||it.type==='GlobalVar') {
      this.scopes = [new Map()];
      this.ctx = { ret: UNIT, loops: 0, inEnsure: false, unsafe: 0 };
      const t = it.type==='GlobalVar'?this.globals.get(it.name).ty:this.consts.get(it.name);
      const vt = this.expr(it.value, t);
      if (!this.fits(vt, t)) this.mismatch(t, vt, it.value);
    }
  }

  checkStructInvariants(it) {
    const info = this.structs.get(it.name);
    if (!info || info.node !== it) return;
    this.scopes = [new Map()];
    this.ctx = { ret: UNIT, loops: 0, inEnsure: false, unsafe: 0 };
    for (const [name, t] of info.fields) this.declare(name, t, false, it);
    for (const inv of it.invariants) this.expectBool(inv);
  }

  checkImpl(it) {
    const target = it.targetTy; // set by resolveImpl; absent when the impl itself was rejected
    if (!target) return;
    const saved = this.selfType;
    this.selfType = target;
    const table = this.methods.get(target.name);
    for (const m of it.methods) {
      const sig = table.get(m.name);
      if (sig && sig.node === m) this.checkBody(m, sig);
    }
    this.selfType = saved;
  }

  checkFn(f) {
    const sig = this.fns.get(f.name);
    if (!sig || sig.node !== f) return;
    this.checkBody(f, sig);
  }

  checkBody(f, sig) {
    this.scopes = [new Map()];
    this.ctx = { ret: sig.ret, loops: 0, inEnsure: false, unsafe: 0, fnName: f.name, isAsync:!!f.isAsync, inContract:false, borrowed: new Set(sig.params.filter((p) => p.borrowed).map((p) => p.name)) };
    for (const p of sig.params) this.declare(p.name, p.ty, p.mut, f);
    this.ctx.inContract=true;
    for (const r of f.requires) this.expectBool(r);
    if (f.ensures.length) {
      this.push();
      if (sig.ret.k !== 'unit') this.declare('result', sig.ret, false, f);
      this.ctx.inEnsure = true;
      for (const e of f.ensures) this.expectBool(e);
      this.ctx.inEnsure = false;
      this.pop();
    }
    this.ctx.inContract=false;
    if (!f.body) return;
    const bt = this.block(f.body, sig.ret);
    if (f.body.tail) {
      this.borrowEscape(f.body.tail, 'returned');
      for (const l of this.leaves(f.body.tail)) {
        if (this.isShielded(l) && l.type !== 'Path') this.err('E0312', 'a shielded value cannot be copied out through a reference', l);
      }
      if (!this.fits(bt, sig.ret)) {
        // A body whose last statement is an `if` without `else` (or a loop) has no value;
        // say that the end is reachable instead of the bare type mismatch.
        if (bt?.k === 'unit' && sig.ret.k !== 'err' && f.body.tail.type === 'If') {
          this.err('E0204', `function '${f.name}' can reach its end without returning ${ty.show(sig.ret)}`, f);
        } else this.mismatch(sig.ret, bt, f.body.tail);
      }
    } else if (sig.ret.k !== 'unit' && sig.ret.k !== 'err' && !blockDiverges(f.body)) {
      this.err('E0204', `function '${f.name}' can reach its end without returning ${ty.show(sig.ret)}`, f);
    }
  }

  mismatch(expected, found, n) {
    if (expected?.k === 'dyn' && found?.k === 'prim' && this.implements(found, expected.name)) {
      return void this.err('E0602',
        `a ${found.name} cannot be a '${expected.name}' trait object by value: a primitive carries no type tag at run time, so dispatch has nothing to read. Take a reference instead (declare the parameter or binding as '&${expected.name}'), or wrap the value in a struct`,
        n);
    }
    this.err('E0200', `expected ${ty.show(expected)}, found ${ty.show(found)}${this.mismatchHint(expected, found)}`, n);
  }

  // The fix a mismatch usually needs. Ruu never converts or dereferences silently, so the
  // message names the operation instead of leaving the reader to work it out.
  mismatchHint(expected, found) {
    const numeric = (t) => !!t && t.k === 'prim' && (ty.isInt(t) || ty.isFloat(t));
    if (numeric(expected) && numeric(found)) return `; convert explicitly with \`as ${expected.name}\``;
    if (numeric(expected) && found?.k === 'prim' && found.name === 'string') {
      return ty.isFloat(expected) ? '; parse the text with `string::parse_float(...)`' : '; parse the text with `string::parse_int(...)`';
    }
    if (expected?.k !== 'ref' && found?.k === 'ref' && ty.show(found.inner) === ty.show(expected)) return '; dereference it with `*value`';
    const win = (t) => (t?.k === 'array' && t.len === null) ? t : (t?.k === 'ref' && t.inner?.k === 'array' && t.inner.len === null ? t.inner : null);
    const ew = win(expected);
    if (ew && isByteElem(ew.elem)) {
      const el = this.vecElem(found) ?? (found?.k === 'array' && found.len !== null ? found.elem : null);
      if (el && isByteElem(el)) return '; a [uint8] window is over a string\'s bytes, which are one byte apart, and an array or a Vec is a block of eight-byte slots: pass a string, and read a byte out of a byte container with `binary::get`';
    }
    return '';
  }
  expectBool(e) {
    // `if x = 1` and `while x = 1` read as an assignment, whose value is (), and "expected
    // bool, found ()" leaves the reader hunting for a type error that is not there.
    if (e && e.type === 'Assign') {
      this.expr(e.value, null);
      return void this.err('E0227', `an assignment has no value; to compare, write '==' instead of '='`, e);
    }
    const t = this.expr(e, prim('bool'));
    if (!this.fits(t, prim('bool'))) this.mismatch(prim('bool'), t, e);
  }

  // ---- statements ----
  block(b, expected) {
    this.push();
    for (const s of b.stmts) this.stmt(s);
    // A `for` over an iter::Iter became two statements (see desugarIterFor); put them in the block.
    if (b.stmts.some((s) => s.type === 'Splice')) b.stmts = b.stmts.flatMap((s) => (s.type === 'Splice' ? s.stmts : [s]));
    let t = UNIT;
    if (b.tail) t = this.expr(b.tail, expected);
    else if (blockDiverges(b)) t = NEVER;
    this.pop();
    b.ty = t;
    return t;
  }

  // A statement holding an expression whose value is thrown away and whose evaluation
  // cannot change anything does nothing. Calls, assignments, awaits, blocks, borrows and
  // closures are left alone: they have an effect even when their value is discarded.
  noEffect(e) {
    const x = e.type === 'Paren' ? e.expr : e;
    const cmp = x.type === 'Binary' && (COMPARE.has(x.op) || x.op === '==' || x.op === '!=');
    if (!cmp && !pureRead(x)) return;
    const message = cmp
      ? `'${x.op}' here compares and the result is thrown away, so this statement does nothing; write '=' to assign, or use the comparison in an 'if' or 'assert'`
      : 'this expression has no effect and its value is thrown away; remove it, or use its value';
    this.quiet.push({
      severity: 'warning', code: 'E0229', message,
      line: x.line ?? 0, col: x.col ?? 0, ...((x.file ?? this.file) ? { file: x.file ?? this.file } : {}),
    });
  }

  stmt(s) {
    switch (s.type) {
      case 'Let': {
        // `let (a, b) = pair();`: each name takes the type of its element.
        if (s.pattern) {
          const it = s.init ? this.expr(s.init, null) : ERR;
          const elems = s.pattern.elems ?? [];
          if (it.k !== 'err') {
            if (it.k !== 'tuple' || it.elems.length !== elems.length) {
              this.err('E0219', `this pattern takes ${elems.length} value(s) apart, but the initialiser is ${ty.show(it)}`, s);
            } else {
              for (const [i, pat] of elems.entries()) {
                if (pat.type === 'WildcardPattern') continue;
                if (pat.type !== 'BindingPattern') {
                  this.err('E0219', 'a let pattern may only name values, as in (a, b) or (a, _)', pat);
                  continue;
                }
                this.declare(pat.name, it.elems[i], s.mutable, pat);
              }
            }
          }
          if (s.init) this.copyGuard(s.init);
          break;
        }
        const ann = s.ty ? this.resolveType(s.ty) : null;
        // An annotation that failed to resolve must not type the initialiser too, or
        // one bad type name turns into two unrelated errors.
        const want = ann && hasErr(ann) ? ERR : ann;
        let t = ann;
        if (s.init) {
          const it = this.expr(s.init, want);
          if (want) { if (!this.fits(it, want)) this.mismatch(want, it, s.init); }
          else if (it.k === 'unit' || it.k === 'never') t = this.err('E0202', `cannot infer a type for '${s.name}' from ${ty.show(it)}`, s);
          else t = it;
        } else if (!ann) t = this.err('E0202', `cannot infer a type for '${s.name}'; add an annotation`, s);
        else if (!s.mutable) this.err('E0203', `'let ${s.name}' needs an initial value`, s);
        if (s.init) this.copyGuard(s.init);
        if (s.shield && t && t.k !== 'err' && !ty.isPrim(t, 'secret')) {
          this.err('E0311', `only 'secret' values can be shielded, found ${ty.show(t)}`, s);
        }
        this.declare(s.name, t, s.mutable, s, !!s.shield);
        break;
      }
      case 'Return': {
        const ret = this.ctx.ret;
        if (s.value) {
          const t = this.expr(s.value, ret);
          this.borrowEscape(s.value, 'returned');
          if (this.ctx.returns) this.ctx.returns.push(t);
          if (!this.fits(t, ret)) this.mismatch(ret, t, s.value);
          for (const l of this.leaves(s.value)) {
            if (this.isShielded(l) && l.type !== 'Path') this.err('E0312', 'a shielded value cannot be copied out through a reference', l);
          }
        } else {
          if (this.ctx.returns) this.ctx.returns.push(UNIT);
          if (ret.k !== 'unit' && ret.k !== 'err') this.err('E0200', `expected a ${ty.show(ret)} value after 'return'`, s);
        }
        break;
      }
      case 'Break': case 'Continue':
        if (this.ctx.loops === 0) this.err('E0206', `'${s.type.toLowerCase()}' outside of a loop`, s);
        break;
      case 'While':
        this.expectBool(s.cond);
        this.warnConstCond(s.cond, 'while');
        this.loopBody(s.body);
        break;
      case 'Loop': this.loopBody(s.body); break;
      // A `for` over an iter::Iter is rewritten in place into the two statements that describe the
      // loop (desugarIterFor), and block() flattens them into the enclosing block afterwards. A block
      // that is walked a second time can still hold the splice, so it is walked here too: the case
      // checks the statements it carries, it does not skip them.
      case 'Splice': for (const part of s.stmts) this.stmt(part); break;
      case 'For': {
        let it = this.expr(s.iter, null);
        if (it.k === 'ref') it = it.inner;
        let elem = ERR;
        if (it.k === 'range') elem = it.elem;
        else if (it.k === 'array') elem = it.elem;
        else if (this.vecElem(it)) elem = this.vecElem(it);
        // A bytes value is a sequence of bytes: walking it yields uint8, which is what
        // binary::get returns and what a file's contents are. Without this the only way to read
        // a byte was an index and a Result match per byte.
        else if (it.k === 'prim' && it.name === 'bytes') elem = prim('uint8');
        else if (it.k === 'named' && this.instanceInfo.get(it.name)?.base === 'iter::Iter') {
          // `for x in it` over an iter::Iter<T> is the loop its next() closure describes.
          this.desugarIterFor(s);
          for (const part of s.stmts) this.stmt(part);
          break;
        } else if (it.k === 'named' && this.methods.get(it.name)?.has('iter')) {
          // `for x in v` WHERE v IS THE PROGRAM'S OWN TYPE. A type that offers a method named `iter`
          // can be walked, and the loop is the one that method returns: the node becomes
          // `for x in v.iter()`, which is an iter::Iter<T> and reaches the branch above. Nothing new
          // is built here - no trait, no second loop, no backend - and a method whose result is not
          // an iterator still fails with the same E0214, from the same place, on the next pass.
          s.iter = {
            type: 'Call', line: s.iter.line, col: s.iter.col, file: s.iter.file,
            callee: { type: 'Field', object: s.iter, name: 'iter', line: s.iter.line, col: s.iter.col, file: s.iter.file },
            args: [],
          };
          this.stmt(s);
          break;
        } else if (it.k !== 'err') this.err('E0214', `cannot iterate over ${ty.show(it)}`, s.iter);
        if (this.containsJoin(elem)) this.err('E0800', 'iteration cannot copy concurrency handles; consume endpoints explicitly', s);
        this.push();
        this.declare(s.name, elem, false, s);
        this.loopBody(s.body);
        this.pop();
        break;
      }
      case 'Assert': case 'Verify': {
        this.expectBool(s.cond);
        if (s.message) {
          const mt = this.expr(s.message, prim('string'));
          if (!this.fits(mt, prim('string'))) this.mismatch(prim('string'), mt, s.message);
        }
        break;
      }
      case 'ExprStmt': {
        const it = this.expr(s.expr, null);
        // `fs::write_text(path, text);` on a line of its own throws away the failure it can
        // return, so the program carries on as if the write had worked. Failures in Ruu are
        // values and nothing throws, which makes this the only way a Ruu program fails
        // silently; say so even when --warn is off, because a beginner never turns it on.
        const info = it.k === 'named' ? this.instanceInfo.get(it.name) : null;
        if (info?.base === 'Result' && info.args[0]?.k === 'unit' && !this.isAssertionCall(s.expr)) {
          this.always.push({
            severity: 'warning', code: 'E0235',
            message: `this call returns ${ty.show(it)} and the value is thrown away, so a failure here would be silent; handle it with '?' or 'match', or discard it on purpose with 'let _ ='`,
            line: (s.expr.callee ?? s.expr).line ?? s.line ?? 0, col: (s.expr.callee ?? s.expr).col ?? s.col ?? 0,
            ...((s.expr.file ?? this.file) ? { file: s.expr.file ?? this.file } : {}),
          });
        }
        if (this.warnings) this.noEffect(s.expr);
        break;
      }
    }
    // A kind with no case here is not a no-op: everything inside it goes unchecked, and
    // the next node kind added to the parser would join it in silence. Fail loudly instead.
    if (!CHECKER_STMT_KINDS.has(s.type)) {
      const at = s.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${s.type}' statement at ${name}:${s.line ?? 0}:${s.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
  }

  // Rewrites `for x in <iter::Iter<T>> { body }` in place into the two statements
  //   let it = <iter>;
  //   loop { let n = (it.next)(); if core::is_none(n) { break; } let x = core::unwrap(n); body }
  // (a 'Splice' that block() flattens), so the checker, the interpreter and every backend only
  // see constructs they already have. The body stays a block of its own inside the loop, so it
  // can shadow the loop variable like an ordinary for. `continue` runs the loop again and so asks
  // for the next item; `break` and `return` act on the real enclosing loop and function.
  desugarIterFor(s) {
    const id = (this.iterForCount = (this.iterForCount ?? 0) + 1);
    const src = `fn f() { let __it${id} = 0; loop { let __n${id} = (__it${id}.next)(); if core::is_none(__n${id}) { break; } let ${s.name} = core::unwrap(__n${id}); } }`;
    const fn = parse(src).items[0];
    const relocate = (n) => {
      if (Array.isArray(n)) { n.forEach(relocate); return; }
      if (!n || typeof n !== 'object') return;
      if (typeof n.line === 'number') { n.line = s.line; n.col = s.col; }
      for (const k of Object.keys(n)) if (k !== 'line' && k !== 'col') relocate(n[k]);
    };
    relocate(fn.body);
    const [letIt, loop] = fn.body.stmts;
    letIt.init = s.iter;
    // The body is its own block, so it may redeclare the loop variable, as in an ordinary for.
    loop.body.stmts.push({ type: 'ExprStmt', line: s.line, col: s.col, expr: s.body });
    for (const k of Object.keys(s)) delete s[k];
    Object.assign(s, { type: 'Splice', line: letIt.line, col: letIt.col, stmts: [letIt, loop] });
  }

  loopBody(b) {
    this.ctx.loops++;
    this.block(b, null);
    this.ctx.loops--;
  }

  // ---- expressions ----
  expr(e, expected) {
    const t = this.exprInner(e, expected);
    if(this.ctx?.inContract&&this.containsJoin(t))this.err('E0800','contracts cannot observe or consume concurrency handles',e);
    if(this.ctx?.isAsync&&t?.k==='ref')this.err('E0800','references in async functions are not supported in this gate',e);
    e.ty = t;
    return t;
  }

  exprInner(e, exp) {
    const want = exp && exp.k === 'opt' ? exp.inner : exp;
    switch (e.type) {
      case 'IntLit': return this.intLiteral(e.value, want, e);
      case 'FloatLit': return want && ty.isFloat(want) ? want : prim('float64');
      case 'DecimalLit': return want && ty.isPrim(want, 'money') ? want : prim('decimal');
      case 'StringLit': return prim('string');
      case 'Interp': {
        // A hole takes any value `to_string` takes, and refuses a secret for the same
        // reason `to_string` does: interpolation is a way to read a value out as text.
        for (const part of e.parts) {
          if (part.kind !== 'expr') continue;
          const t = this.expr(part.expr, null);
          this.checkStringValue(t, part.expr);
        }
        return prim('string');
      }
      case 'BoolLit': return prim('bool');
      case 'NoneLit':
        if (exp && exp.k === 'opt') return exp;
        if (exp && exp.k === 'err') return ERR; // the expected type already failed; not a second error
        return this.err('E0202', "cannot infer the type of 'none' here", e);
      case 'Paren': return this.expr(e.expr, exp);
      case 'Path': return this.path(e, want);
      case 'StructLit': return this.structLit(e, want);
      case 'TupleLit': {
        if (!e.elems.length) return UNIT;
        // `want`, not `exp`: an optional tuple takes its elements' types from the tuple inside
        // the optional, the same way `let o: ?int64 = 1` takes the literal's type from the int.
        const want2 = want && want.k === 'tuple' && want.elems.length === e.elems.length ? want.elems : [];
        return ty.tuple(e.elems.map((x, i) => { const t = this.expr(x, want2[i] ?? null); this.copyGuard(x); return t; }));
      }
      case 'ArrayLit': return this.arrayLit(e, want);
      case 'Block': return this.block(e, exp);
      case 'UnsafeBlock': {
        this.ctx.unsafe++;
        try { return this.block(e.body, exp); } finally { this.ctx.unsafe--; }
      }
      case 'AtomicBlock': return this.block(e.body, exp);
      case 'If': return this.ifExpr(e, exp);
      case 'Match': return this.matchExpr(e, exp);
      case 'Unary': return this.unary(e, exp);
      case 'Binary': return this.binary(e, exp);
      case 'Cast': return this.cast(e);
      case 'Assign': return this.assign(e);
      case 'Borrow': {
        const root=this.placeRoot(e.operand);
        if(!e.directGlobalBorrow&&root?.kind==='var'&&this.lookup(root.name)?.global)this.err('E0703','explicit references to module vars cannot escape; pass the global place directly to a borrowing function',e);
        const t = this.expr(e.operand, exp && exp.k === 'ref' ? exp.inner : null);
        if (e.mut) this.requireMutablePlace(e.operand, 'borrow as mutable');
        return ty.ref(e.mut, t);
      }
      case 'Call': return this.call(e, exp);
      case 'Field': return this.field(e);
      case 'Index': return this.index(e);
      case 'Range': {
        const [lt, rt] = this.operands(e.lo, e.hi, null);
        if (lt.k !== 'err' && !ty.isInt(lt)) return this.err('E0201', `ranges need integer bounds, found ${ty.show(lt)}`, e);
        if (!this.fits(rt, lt)) this.mismatch(lt, rt, e.hi);
        return ty.rangeType(lt);
      }
      case 'Old':
        if (!this.ctx.inEnsure) this.err('E0305', "old() can only be used inside an 'ensure' clause", e);
        return this.expr(e.expr, null);
      case 'Closure': return this.closure(e, exp);
      case 'Await': {
        const t=this.expr(e.operand,null);
        if(!this.ctx?.isAsync)this.err('E0800','await requires an async function',e);
        if(t.name!=='FutureInt64')this.err('E0800','await requires an owned FutureInt64',e);
        return prim('int64');
      }
      case 'Try': return this.tryExpr(e);
      case 'OptionalField': return this.optionalField(e);
      case 'OptRecv': return e.inner;
    }
    // A kind with no case here is not a no-op: everything inside it goes unchecked, and
    // the next node kind added to the parser would join it in silence. Fail loudly instead.
    if (!CHECKER_EXPR_KINDS.has(e.type)) {
      const at = e.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the type checker does not handle a '${e.type}' expression at ${name}:${e.line ?? 0}:${e.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
    return this.unsupported(e.type, e);
  }

  // A closure: its parameter types come from the annotations or from the expected
  // function type, its return type from the annotation or from the body. Free names are
  // recorded on the node; the interpreter captures those bindings by reference, so a
  // `var` declared outside and mutated inside stays one value.
  closure(e, exp) {
    const want = exp && exp.k === 'fn' && exp.params.length === e.params.length ? exp : null;
    const params = e.params.map((p, i) => {
      if (p.ty) return this.resolveType(p.ty);
      if (want) return want.params[i];
      return this.err('E0410', `cannot infer the type of closure parameter '${p.name}'; annotate it`, e);
    });
    const retAnn = e.ret ? this.resolveType(e.ret) : null;
    const savedCtx = this.ctx;
    this.push();
    e.params.forEach((p, i) => this.declare(p.name, params[i], false, e));
    let ret;
    try {
      this.ctx = {
        ret: retAnn ?? (want ? want.ret : ERR), returns: [],
        loops: 0, inEnsure: false, unsafe: savedCtx.unsafe, inClosure: true,
      };
      if (e.ret) {
        const bt = this.block(e.body, retAnn);
        if (!this.fits(bt, retAnn)) this.mismatch(retAnn, bt, e.body);
        ret = retAnn;
      } else {
        ret = this.expr(e.body, want ? want.ret : null);
        // Explicit returns belong to this closure, not the enclosing function.
        // Combine every return with the body tail; never contributes no value.
        for (const returned of this.ctx.returns) ret = this.unify(ret, returned, e);
        if (want && ret.k === 'never') ret = want.ret;
      }
    } finally {
      this.pop();
      this.ctx = savedCtx;
    }
    // Free names, resolved against the scopes visible where the closure sits.
    const captures = [];
    const seen = new Set();
    const collect = (n, local) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach((x) => collect(x, local));
      if (n.type === 'Path' && n.segments.length === 1) {
        const name = n.segments[0];
        if (local.has(name) || seen.has(name)) return;
        const b = this.lookup(name);
        if (b&&!b.global) {
          seen.add(name);
          captures.push({ name, mut: b.mutable, shield: !!b.shield, ty: b.ty });
        }
        return;
      }
      if (n.type === 'Block') {
        const inner = new Set(local);
        for (const stmt of n.stmts) collect(stmt, inner);
        if (n.tail) collect(n.tail, inner);
        return;
      }
      if (n.type === 'Let') {
        if (n.init) collect(n.init, local);
        const bindPattern = p => {
          if (p.type === 'BindingPattern') local.add(p.name);
          for (const child of p.elems ?? []) bindPattern(child);
        };
        if (n.pattern) bindPattern(n.pattern); else local.add(n.name);
        return;
      }
      if (n.type === 'For') {
        collect(n.iter, local);
        const inner = new Set(local);
        inner.add(n.name);
        collect(n.body, inner);
        return;
      }
      if (n.type === 'Closure') {
        // A nested closure's free names are ours too, unless it binds them itself.
        const inner = new Set(local);
        for (const p of n.params) inner.add(p.name);
        collect(n.body, inner);
        return;
      }
      if (n.type === 'Match') {
        collect(n.scrutinee, local);
        for (const arm of n.arms) {
          const inner = new Set(local);
          const bindPattern = p => {
            if (p.type === 'BindingPattern') inner.add(p.name);
            for (const child of p.elems ?? []) bindPattern(child);
            for (const child of p.alts ?? []) bindPattern(child);
          };
          bindPattern(arm.pattern);
          if (arm.guard) collect(arm.guard, inner);
          collect(arm.body, inner);
        }
        return;
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs' || k === 'captures' || k === 'instance' || k === 'method') continue;
        if (v && typeof v === 'object') collect(v, local);
      }
    };
    collect(e.body, new Set(e.params.map((p) => p.name)));
    // A move closure OWNS a copy of each capture (docs/REFERENCE.md: `move` copies at the moment the
    // closure is made), so a handle it captures is a copy of that handle: the same lock, the same
    // queue, the same cell. Calling the closure twice is two uses of one handle, which is what a
    // handle is for, so a move closure may capture one. A reusable closure shares the capture cell
    // instead, and a handle reached through a shared cell can be consumed by one call and then used
    // by the next, so it stays refused. A join handle is refused in both: a copy of a join handle is
    // a second join of the same worker.
    for (const c of captures) {
      if (e.isMove) {
        if (this.containsJoinHandle(c.ty)) this.err('E0800', `a move closure cannot capture '${c.name}': a copy of a join handle is a second join of the same worker; join it where it was spawned`, e);
      } else if (this.containsJoin(c.ty)) {
        this.err('E0800', 'a reusable closure cannot capture a concurrency handle: a handle can be consumed by one call and used by the next, and a closure that is called more than once cannot promise it will not; make it a move closure', e);
      }
    }
    e.captures = captures;
    e.params.forEach((p, i) => { p.tyResolved = params[i]; });
    return ty.fnType(params, ret);
  }

  // `expr?` unwraps an optional and returns `none` from the enclosing function when it
  // is empty, so the function's own return type has to be an optional it can produce.
  tryExpr(e) {
    const t = this.expr(e.operand, null);
    if (t.k === 'err') return ERR;
    const base = t.k === 'named' ? (this.instanceInfo.get(t.name)?.base ?? t.name) : null;
    if (base === 'Result') return this.tryResult(e, t);
    if (t.k !== 'opt') {
      if (e.trap) return this.err('E0500', `core::unwrap needs an optional value, found ${ty.show(t)}`, e);
      return this.err('E0500', `'?' needs an optional value, found ${ty.show(t)}`, e);
    }
    if (e.trap) return t.inner;
    const ret = this.ctx.ret;
    if (ret.k !== 'opt') {
      if (ret.k !== 'err' && ret.k !== 'never') {
        // The rule alone does not help: the reader has an optional in hand and needs its value
        // now. Name what to type, the way the Result case names '-> Result<()>'.
        this.err('E0501', `'?' needs the enclosing function to return an optional, but it returns ${ty.show(ret)}; to read the optional here, use '?? <fallback>' or a 'match'`, e);
      }
      return t.inner;
    }
    // Only none propagates; the unwrapped payload need not match the return payload.
    return t.inner;
  }

  // `expr?` on a Result: an Err leaves the enclosing function with that same Err, an Ok
  // yields its payload. The enclosing function has to return a Result.
  tryResult(e, t) {
    const ret = this.ctx.ret;
    const retBase = ret.k === 'named' ? (this.instanceInfo.get(ret.name)?.base ?? ret.name) : null;
    const ok = this.enums.get(t.name)?.variants.get('Ok');
    const payload = ok && ok.length === 1 ? ok[0] : ERR;
    if (retBase !== 'Result') {
      if (ret.k !== 'err' && ret.k !== 'never') {
        this.err('E0501', `'?' on a Result needs the enclosing function to return a Result, but it returns ${ty.show(ret)}${this.ctx.fnName === 'main' && ret.k === 'unit' ? "; declare it as 'fn main() -> Result<()>' to use '?' in main" : ''}`, e);
      }
      return payload;
    }
    // Only the Err crosses the boundary, so check its fields rather than Ok's.
    const fromErr = this.enums.get(t.name)?.variants.get('Err');
    const toErr = this.enums.get(ret.name)?.variants.get('Err');
    if (!fromErr || !toErr || fromErr.length !== toErr.length ||
        fromErr.some((ft, i) => !this.fits(ft, toErr[i]))) this.mismatch(ret, t, e);
    return payload;
  }

  // `expr?.field`: the field of the value inside an optional, or none. A receiver that is
  // not optional has nothing to short-circuit, so `?.` reads the field plainly and the
  // result keeps its own type.
  //
  // The result is `?F` for a field of type `F`, and stays `?F` (never `??F`) when the field is
  // itself optional: at run time `none` is one value, so the two cannot be told apart and the
  // type does not pretend they can. When the `?` came only from the short circuit (the field
  // is not itself optional), the node is marked `chainWrapped`: an ordinary `.field` or
  // `.method()` written right after it belongs to the same chain, see `continueChain`.
  optionalField(e) {
    const t = this.expr(e.object, null);
    return this.optionalFieldOn(e, t);
  }

  optionalFieldOn(e, t) {
    if (t.k === 'err') return ERR;
    if (t.k !== 'opt') return this.fieldOn(t, e.name, e);
    const ft = this.fieldOn(t.inner, e.name, e);
    if (ft.k === 'err') return ERR;
    if (ft.k === 'opt') return ft;
    e.chainWrapped = true;
    return ty.opt(ft);
  }

  // A `.field` or `.method(...)` whose receiver is a `chainWrapped` optional continues the
  // optional chain: `a?.b.c` is `a?.b?.c`, so `none` anywhere in front skips everything after
  // it, arguments included, and the whole chain is one `?T`. The receiver is checked once and
  // evaluated once. A parenthesised receiver ends the chain, and so does an optional that the
  // field itself declared (`a?.m.x` with `m: ?M` needs the explicit `?.`).
  continueChain(object, t) {
    return t.k === 'opt' && object.chainWrapped === true;
  }

  // `expr?.method(args)`: the receiver is checked once. When it is optional the call runs on
  // the value inside and the result is optional too; `none` skips the call, and the
  // arguments, entirely. A receiver that is not optional is called plainly. The callee is
  // rewritten into an ordinary method call on an `OptRecv` node standing for the inner value.
  optionalCall(e, known = null) {
    const c = e.callee;
    const t = known ?? this.expr(c.object, null);
    if (t.k === 'err') { e.args.forEach((a) => this.expr(a, null)); return ERR; }
    const isOpt = t.k === 'opt';
    const recv = { type: 'OptRecv', origin: c.object, inner: isOpt ? t.inner : t, line: c.object.line, col: c.object.col, file: c.object.file };
    e.callee = { type: 'Field', object: recv, name: c.name, line: c.line, col: c.col, file: c.file };
    e.optional = true;
    const r = this.methodCall(e);
    if (r.k === 'err' || !isOpt || r.k === 'opt' || r.k === 'unit' || r.k === 'never') return r;
    e.chainWrapped = true;
    return ty.opt(r);
  }

  intLiteral(v, want, n) {
    let t = want && ty.isInt(want) ? want : prim('int32');
    if (want && ty.isFloat(want)) {
      return this.err('E0200', `integer literal used as ${ty.show(want)}; write ${v}.0`, n);
    }
    const [lo, hi] = ty.intRange(t);
    if (v < lo || v > hi) this.err('E0210', `literal ${v} does not fit in ${ty.show(t)} (${lo}..${hi})`, n);
    return t;
  }

  path(e, exp = null) {
    const segs = e.segments;
    if (segs.length === 1) {
      const name = segs[0];
      const local = this.lookup(name);
      if (local) return local.ty;
      if (this.consts.has(name)) return this.consts.get(name);
      const f = this.fns.get(name);
      if (f && this.externC?.has(name) && !this.ctx.unsafe) this.err('E0310', `'${name}' is a foreign C function and may only be used inside an 'unsafe' block`, e);
      if (f) {
        if(f.node?.extern && !e.directExternCall)return this.err('E0901', 'extern JS functions must be called directly, not used as values', e);
        if(f.node?.isAsync&&name==='main')return this.err('E0800','async main is an entry point and cannot be called',e);
        if(f.node?.isAsync&&!e.directExternCall)return this.err('E0800','async functions must be called directly in this gate',e);
        return ty.fnType(f.params.map((p) => p.ty), f.node?.isAsync?ty.named('struct','FutureInt64'):f.ret);
      }
      // A name that is not found and has no near neighbour leaves a fact and no action. Name the
      // three things a reader can do: define it, import what provides it, or fix the spelling.
      const near = this.didYouMean(name);
      return this.err('E0100', `unknown name '${name}'${near || "; define it with `fn " + name + "(...)`, import the module that provides it, or check the spelling"}`, e);
    }
    if (segs.length >= 2) {
      const key = segs.join('::');
      const renamed = RENAMED_STD[key];
      if (renamed) return this.err('E0100', `'${key}' was renamed to '${renamed.to}': ${renamed.why}`, e);
      const sig = STD[key];
      if (sig) return this.stdSignature(key, sig);
      if (segs[0] === 'crypto') return this.err('E0100', `unknown standard library function '${segs.join('::')}'`, e);
      const near = Object.keys(STD).filter((k) => k.startsWith(segs[0] + '::')).map((k) => k.slice(segs[0].length + 2))
        .filter((n) => nameNear(n, segs[1]))
        .sort((a, b) => lcsLength(b, segs[1]) - lcsLength(a, segs[1]) || editDistance(a, segs[1]) - editDistance(b, segs[1]) || a.localeCompare(b));
      if (segs.length === 2 && near.length) {
        return this.err('E0100', `unknown name '${key}'; did you mean ${near.slice(0, 3).map((n) => `'${segs[0]}::${n}'`).join(', ')}?`, e);
      }
      // Only when the first segment is not a type in scope: `E::C` is a variant of an enum, not
      // a module, and its own suggestion comes further down. A one-letter member is not a typo
      // signal either - every short name in every module is one edit away.
      if (segs.length === 2 && segs[1].length >= 3 && !this.structs.has(this.typeName(segs[0])) && !this.enums.has(this.typeName(segs[0])) && !this.genericTypes.has(this.typeName(segs[0])) && !this.aliases.has(this.typeName(segs[0])) && !this.traits.has(this.typeName(segs[0]))) {
        // The module may be the mistake rather than the name inside it: a beginner writes
        // `thread::spawn` and the thread functions live in `concurrent`. Only asked once the
        // named module has nothing close, so a typo inside a real module still gets that
        // module's own answer first, and the answer names the whole path.
        const everywhere = [...Object.keys(STD), ...CONCURRENT_NAMES.map((n) => `concurrent::${n}`)];
        const elsewhere = everywhere
          .filter((k) => !k.startsWith(segs[0] + '::'))
          .map((k) => ({ k, member: k.slice(k.indexOf('::') + 2) }))
          .filter(({ member }) => nameNear(member, segs[1]))
          .sort((a, b) => lcsLength(b.member, segs[1]) - lcsLength(a.member, segs[1]) || editDistance(a.member, segs[1]) - editDistance(b.member, segs[1]) || a.k.localeCompare(b.k));
        if (elsewhere.length) {
          return this.err('E0100', `unknown name '${key}'; did you mean ${elsewhere.slice(0, 3).map(({ k }) => `'${k}'`).join(', ')}?`, e);
        }
      }
    }
    if (segs.length === 2) {
      const tn = this.typeName(segs[0]);
      const gen = this.genericTypes.get(tn);
      if (gen) {
        const v = gen.type === 'Enum' ? gen.variants.find((x) => x.name === segs[1]) : null;
        if (!v) return this.err('E0100', `type '${tn}' has no variant '${segs[1]}'${this.didYouMeanVariant(tn, segs[1])}`, e);
        if (v.fields.length) return this.err('E0217', `variant '${segs[1]}' carries data; call it like a function`, e);
        const info = exp && exp.k === 'named' ? this.instanceInfo.get(exp.name) : null;
        if (!info || info.base !== tn) return this.err('E0231', `cannot infer the type arguments of '${tn}' for '${segs[1]}'; annotate the type`, e);
        e.resolvedSegs = [exp.name, segs[1]];
        return exp;
      }
      const fields = this.enums.get(tn)?.variants.get(segs[1]);
      if (fields) {
        e.resolvedSegs = [tn, segs[1]];
        const en = ty.named('enum', tn);
        return fields.length ? ty.fnType(fields, en) : en;
      }
      const ac = this.assocConsts.get(tn)?.get(segs[1]);
      if (ac) {
        if (!ac.node.pub && !this.sameModule(ac.node, e)) return this.memberPrivate(`constant '${segs[1]}'`, tn, e);
        // THE REFERENCE IS THE DECLARED LITERAL. Replaced here, so every backend reads a value and
        // none of them has to know that associated constants exist - the same place and the same
        // trick a field default uses.
        const v = defaultCopy(ac.node.value);
        for (const k of Object.keys(e)) if (k !== 'type') delete e[k];
        Object.assign(e, v);
        // Typed against the DECLARED type, so `const N: int64 = 3` reads as int64 and `= none`
        // reads as the optional the declaration named.
        return this.expr(e, ac.ty);
      }
      const m = this.methods.get(tn)?.get(segs[1]);
      if (m) {
        if (!this.memberVisible(m.node, e)) return this.memberPrivate(`associated function '${segs[1]}'`, tn, e);
        e.resolvedSegs = [tn, segs[1]];
        return ty.fnType(m.params.map((p) => p.ty), m.ret);
      }
      if (this.enums.has(tn)) return this.err('E0100', `enum '${tn}' has no variant or function '${segs[1]}'${this.didYouMeanVariant(tn, segs[1])}`, e);
      if (this.structs.has(tn)) return this.err('E0100', `type '${tn}' has no associated function '${segs[1]}'${this.didYouMeanMethod(tn, segs[1])}`, e);
    }
    return this.err('E0100', `unknown name '${segs.join('::')}'`, e);
  }

  structLit(e, exp = null) {
    if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(e.path?.join('::')))return this.err('E0800','concurrency handles are opaque and cannot be constructed',e);
    if (e.path.length === 1 && this.genericTypes.has(this.typeName(e.path[0]))) return this.genericStructLit(e, exp);
    const sname = this.typeName(e.path[0]);
    if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(sname))return this.err('E0800','concurrency handles are opaque and cannot be constructed',e);
    if (e.path.length === 1 && ['Map', 'StrMap', 'StrSet'].includes(sname)) return this.err('E0801', `${sname} is a library collection and cannot be built with a struct literal; use collections::${sname === 'Map' ? 'map_new' : sname === 'StrMap' ? 'smap_new' : 'set_new'}()`, e);
    if (e.path.length !== 1 || !this.structs.has(sname)) {
      return this.err('E0101', `unknown struct '${e.path.join('::')}'${this.didYouMeanType(sname)}`, e);
    }
    e.resolved = sname;
    const info = this.structs.get(sname);
    // A field with a declared default may be omitted from the literal. The omitted fields are
    // filled in here, once, so that every backend sees one complete literal and none of them
    // has to know that defaults exist. Named fields keep their source order and their own
    // expressions: only a field the literal does not name is filled.
    if (info.defaults && info.defaults.size) {
      for (const [name, decl] of info.defaults) {
        if (!e.fields.some((f) => f.name === name)) e.fields.push({ name, value: defaultCopy(decl), fromDefault: true });
      }
    }
    const seen = new Set();
    for (const f of e.fields) {
      if (!info.fields.has(f.name)) { this.err('E0208', `struct '${e.path[0]}' has no field '${f.name}'${this.didYouMeanField(sname, f.name)}`, e); this.expr(f.value, null); continue; }
      // A filled default is the declaration's own value, not the literal naming a private field,
      // so it is not a visibility question: the module that may not write the field is not the
      // one that chose its value.
      if (!f.fromDefault && info.pubFields && !info.pubFields.has(f.name) && !this.sameModule(info.node, e)) { seen.add(f.name); this.memberPrivate(`field '${f.name}'`, sname, e); this.expr(f.value, null); continue; }
      if (seen.has(f.name)) this.err('E0102', `field '${f.name}' given twice`, e);
      seen.add(f.name);
      const want = info.fields.get(f.name);
      const t = this.expr(f.value, want);
      this.copyGuard(f.value);
      this.borrowEscape(f.value, `stored in a field of '${sname}'`);
      if (!this.fits(t, want)) this.mismatch(want, t, f.value);
    }
    const missing = [...info.fields.keys()].filter((k) => !seen.has(k));
    if (missing.length) this.err('E0215', `missing field(s) in '${sname}': ${missing.join(', ')}`, e);
    return ty.named('struct', sname);
  }

  arrayLit(e, exp) {
    const want = exp && exp.k === 'array' ? exp.elem : null;
    if (!e.elems.length) {
      if (want) return ty.array(want, 0n);
      return this.err('E0202', 'cannot infer the element type of an empty array', e);
    }
    const first = this.expr(e.elems[0], want);
    this.copyGuard(e.elems[0]);
    for (const x of e.elems.slice(1)) {
      const t = this.expr(x, first);
      this.copyGuard(x);
      if (!this.fits(t, first)) this.mismatch(first, t, x);
    }
    return ty.array(first, BigInt(e.elems.length));
  }

  unify(a, b, n) {
    if (a.k === 'never') return b;
    if (b.k === 'never') return a;
    if (ty.assignable(b, a)) return a;
    if (ty.assignable(a, b)) return b;
    this.err('E0200', `branches have different types: ${ty.show(a)} and ${ty.show(b)}`, n);
    return ERR;
  }

  // E0236: a condition the source already fixes. Three shapes and no more - a bool literal, a bare
  // name whose innermost binding is an immutable `let` initialised with a bool literal, and a
  // comparison of two literals of the same type. Anything wider (a call, arithmetic, a mutable
  // binding, a parameter) is left alone on purpose: a warning that fires on working code costs more
  // than the silence it replaces.
  constCond(n) {
    const lit = (x) => (x && x.type === 'BoolLit' ? x.value : undefined);
    const b = lit(n);
    if (b !== undefined) return b;
    if (n && n.type === 'Path' && n.segments && n.segments.length === 1) {
      const bind = this.lookup(n.segments[0]);
      const d = bind && bind.node;
      if (bind && bind.mutable === false && d && d.type === 'Let' && d.init) {
        const v = lit(d.init);
        if (v !== undefined) return v;
      }
      return undefined;
    }
    if (n && n.type === 'Binary' && (n.op === '==' || n.op === '!=') && n.left && n.right) {
      const L = n.left, R = n.right;
      const SAME = L.type === R.type && ['IntLit', 'FloatLit', 'DecimalLit', 'StringLit', 'BoolLit'].includes(L.type);
      if (SAME && L.value !== undefined && R.value !== undefined) {
        const eq = String(L.value) === String(R.value);
        return n.op === '==' ? eq : !eq;
      }
    }
    return undefined;
  }

  // Only the FALSE form warns. A constant-true condition is an idiom, not a mistake: `while true {
  // ... break ... }` is how a loop with its exit inside it is written, and there are 52 of them in
  // this repository's own code, 28 in the standard library alone - a warning there would fire on
  // every program that imports channel.ruu. The dead body is the defect; the live one is the design.
  warnConstCond(n, what) {
    if (!this.warnings) return;
    if (this.constCond(n) !== false) return;
    this.quiet.push({
      severity: 'warning', code: 'E0236',
      message: `this ${what} condition is always false, so the body never runs; if that is deliberate, say why in a comment or delete the branch`,
      line: n.line ?? 0, col: n.col ?? 0, ...((n.file ?? this.file) ? { file: n.file ?? this.file } : {}),
    });
  }

  ifExpr(e, exp) {
    this.expectBool(e.cond);
    this.warnConstCond(e.cond, 'if');
    const a = this.block(e.then, exp);
    if (!e.otherwise) {
      // A branch that produces a value needs an else to produce the other one. Without the
      // context saying so, this used to surface as "cannot infer a type ... from ()" at the
      // binding, which points at the wrong thing.
      if ((!exp || exp.k !== 'unit') && a.k !== 'unit' && a.k !== 'never' && a.k !== 'err') {
        return this.err('E0205', "'if' without 'else' has no value; add an 'else' branch, or make the branch a statement", e);
      }
      return UNIT;
    }
    const b = e.otherwise.type === 'If' ? this.expr(e.otherwise, exp) : this.block(e.otherwise, exp);
    return this.unify(a, b, e);
  }

  // Types the operand that is not a bare literal first, so the literal can adopt its type.
  operands(l, r, exp) {
    if (isLiteralish(l) && !isLiteralish(r)) {
      const rt = this.expr(r, exp);
      const lt = this.expr(l, rt);
      return [lt, rt];
    }
    const lt = this.expr(l, exp);
    const rt = this.expr(r, lt);
    return [lt, rt];
  }

  // A decimal literal next to money stays a plain decimal: money * 3d scales the amount,
  // it is not money * money.
  mulOperands(l, r, exp) {
    const decLit = (x) => x.type === 'DecimalLit';
    if (decLit(r) && !isLiteralish(l)) {
      const lt = this.expr(l, exp);
      return [lt, this.expr(r, ty.isPrim(lt, 'money') ? prim('decimal') : lt)];
    }
    if (decLit(l) && !isLiteralish(r)) {
      const rt = this.expr(r, exp);
      return [this.expr(l, ty.isPrim(rt, 'money') ? prim('decimal') : rt), rt];
    }
    return this.operands(l, r, exp);
  }

  unary(e, exp) {
    if (e.op === '-' && e.operand.type === 'IntLit') {
      const want = exp && exp.k === 'opt' ? exp.inner : exp;
      const t = want && ty.isInt(want) ? want : prim('int32');
      if (!ty.isSigned(t)) return this.err('E0201', `cannot negate a literal of unsigned type ${ty.show(t)}`, e);
      const [lo, hi] = ty.intRange(t);
      const v = -e.operand.value;
      if (v < lo || v > hi) this.err('E0210', `literal ${v} does not fit in ${ty.show(t)}`, e);
      e.operand.ty = t;
      return t;
    }
    const t = this.expr(e.operand, e.op === '*' ? null : exp);
    if (t.k === 'err') return ERR;
    switch (e.op) {
      case '-':
        if ((ty.isInt(t) && ty.isSigned(t)) || ty.isFloat(t) || ty.isPrim(t, 'decimal') || ty.isPrim(t, 'money')) return t;
        return this.err('E0201', `cannot negate ${ty.show(t)}`, e);
      case '!':
        if (ty.isPrim(t, 'bool')) return t;
        return this.err('E0201', `'!' needs bool, found ${ty.show(t)}`, e);
      case '~':
        if (ty.isInt(t)) return t;
        return this.err('E0201', `'~' needs an integer, found ${ty.show(t)}`, e);
      case '*':
        if (t.k === 'ref') return t.inner;
        return this.err('E0201', `cannot dereference ${ty.show(t)}`, e);
    }
    return ERR;
  }

  binary(e, exp) {
    const op = e.op;
    if (op === '&&' || op === '||') {
      this.expectBool(e.left);
      this.expectBool(e.right);
      return prim('bool');
    }
    if (op === '??') {
      const lt = this.expr(e.left, null);
      if (lt.k === 'err') return ERR;
      if (lt.k !== 'opt') return this.err('E0201', `'??' needs an optional on the left, found ${ty.show(lt)}`, e);
      const rt = this.expr(e.right, lt.inner);
      if (!this.fits(rt, lt.inner)) this.mismatch(lt.inner, rt, e.right);
      return lt.inner;
    }
    const isCmp = COMPARE.has(op) || op === '==' || op === '!=';
    let lt, rt;
    if (op === '<<' || op === '>>') {
      // The shift amount never decides the result type, so `1 << n` follows the context.
      lt = this.expr(e.left, exp);
      rt = this.expr(e.right, null);
    } else if (op === '*') [lt, rt] = this.mulOperands(e.left, e.right, exp);
    else [lt, rt] = this.operands(e.left, e.right, isCmp ? null : exp);
    return this.binResult(op, lt, rt, e);
  }

  binResult(op, lt, rt, n) {
    if (lt.k === 'err' || rt.k === 'err') return COMPARE.has(op) || op === '==' || op === '!=' ? prim('bool') : ERR;
    // A USER OPERATOR. `a + b` where both sides are the same struct that impls Add is `a.add(b)`, and
    // the node is rewritten into that call here so no backend learns that operators can be
    // overloaded - the precedent named arguments set, where NamedArg becomes a positional argument
    // and the four backends never hear of names. The impl is consulted through the registry that
    // already existed for trait bounds; nothing about impl parsing or method dispatch is new.
    const opTrait = OP_TRAITS[op];
    if (opTrait && lt && lt.k === 'named' && lt.kind === 'struct' && ty.equal(lt, rt) && this.implements(lt, opTrait.trait)) {
      const call = {
        type: 'Call', line: n.line, col: n.col, file: n.file,
        callee: { type: 'Field', object: n.left, name: opTrait.method, line: n.line, col: n.col, file: n.file },
        args: [n.right],
      };
      const t = this.expr(call, null);
      for (const k of Object.keys(n)) delete n[k];
      Object.assign(n, call);
      return t;
    }
    // string against a number is the first mistake a beginner makes with operators, and the old
    // sentence named the two types without naming either way out. Both conversions are named.
    const convert = () => {
      const l = ty.show(lt), r = ty.show(rt);
      if (l === 'string' && r !== 'string') return '; convert the number with `to_string(x)` to join text, or parse the text with `string::parse_int(s)` to do arithmetic';
      if (r === 'string' && l !== 'string') return '; convert the number with `to_string(x)` to join text, or parse the text with `string::parse_int(s)` to do arithmetic';
      return '';
    };
    const bad = (hint = '') => this.err('E0201', `operator '${op}' cannot be applied to ${ty.show(lt)} and ${ty.show(rt)}${hint || convert()}`, n);

    if (op === '==' || op === '!=') {
      if (!ty.equal(lt, rt)) return bad(' (convert one side with `as`)'), prim('bool');
      if (this.isOpaque(lt) || this.isOpaque(rt)) {
        this.err('E0301', "a trait object cannot be compared with '==': the type behind it is chosen where the value is built, so this cannot tell whether it holds a secret. Compare a trait method's result, or the fields you mean", n);
      } else if (this.containsSecret(lt)) {
        this.err('E0301', "values containing a 'secret' cannot be compared with '=='; use crypto::secret_eq", n);
      } else if (lt.k === 'fn') this.err('E0201', 'functions cannot be compared', n);
      // A USER `==`. A type that implements Eq answers for itself: the node is rewritten into that
      // call - `a == b` becomes `a.eq(b)` - the way `a + b` becomes `a.add(b)`, so no backend learns
      // that equality can be overloaded. `!=` is THE NEGATION OF THE SAME CALL and never a second
      // method: a type cannot be given two ways to disagree with itself, so the `!` is written here.
      //
      // `fn eq(self, o: Self) -> bool` MUST ANSWER FOR EVERY PAIR of values of the type. A `==` that
      // can trap is unusable in a match arm, and a match arm is half of why this exists. A type that
      // implements Eq is also ASSERTING ITS EQUALITY IS AN EQUIVALENCE RELATION - reflexive,
      // symmetric, transitive - and a collection that keys on equality (Map) is entitled to assume
      // so. That cannot be checked while compiling, so it is a contract the type author takes on; it
      // is written here because the assumption is real whether or not it is written down.
      //
      // Structural comparison is the fall-through when no impl exists, so nothing that compiled
      // before this changes meaning: only a type that declares the impl is consulted.
      if (lt.k === 'named' && this.implements(lt, 'Eq')) {
        const call = {
          type: 'Call', line: n.line, col: n.col, file: n.file,
          callee: { type: 'Field', object: n.left, name: 'eq', line: n.line, col: n.col, file: n.file },
          args: [n.right],
        };
        const node = op === '!=' ? { type: 'Unary', op: '!', operand: call, line: n.line, col: n.col, file: n.file } : call;
        const t = this.expr(node, null);
        for (const k of Object.keys(n)) delete n[k];
        Object.assign(n, node);
        return prim('bool');
      }
      return prim('bool');
    }
    if (COMPARE.has(op)) {
      const orderable = ty.isInt(lt) || ty.isFloat(lt) || ['decimal', 'money', 'timestamp', 'string'].some((p) => ty.isPrim(lt, p));
      if (!orderable || !ty.equal(lt, rt)) bad(ty.equal(lt, rt) ? '' : ' (convert one side with `as`)');
      return prim('bool');
    }
    if (op === '<<' || op === '>>') {
      if (!ty.isInt(lt) || !ty.isInt(rt)) return bad();
      return lt;
    }
    if (BITWISE.has(op)) {
      if (!ty.isInt(lt) || !ty.equal(lt, rt)) return bad();
      return lt;
    }
    // + - * / %
    if (ty.isInt(lt) || ty.isFloat(lt)) {
      if (!ty.equal(lt, rt)) return bad(' (there are no implicit numeric conversions; use `as`)');
      if (op === '%' && ty.isFloat(lt)) return bad();
      return lt;
    }
    const isDec = ty.isPrim(lt, 'decimal'), isMoney = ty.isPrim(lt, 'money');
    const noRound = () => this.err('E0211', `'${op}' on ${ty.show(lt)} needs an explicit rounding rule; use div_round(a, b, scale, mode)`, n);
    if (isDec && ty.isPrim(rt, 'decimal')) {
      if (op === '/') return noRound();
      if (op === '%') return bad();
      return lt;
    }
    if (isMoney) {
      if ((op === '+' || op === '-') && ty.isPrim(rt, 'money')) return lt;
      if (op === '*' && ty.isPrim(rt, 'decimal')) return lt;
      if (op === '/' && (ty.isPrim(rt, 'decimal') || ty.isPrim(rt, 'money'))) return noRound();
      return bad(' (money may be added to money or scaled by a decimal)');
    }
    if (ty.isPrim(lt, 'decimal') && ty.isPrim(rt, 'money') && op === '*') return rt;
    if (ty.isPrim(lt, 'string') && ty.isPrim(rt, 'string') && op === '+') return lt;
    return bad();
  }

  cast(e) {
    const to = this.resolveType(e.ty);
    const from = this.expr(e.expr, isLiteralish(e.expr) && ty.isInt(to) ? to : null);
    if (from.k === 'err' || to.k === 'err' || ty.equal(from, to)) return to;
    if (ty.isPrim(from, 'secret') || ty.isPrim(to, 'secret')) {
      return this.err('E0303', "'secret' values cannot be converted with 'as'", e), to;
    }
    const num = (t) => ty.isInt(t) || ty.isFloat(t);
    const ok =
      (num(from) && num(to)) ||
      (ty.isInt(from) && ty.isPrim(to, 'decimal')) ||
      (ty.isPrim(from, 'decimal') && (ty.isInt(to) || ty.isFloat(to) || ty.isPrim(to, 'money'))) ||
      (ty.isPrim(from, 'money') && ty.isPrim(to, 'decimal')) ||
      (ty.isPrim(from, 'timestamp') && ty.isPrim(to, 'int64')) ||
      (ty.isPrim(from, 'int64') && ty.isPrim(to, 'timestamp'));
    if (!ok) {
      const why = ty.isFloat(from) && ty.isPrim(to, 'decimal') ? ' (a float cannot become an exact decimal)' : '';
      this.err('E0207', `cannot convert ${ty.show(from)} to ${ty.show(to)}${why}`, e);
    }
    return to;
  }

  // The variable a place expression ultimately lives in, or null if it is not a place.
  placeRoot(e) {
    switch (e.type) {
      case 'Path': return e.segments.length === 1 ? { kind: 'var', name: e.segments[0] } : null;
      case 'Paren': return this.placeRoot(e.expr);
      case 'OptRecv': return this.placeRoot(e.origin);
      // A PLACE WHOSE PATH CROSSED A REFERENCE IS A REFERENCE PLACE. Collapsing r.x or r[i] to the
      // binding r drops the fact that the path went through a &T, so the check below asked whether
      // `var r = &s` was mutable - which it is, because `var` describes the BINDING - and a write
      // through a shared borrow was accepted. docs/SPEC.md says a &T cannot be mutated through, and
      // `*r = ...` was refused while `r.x = ...` was not, inside one function for one binding.
      case 'Field': case 'Index': {
        const objTy = e.object.ty;
        if (objTy && objTy.k === 'ref') return { kind: 'refpath', ref: objTy };
        return this.placeRoot(e.object);
      }
      case 'Unary':
        return e.op === '*' ? { kind: 'deref', ref: e.operand.ty } : null;
    }
    return null;
  }

  requireMutablePlace(e, what) {
    const root = this.placeRoot(e);
    if (!root) return this.err('E0304', `cannot ${what}: not an assignable place`, e);
    if (root.kind === 'deref' || root.kind === 'refpath') {
      if (root.ref && root.ref.k === 'ref' && !root.ref.mut) this.err('E0300', `cannot ${what} through a shared reference`, e);
      return;
    }
    const local = this.lookup(root.name);
    if (!local) {
      if (this.consts.has(root.name)) this.err('E0300', `cannot ${what}: '${root.name}' is a constant`, e);
      return;
    }
    if (!local.mutable && !(local.ty.k === 'ref' && local.ty.mut)) {
      this.err('E0300', `cannot ${what}: '${root.name}' is not mutable (declare it with 'var')`, e);
    }
  }

  assign(e) {
    const tt = this.expr(e.target, null);
    this.requireMutablePlace(e.target, 'assign');
    const vt = this.expr(e.value, tt);
    if (e.op === '=') this.copyGuard(e.value);
    if (e.target.type === 'Field' || e.target.type === 'Index') this.borrowEscape(e.value, 'stored in a field or an element');
    if (e.op === '=') {
      if (!this.fits(vt, tt)) this.mismatch(tt, vt, e.value);
    } else {
      const res = this.binResult(e.op.slice(0, -1), tt, vt, e);
      if (!this.fits(res, tt)) this.mismatch(tt, res, e);
    }
    return UNIT;
  }

  concurrentCall(e) {
    const name=e.callee.segments.join('::');
    if(this.ctx?.inContract)this.err('E0800','concurrency operations are not allowed in contracts',e);
    const integer=prim('int64'), handle=ty.named('struct','JoinInt64');
    const sender=ty.named('struct','SenderInt64'),receiver=ty.named('struct','ReceiverInt64');
    const atomic=ty.named('struct','AtomicInt64'),mutex=ty.named('struct','MutexInt64');
    if(this.ctx?.isAsync&&!['concurrent::sleep_int64','concurrent::start_int64','concurrent::task_result','concurrent::cancel_task'].includes(name))this.err('E0800','blocking concurrency operations cannot run inside async functions in this gate',e);
    if(name==='concurrent::mutex_try_update'){
      const ret=this.builtin(e,[ty.ref(false,mutex),ty.fnType([integer],integer)],ty.opt(integer));
      const fn=e.args[1],sig=fn?.type==='Path'&&fn.segments.length===1&&!this.lookup(fn.segments[0])?this.fns.get(fn.segments[0]):null;
      if(!sig||sig.node?.extern)this.err('E0800','mutex_try_update requires a top-level fn(int64) -> int64',fn??e);
      e.concurrentWorker=sig?.node?.name??null;return ret;
    }
    if(name==='concurrent::mutex_update'){
      const ret=this.builtin(e,[ty.ref(false,mutex),ty.fnType([integer],integer)],integer);
      const fn=e.args[1],sig=fn?.type==='Path'&&fn.segments.length===1&&!this.lookup(fn.segments[0])?this.fns.get(fn.segments[0]):null;
      if(!sig||sig.node?.extern)this.err('E0800','mutex_update requires a top-level fn(int64) -> int64',fn??e);
      e.concurrentWorker=sig?.node?.name??null;return ret;
    }
    const task=ty.named('struct','TaskInt64'),future=ty.named('struct','FutureInt64');
    if(['concurrent::start_int64','concurrent::task_result','concurrent::cancel_task'].includes(name)&&!this.ctx?.isAsync)this.err('E0800','async task operations require an async function',e);
    const str=prim('string'),byt=prim('bytes');
    const mk=(tag,pay)=>{const S=ty.named('struct','Sender'+tag),R=ty.named('struct','Receiver'+tag);const l=tag.toLowerCase();return {['channel_'+l]:[[integer],ty.tuple([S,R])],['send_'+l]:[[ty.ref(false,S),pay],UNIT],['recv_'+l]:[[ty.ref(false,R)],pay],['try_send_'+l]:[[ty.ref(false,S),pay],prim('bool')],['try_recv_'+l]:[[ty.ref(false,R)],ty.opt(pay)],['clone_sender_'+l]:[[ty.ref(false,S)],S],['close_sender_'+l]:[[S],UNIT],['close_receiver_'+l]:[[R],UNIT]};};
    const payloadOps={...mk('String',str),...mk('Bytes',byt)};
    const payloadWant={spawn_atomic_bool:ty.named('struct','AtomicBool'),spawn_string:str,spawn_bytes:byt,spawn_sender_string:ty.named('struct','SenderString'),spawn_receiver_string:ty.named('struct','ReceiverString'),spawn_sender_bytes:ty.named('struct','SenderBytes'),spawn_receiver_bytes:ty.named('struct','ReceiverBytes')};
    const abool=ty.named('struct','AtomicBool'),boolean=prim('bool');
    const ops={...payloadOps,atomic_bool:[[boolean],abool],clone_atomic_bool:[[ty.ref(false,abool)],abool],atomic_load_bool:[[ty.ref(false,abool)],boolean],atomic_store_bool:[[ty.ref(false,abool),boolean],UNIT],atomic_swap_bool:[[ty.ref(false,abool),boolean],boolean],atomic_compare_swap_bool:[[ty.ref(false,abool),boolean,boolean],boolean],clone_sender:[[ty.ref(false,sender)],sender],try_send_int64:[[ty.ref(false,sender),integer],prim('bool')],try_recv_int64:[[ty.ref(false,receiver)],ty.opt(integer)],start_int64:[[future],task],task_result:[[task],future],cancel_task:[[task],UNIT],sleep_int64:[[integer],ty.named('struct','FutureInt64')],atomic_int64:[[integer],atomic],clone_atomic:[[ty.ref(false,atomic)],atomic],atomic_load:[[ty.ref(false,atomic)],integer],atomic_store:[[ty.ref(false,atomic),integer],UNIT],atomic_add:[[ty.ref(false,atomic),integer],integer],mutex_int64:[[integer],mutex],clone_mutex:[[ty.ref(false,mutex)],mutex],channel_int64:[[integer],ty.tuple([sender,receiver])],send_int64:[[ty.ref(false,sender),integer],UNIT],recv_int64:[[ty.ref(false,receiver)],integer],close_sender:[[sender],UNIT],close_receiver:[[receiver],UNIT]};
    // A WORKER THAT CARRIES ANY OWNED VALUE: `spawn_owned(worker, x)` with `worker: fn(T) -> int64`.
    // The payload type is read off the ARGUMENT, the way spawn_vec_int64 reads a Vec's element,
    // because a builtin's name cannot carry a type - which is why the family had one name per payload
    // and a user struct had none. A TRANSFER COPIES (see the rule in ownership.js): the worker gets
    // its own value and the parent's is untouched, so the payload has to be a value the language can
    // clone, and a runtime handle is not data.
    if (name === 'concurrent::spawn_owned') {
      if (e.args.length !== 2) { for (const a of e.args) this.expr(a, null); return this.err('E0800', 'spawn_owned takes a top-level worker and one value to send', e); }
      const worker = e.args[0];
      this.expr(worker, null);
      const input = this.expr(e.args[1], null);
      // WHAT CANNOT TRAVEL IS NAMED AT THE SPAWN SITE, with the field it sits in: a runtime handle
      // (a mutex, an atomic, a channel endpoint, a join handle - objects, not data), a function value
      // (the transfer has no way to revive a closure on the other side) and a secret (it would be
      // copied out of the type that guards it). A payload that arrived half-built would fail in the
      // worker with nothing pointing at the spawn, so the refusal happens here instead.
      const HANDLE_SET = new Set(['MutexInt64','AtomicInt64','AtomicBool','SenderInt64','ReceiverInt64','SenderString','ReceiverString','SenderBytes','ReceiverBytes','JoinInt64','TaskInt64','FutureInt64']);
      const untransferable = (t, path) => {
        if (!t) return null;
        if ((t.k === 'named' || t.k === 'prim') && HANDLE_SET.has(t.name)) return { path, what: `'${t.name}', a runtime handle rather than data` };
        if (t.k === 'fn') return { path, what: 'a function value, which the transfer has no way to revive on the other side' };
        if (t.k === 'prim' && t.name === 'secret') return { path, what: "a 'secret', which would be copied out of the type that guards it" };
        if (t.k === 'opt' || t.k === 'ref') return untransferable(t.inner, path);
        if (t.k === 'array') return untransferable(t.elem, path);
        if (t.k === 'tuple') { for (let i = 0; i < t.elems.length; i++) { const r = untransferable(t.elems[i], `${path}.${i}`); if (r) return r; } return null; }
        if (t.k === 'named') {
          const info = this.instanceInfo.get(t.name);
          // THE INSTANCE FIRST, THEN THE TEMPLATE: `Holder<int64>` has its own entry in the struct
          // table with the fields already resolved (`item` is `prim int64`, not the parameter T), and
          // reading the template instead would walk a type parameter and miss every real field.
          const st = this.structs.get(t.name) ?? (info ? this.structs.get(info.base) : null);
          // The struct table maps a field NAME to its resolved TYPE - `[["name","prim"],["run","fn"]]`
          // for a struct with a string and a function field - so the walk reads the entry, not a
          // `{name, ty}` pair. Reading it as a pair is what made the first version silently pass.
          if (st && st.fields && typeof st.fields.entries === 'function') {
            for (const [fname, fty] of st.fields.entries()) {
              const r = untransferable(fty, path ? `${path}.${fname}` : fname);
              if (r) return r;
            }
          }
        }
        return null;
      };
      const bad = untransferable(input, '');
      if (bad) {
        const where = bad.path ? `its field '${bad.path}' is ${bad.what}` : `it is ${bad.what}`;
        return this.err('E0800', `a ${ty.show(input)} cannot travel to a worker: ${where}. Share a handle instead of copying it, or send owned data through one`, e.args[1]);
      }
      const sig = worker.type === 'Path' && worker.segments.length === 1 && !this.lookup(worker.segments[0]) ? this.fns.get(worker.segments[0]) : null;
      if (!sig || (sig.node?.extern || sig.node?.isAsync) || sig.params.length !== 1 || !ty.equal(sig.params[0].ty, input) || !ty.isPrim(sig.ret, 'int64')) {
        this.err('E0800', `worker must be a top-level fn(${ty.show(input)}) -> int64; references and capturing closures are not Send in this gate`, worker);
      }
      e.concurrentWorker = sig?.node?.name ?? null;
      return handle;
    }
    // A WORKER THAT CARRIES OWNED DATA: `spawn_vec_int64(worker, data)` with
    // `worker: fn(Vec<int64>) -> int64`. The payload type is read off the argument because a Vec's
    // element lives in its instance, not in a name; the worker's parameter must be the same Vec.
    if(name==='concurrent::spawn_vec_int64'){
      if(e.args.length!==2){for(const a of e.args)this.expr(a,null);return this.err('E0800','spawn_vec_int64 takes a top-level worker and a Vec<int64> input',e);}
      const worker=e.args[0];
      this.expr(worker,null);
      const input=this.expr(e.args[1],null);
      const el=this.vecElem(input);
      if(!el)return this.mismatch(input,input,e.args[1]);
      // A HANDLE DOES NOT TRAVEL. It is a runtime object - a mutex, an atomic, a channel endpoint, a
      // join handle - not data, so a Vec of them cannot cross to a worker. Its own sentence, because
      // "not int64" would send a reader looking for a cast that does not exist.
      const HANDLE_NAMES=new Set(['MutexInt64','AtomicInt64','AtomicBool','SenderInt64','ReceiverInt64','SenderString','ReceiverString','SenderBytes','ReceiverBytes','JoinInt64','TaskInt64','FutureInt64']);
      if(el.k==='named'&&HANDLE_NAMES.has(el.name)){
        return this.err('E0800',`a Vec<${el.name}> cannot travel to a worker: '${el.name}' is a runtime handle, not data. Share a handle instead - concurrent::clone_mutex, concurrent::clone_atomic or a channel endpoint - and send owned data through it`,e.args[1]);
      }
      if(!ty.isPrim(el,'int64'))return this.err('E0800',`spawn_vec_int64 carries a Vec<int64> in this gate, found a Vec<${ty.show(el)}>`);
      const sig=worker.type==='Path'&&worker.segments.length===1&&!this.lookup(worker.segments[0])?this.fns.get(worker.segments[0]):null;
      const pel=sig&&sig.params.length===1?this.vecElem(sig.params[0].ty):null;
      if(!sig||(sig.node?.extern||sig.node?.isAsync)||!pel||!ty.isPrim(pel,'int64')||!ty.isPrim(sig.ret,'int64'))this.err('E0800','worker must be a top-level fn(Vec<int64>) -> int64; references and capturing closures are not Send in this gate',worker);
      e.concurrentWorker=sig?.node?.name??null;
      return handle;
    }
    const op=e.callee.segments.length===2?ops[e.callee.segments[1]]:null;if(op)return this.builtin(e,op[0],op[1]);
    if((['spawn_int64','spawn_sender_int64','spawn_receiver_int64','spawn_atomic_int64','spawn_mutex_int64'].includes(e.callee.segments[1])||payloadWant[e.callee.segments[1]])&&e.callee.segments.length===2){
      if(e.args.length!==2){for(const a of e.args)this.expr(a,null);return this.err('E0800','spawn_int64 takes a top-level worker and an int64 input',e);}
      const worker=e.args[0];
      const want=payloadWant[e.callee.segments[1]]??({spawn_sender_int64:sender,spawn_receiver_int64:receiver,spawn_atomic_int64:atomic,spawn_mutex_int64:mutex})[e.callee.segments[1]]??integer;
      this.expr(worker,null);const input=this.expr(e.args[1],want);
      const sig=worker.type==='Path'&&worker.segments.length===1&&!this.lookup(worker.segments[0])?this.fns.get(worker.segments[0]):null;
      if(!sig||(sig.node?.extern||sig.node?.isAsync)||sig.params.length!==1||!this.fits(sig.params[0].ty,want)||!ty.isPrim(sig.ret,'int64'))this.err('E0800',`worker must be a top-level fn(${ty.show(want)}) -> int64; references and capturing closures are not Send in this gate`,worker);
      if(!this.fits(input,want))this.mismatch(want,input,e.args[1]);
      e.concurrentWorker=sig?.node?.name??null;
      return handle;
    }
    if(name==='concurrent::join_int64'){
      if(e.args.length!==1){for(const a of e.args)this.expr(a,null);return this.err('E0800','join_int64 takes one owned JoinInt64 handle',e);}
      const ht=this.expr(e.args[0],handle);
      if(!this.fits(ht,handle))this.mismatch(handle,ht,e.args[0]);
      // A JOIN IS THE USE THAT SATISFIES THE HANDLE. Recorded on the binding so the scope's own
      // check can tell a handle that was joined from one that was dropped on the floor; the check
      // is in pop(), next to the unused-binding rule it is a stronger form of.
      const a0 = e.args[0]?.type === 'Paren' ? e.args[0].expr : e.args[0];
      if (a0?.type === 'Path' && a0.segments?.length === 1) {
        const b = this.lookup(a0.segments[0]);
        if (b) b.joined = true;
      }
      return integer;
    }
    for(const a of e.args)this.expr(a,null);
    return this.err('E0800',`unknown concurrency operation '${name}'`,e);
  }

  call(e, exp = null) {
    for(const arg of e.args)if(arg.type==='Borrow')arg.directGlobalBorrow=true;
    const c = e.callee;
    if(c.type==='Path'&&c.segments[0]==='concurrent')return this.concurrentCall(e);

    if (c.type === 'Path' && c.segments.length === 1 && !this.lookup(c.segments[0]) && this.genericFns.has(c.segments[0])) {
      return this.genericFnCall(e, exp);
    }
    if (c.type === 'Path' && c.segments.length === 2 && this.genericTypes.has(this.typeName(c.segments[0]))) {
      return this.genericTypeCall(e, this.typeName(c.segments[0]), c.segments[1], exp);
    }
    if (c.type === 'Path' && c.segments.length === 1) {
      const name = c.segments[0];
      if (!this.lookup(name) && !this.fns.has(name)) {
        if (name === 'print') return this.builtin(e, [prim('string')], UNIT);
        if (name === 'len') {
          const a = e.args.length === 1 ? this.expr(e.args[0], null) : ERR;
          if (e.args.length !== 1) this.err('E0216', "'len' takes one argument", e);
          else if (!this.lenable(a)) this.err('E0200', `'len' needs an array, string or bytes, found ${ty.show(a)}`, e.args[0]);
          return prim('uint64');
        }
      }
    }
    if (c.type === 'Path' && c.segments.length === 1 && !this.lookup(c.segments[0]) && !this.fns.has(c.segments[0])) {
      if (c.segments[0] === 'to_string') {
        if (e.args.length !== 1) return this.err('E0216', "'to_string' takes one argument", e);
        const a = this.expr(e.args[0], null);
        this.checkStringValue(a, e.args[0]);
        return prim('string');
      }
      if (c.segments[0] === 'div_round') return this.divRound(e);
    }
    if (c.type === 'Field') return this.methodCall(e);
    if (c.type === 'OptionalField') return this.optionalCall(e);
    if(c.type === 'Path')c.directExternCall=true;
    const ct = this.expr(c, null);
    if (ct.k === 'err') { e.args.forEach((a) => this.expr(a, null)); return ERR; }
    if (ct.k !== 'fn') {
      e.args.forEach((a) => this.expr(a, null));
      return this.err('E0217', `${ty.show(ct)} is not callable`, e);
    }
    if (c.type === 'Path' && c.segments.length >= 2 && STD[c.segments.join('::')] &&
        (ct.params.some((p) => this.hasTvar(p)) || this.hasTvar(ct.ret))) {
      return this.genericStdCall(e, ct);
    }
    if (c.type === 'Path' && c.segments.join('::') === 'core::ok') {
      if (e.args.length !== 1) return this.err('E0216', 'core::ok takes one argument', e);
      const info = exp?.k === 'named' ? this.instanceInfo.get(exp.name) : null;
      const payload = this.expr(e.args[0], info?.base === 'Result' ? info.args[0] : null);
      const result = this.genericTypes.get('Result');
      return result ? this.instantiateType(result, [payload], e) : ERR;
    }
    // An Err is still a Result, not an untyped escape hatch. When no success
    // payload is known, never records that this value cannot contain an Ok.
    if (c.type === 'Path' && c.segments.join('::') === 'core::err') {
      this.builtin(e, ct.params, ct.ret);
      const info = exp?.k === 'named' ? this.instanceInfo.get(exp.name) : null;
      const payload = info?.base === 'Result' ? info.args[0] : NEVER;
      const result = this.genericTypes.get('Result');
      if (!result) return this.err('E0231', 'core::err needs the generic Result type from the prelude', e);
      return this.instantiateType(result, [payload], e);
    }
    // unwrap_or gives the Ok payload type of its Result argument, so `let n = core::unwrap_or(r, 0)`
    // has a concrete type; as `any` the binding stayed untyped and arithmetic on it failed.
    if (c.type === 'Path' && c.segments.join('::') === 'core::unwrap_or' && e.args.length === 2) {
      const rt = this.expr(e.args[0], null);
      const info = rt.k === 'named' ? this.instanceInfo.get(rt.name) : null;
      const payload = info?.base === 'Result' ? info.args[0] : null;
      const ft = this.expr(e.args[1], payload);
      if (payload && !this.fits(ft, payload)) this.mismatch(payload, ft, e.args[1]);
      this.guardUserArgs(e);
      if(e.args.some(a=>this.containsJoin(a.ty)))this.err('E0800','generic standard-library value helpers cannot read concurrency handles; use explicit consuming operations',e);
      return payload ?? ct.ret;
    }
    // or_else on an optional has the optional's payload type (or the optional itself when the
    // fallback is optional too), for the same reason as unwrap_or above.
    if (c.type === 'Path' && c.segments.join('::') === 'core::or_else' && e.args.length === 2 && e.args[0].type !== 'NoneLit') {
      const ot = this.expr(e.args[0], null);
      const known = ot.k === 'opt' && ot.inner.k !== 'never' && ot.inner.k !== 'err';
      const ft = this.expr(e.args[1], known ? ot.inner : null);
      this.guardUserArgs(e);
      if(e.args.some(a=>this.containsJoin(a.ty)))this.err('E0800','generic standard-library value helpers cannot read concurrency handles; use explicit consuming operations',e);
      if (!known) return ct.ret;
      if (ft.k === 'opt') return this.fits(ft, ot) ? ot : (this.mismatch(ot, ft, e.args[1]), ot);
      if (!this.fits(ft, ot.inner)) this.mismatch(ot.inner, ft, e.args[1]);
      return ot.inner;
    }
    // clone returns the value behind a reference, with its concrete type intact.
    // Treating its result as `any` loses method resolution for inferred bindings.
    if (c.type === 'Path' && c.segments.join('::') === 'core::clone') {
      if (e.args.length !== 1) {
        e.args.forEach((a) => this.expr(a, null));
        return this.arityErr(1, e.args.length, e);
      }
      const value = this.expr(e.args[0], null);
      if(this.containsJoin(value))return this.err('E0800','concurrency handles cannot be cloned',e);
      this.guardUserArgs(e);
      return value.k === 'ref' ? value.inner : value;
    }
    const isStd = c.type === 'Path' && c.segments.length === 2 && c.segments[0] === 'crypto';
    if (isStd && c.segments[1] === 'reveal' && !this.ctx.unsafe) {
      this.err('E0310', "crypto::reveal exposes secret bytes and may only be called inside an 'unsafe' block", e);
    }
    // The ffi:: natives call an address the compiler never saw the signature of: a wrong call
    // shape is undefined behaviour, not a located error, so they need the same marker the
    // extern "C" declarations do.
    if (c.type === 'Path' && c.segments.length === 2 && c.segments[0] === 'ffi' && !this.ctx.unsafe) {
      this.err('E0310', `'${c.segments.join('::')}' calls into foreign code and may only be used inside an 'unsafe' block`, e);
    }
    const r = this.builtin(e, ct.params, ct.ret);
    // testing::require traps on a failed Result, and both native backends need the first argument to
    // be a Result block. A plain bool or string runs in the interpreter and on js and refuses at build
    // time on llvm and wasm, so the type is settled here, where every lane sees the same located error.
    if (c.type === 'Path' && c.segments.join('::') === 'testing::require' && e.args.length === 2) {
      const a0 = e.args[0];
      const a0info = a0 && a0.ty && a0.ty.k === 'named' ? this.instanceInfo?.get(a0.ty.name) : null;
      if (a0 && a0.ty && !(a0info && a0info.base === 'Result')) {
        this.err('E0200', `testing::require takes a Result as its first argument, not ${ty.show(a0.ty)}; use testing::check(condition, "message") to fail on a plain bool, or pass the Result a call returned`, a0);
      }
    }
    if (c.type === 'Path' && c.segments.join('::') === 'testing::eq') {
      for (const arg of e.args.slice(0, 2)) {
        if (arg.ty && this.containsFn(arg.ty)) this.err('E0200', `testing::eq cannot compare functions: the argument is ${ty.show(arg.ty)}; compare the values the function returns`, arg);
      }
    }
    if(c.type==='Path'&&STD[c.segments.join('::')]&&e.args.some(a=>this.containsJoin(a.ty)))this.err('E0800','generic standard-library value helpers cannot read concurrency handles; use explicit consuming operations',e);
    if (!isStd) {
      for (const a of e.args) {
        for (const l of this.leaves(a)) {
          if (this.isShielded(l)) this.err('E0313', 'a shielded value cannot be passed by value to this call; pass a reference (&name) or use a crypto function', l);
        }
      }
    }
    return r;
  }

  guardUserArgs(e) {
    for (const a of e.args) {
      for (const l of this.leaves(a)) {
        if (this.isShielded(l)) this.err('E0313', 'a shielded value cannot be passed by value to this call; pass a reference (&name) or use a crypto function', l);
      }
    }
  }

  methodCall(e) {
    const c = e.callee;
    const ot = this.expr(c.object, null);
    if (!e.optional && this.continueChain(c.object, ot)) {
      e.callee = { type: 'OptionalField', object: c.object, name: c.name, line: c.line, col: c.col, file: c.file };
      return this.optionalCall(e, ot);
    }
    const untyped = () => e.args.forEach((a) => this.expr(a, null));
    if (ot.k === 'err') { untyped(); return ERR; }
    const objIsRef = ot.k === 'ref';
    const base = objIsRef ? ot.inner : ot;
    if (base.k === 'dyn') return this.dynMethodCall(e, base, ot);
    if (base.k !== 'named' && base.k !== 'prim') { untyped(); return this.err('E0225', `${ty.show(base)} has no methods`, e); }
    if(this.vecElem(base)&&c.name==='get'&&this.containsJoin(this.vecElem(base)))this.err('E0800','Vec.get cannot copy a concurrency handle; use pop or remove',e);
    const m = this.methods.get(base.name)?.get(c.name);
    if (!m) {
      const tmpl = this.methodTemplates.get(base.name)?.get(c.name);
      if (tmpl) return this.genericMethodCall(e, base, tmpl, ot, objIsRef);
      untyped();
      // A field holding a function is not a method, and "no method" would send the reader
      // looking for a missing impl. The field is there; it just needs brackets.
      const fieldTy = base.kind === 'struct' ? this.structs.get(base.name)?.fields.get(c.name) : null;
      if (fieldTy && fieldTy.k === 'fn') {
        return this.err('E0225', `'${c.name}' is a field of '${base.name}' that holds a function, not a method; call it as (value.${c.name})(...)`, e);
      }
      let hint = '';
      if (base.name === 'string') {
        const lib = Object.keys(STD).filter((k) => k.startsWith('string::') && k.slice(8) === c.name);
        // The names people reach for when they want the length of a string.
        if (LENGTHISH.has(c.name)) hint = '; use len(s) for bytes or string::char_len(s) for characters';
        // Before the near miss: a byte is not a method on a string, and the nearest library name
        // (`byte_len`) answers a different question with a different arity.
        else if (BYTE_READERS.has(c.name)) hint = '; a string is read as bytes: binary::from_utf8(s) gives the bytes, binary::get(b, i) reads one as Result<uint8> (the index is uint64), and string::byte_len(s) is the byte count';
        else if (lib.length) hint = `; strings use the library function ${lib[0]}(s, ...)`;
      }
      if (!hint) {
        // A near miss for a library function of this type (`s.char_lenght()`) points at the
        // function: the method table has nothing to suggest and would stay silent.
        const pref = `${base.name}::`;
        const lib = Object.keys(STD).filter((k) => k.startsWith(pref)).map((k) => k.slice(pref.length));
        const room = (n) => (Math.min(n.length, c.name.length) > 6 ? 3 : 2);
        const best = lib
          .filter((n) => Math.abs(n.length - c.name.length) <= room(n) && editDistance(n, c.name) <= room(n))
          .sort((a, b) => editDistance(a, c.name) - editDistance(b, c.name) || a.localeCompare(b))[0];
        if (best) hint = `; ${base.name === 'string' ? 'strings' : base.name} use the library function ${pref}${best}(${base.name === 'string' ? 's' : 'value'}, ...)`;
      }
      return this.err('E0225', `type '${base.name}' has no method '${c.name}'${hint}${this.didYouMeanMethod(base.name, c.name)}`, e);
    }
    if (!this.memberVisible(m.node, e)) {
      untyped();
      return this.memberPrivate(`method '${c.name}'`, base.name, e);
    }
    if (!m.params[0] || !m.params[0].isSelf) {
      untyped();
      return this.err('E0226', `'${c.name}' is an associated function; call it as ${base.name}::${c.name}(...)`, e);
    }
    const st = m.params[0].ty;
    const mode = st.k === 'ref' ? (st.mut ? 'refmut' : 'ref') : 'value';
    if (mode === 'refmut') {
      if (objIsRef) {
        if (!ot.mut) this.err('E0300', `cannot call '${c.name}', which mutates its receiver, through a shared reference`, e);
      } else this.requireMutablePlace(c.object, `call '${c.name}', which mutates its receiver`);
    } else if (mode === 'value') this.copyGuard(c.object);
    e.method = { owner: base.name, name: c.name, mode, objIsRef };
    const r = this.builtin(e, m.params.slice(1).map((p) => p.ty), m.ret, m.params.slice(1));
    this.guardUserArgs(e);
    return r;
  }

  // A call on a trait object: the signature comes from the trait, the implementation
  // from the value's own type at run time.
  dynMethodCall(e, base, ot) {
    const c = e.callee;
    const untyped = () => e.args.forEach((a) => this.expr(a, null));
    const sig = this.traitSigs.get(base.name)?.get(c.name);
    if (!sig) { untyped(); return this.err('E0225', `trait '${base.name}' has no method '${c.name}'${this.suggest(c.name, this.traitSigs.get(base.name)?.keys() ?? [])}`, e); }
    const st = sig.params[0]?.ty;
    const mode = st && st.k === 'ref' ? (st.mut ? 'refmut' : 'ref') : 'value';
    if (mode === 'value') {
      untyped();
      return this.err('E0601', `'${c.name}' takes self by value, so it cannot be called on a trait object; declare it with &self`, e);
    }
    if (mode === 'refmut') {
      if (ot.k === 'ref') {
        if (!ot.mut) this.err('E0300', `cannot call '${c.name}', which mutates its receiver, through a shared reference`, e);
      } else {
        // An owning trait object is a place like any other: a mutating method needs the
        // binding itself to be mutable, exactly as it would on the concrete type.
        this.requireMutablePlace(c.object, `call '${c.name}', which mutates its receiver`);
      }
    }
    e.method = { owner: base.name, name: c.name, mode, dyn: true, objIsRef: ot.k === 'ref' };
    return this.builtin(e, sig.params.slice(1).map((p) => p.ty), sig.ret, sig.params.slice(1));
  }

  // `x.m<T>(...)` where `m` is a generic method: T comes from the arguments, and the
  // call goes to a fresh copy named `m<T>`.
  genericMethodCall(e, base, tmpl, ot, objIsRef) {
    const c = e.callee;
    const untyped = () => e.args.forEach((a) => this.expr(a, null));
    const node = tmpl.node;
    if (!this.memberVisible(node, e)) { untyped(); return this.memberPrivate(`method '${c.name}'`, base.name, e); }
    const rest = node.params.filter((p) => p.name !== 'self');
    if (e.args.length !== rest.length) {
      untyped();
      return this.arityErr(rest.length, e.args.length, e);
    }
    const params = new Set(node.generics.map((g) => g.name));
    const binds = new Map();
    let types;
    this.withEnv(tmpl.env, () => {
      types = this.inferArgs(e.args, rest.map((p) => p.ty ?? null), params, binds, null);
    });
    const bad = this.unbound(node.generics, binds, node.name, e);
    if (bad) return bad;
    const args = node.generics.map((g) => binds.get(g.name));
    const key = `${node.name}<${args.map(ty.show).join(',')}>`;
    let table = this.methods.get(base.name);
    if (!table) { table = new Map(); this.methods.set(base.name, table); }
    let sig = table.get(key);
    if (!sig) {
      const clone = structuredClone(node);
      clone.generics = [];
      clone.name = key;
      const env = new Map([...tmpl.env, ...node.generics.map((g, i) => [g.name, args[i]])]);
      const savedSelf = this.selfType;
      this.selfType = base;
      this.withEnv(env, () => {
        sig = this.sigOf(clone);
        table.set(key, sig);
        this.pending.push({ kind: 'impl', node: { methods: [clone] }, env, selfType: base, table });
      });
      this.selfType = savedSelf;
    }
    const st = sig.params[0].ty;
    const mode = st.k === 'ref' ? (st.mut ? 'refmut' : 'ref') : 'value';
    if (mode === 'refmut') {
      if (objIsRef) {
        if (!ot.mut) this.err('E0300', `cannot call '${key}', which mutates its receiver, through a shared reference`, e);
      } else this.requireMutablePlace(c.object, `call '${key}', which mutates its receiver`);
    } else if (mode === 'value') this.copyGuard(c.object);
    e.method = { owner: base.name, name: key, mode, objIsRef };
    sig.params.slice(1).forEach((p, i) => { if (!this.fits(types[i], p.ty)) this.mismatch(p.ty, types[i], e.args[i]); });
    this.guardUserArgs(e);
    return sig.ret;
  }

  // div_round(a, b, scale, mode): the only way to divide exact numbers. The caller must
  // pick the scale and the rounding mode, so no rounding ever happens silently.
  divRound(e) {
    if (e.args.length !== 4) return this.err('E0216', "'div_round' takes (a, b, scale, mode)", e);
    const a = this.expr(e.args[0], null);
    const b = this.expr(e.args[1], null);
    const sc = this.expr(e.args[2], prim('uint32'));
    const md = this.expr(e.args[3], prim('string'));
    if (!this.fits(sc, prim('uint32'))) this.mismatch(prim('uint32'), sc, e.args[2]);
    if (!this.fits(md, prim('string'))) this.mismatch(prim('string'), md, e.args[3]);
    if (a.k === 'err' || b.k === 'err') return ERR;
    const dm = (t) => ty.isPrim(t, 'decimal') || ty.isPrim(t, 'money');
    if (!dm(a) || !dm(b) || (ty.isPrim(a, 'decimal') && ty.isPrim(b, 'money'))) {
      return this.err('E0200', `div_round needs decimal or money operands, found ${ty.show(a)} and ${ty.show(b)}`, e);
    }
    return ty.isPrim(a, 'money') && ty.isPrim(b, 'decimal') ? a : prim('decimal');
  }

  // The first statement in this body that writes the module var `gname`, or null. A write is an
  // assignment whose target roots at the name, which covers `g = x`, `g.f = x` and `g.v[i] = x`.
  // Nested functions are skipped: a nested one cannot be called before it is bound, and a closure
  // already makes globalBorrowSafe refuse the call outright.
  globalWriteIn(body, gname) {
    let hit = null;
    const seen = new Set();
    const rootsAt = (t) => {
      let x = t;
      while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
      return x && x.type === 'Path' && x.segments?.length === 1 && x.segments[0] === gname;
    };
    const walk = (n) => {
      if (hit || !n || typeof n !== 'object' || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) { for (const x of n) walk(x); return; }
      if (n.type === 'Fn') return;
      if (n.type === 'Assign' && rootsAt(n.target)) { hit = { line: n.line ?? 0, col: n.col ?? 0 }; return; }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'loc') continue;
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(body);
    return hit;
  }

  globalBorrowSafe(e){
    const c=e.callee;
    if(c.type==='Field')return !!e.method&&!!this.methods.get(e.method.owner)?.get(e.method.name)?.native;
    if(c.type!=='Path')return false;
    const key=c.segments.join('::');if(STD[key]||key.startsWith('concurrent::'))return true;
    const sig=this.fns.get(c.segments[0]);if(!sig?.node?.body)return false;
    const unsafe=n=>{if(!n||typeof n!=='object')return false;if(Array.isArray(n))return n.some(unsafe);
      if(n.type==='Closure')return true;
      if(n.type==='Call'){const cal=n.callee;if(cal.type==='Field'&&['len','is_empty'].includes(cal.name)&&sig.params.some(p=>p.name===cal.object?.segments?.[0]&&p.ty?.k==='ref'&&this.vecElem(p.ty.inner))){}else if(cal.type!=='Path'||!STD[cal.segments.join('::')])return true;}
      return Object.entries(n).some(([k,v])=>!['ty','resolved','target','method'].includes(k)&&unsafe(v));};
    return !unsafe(sig.node.body);
  }

  builtin(e, params, ret, named = null) {
    // A parameter that declares a default may be left out. The call is completed here, where the
    // argument list is, so every backend keeps seeing a full positional call and none of them has
    // to know that defaults exist. The value is a constant literal, so the completion allocates
    // nothing and nobody frees anything.
    const callee = named ?? (e.callee?.type === 'Path' && e.callee.segments.length === 1 ? this.fns.get(e.callee.segments[0])?.params : null);
    // NAMED ARGUMENTS. The parser marked them without resolving anything, because at that point the
    // callee is an expression. Here it is a signature, so this is the only place the names can be
    // matched to parameters. The call is rewritten into declaration order and everything below then
    // treats it as an ordinary positional call - which is why no backend has to know about names.
    if (e.args.some((a) => a.type === 'NamedArg')) {
      // The named form is turned into the positional form HERE, once, before anything else runs.
      // Every exit below - including the refusals - leaves `e.args` holding plain values, because
      // the passes after the checker (ownership among them) walk this tree and have no idea what a
      // NamedArg is. A refused program must still report its refusal instead of crashing there.
      const rawArgs = e.args;
      e.args = rawArgs.map((a) => (a.type === 'NamedArg' ? a.value : a));
      if (!callee) {
        for (const a of e.args) this.expr(a, null);
        return this.err('E0240', 'a named argument needs a function whose parameters have names; this callee has none to match', e);
      }
      const names = callee.map((p) => p.name);
      // What the reader is looking at: a method call has a name worth printing, because the
      // declaration they have to go and read is the method's, not some anonymous function's.
      const whose = e.method?.name ? `method '${e.method.name}'` : 'this function';
      const slots = new Array(names.length).fill(null);
      const seen = new Set();
      let positional = 0, namedSeen = false;
      for (const a of rawArgs) {
        if (a.type === 'NamedArg') {
          namedSeen = true;
          const i = names.indexOf(a.name);
          // A name that is not a parameter is either a typo or an assignment the writer meant as a
          // value: both are answered by naming the word, and the second also by naming the
          // parentheses that make an assignment an expression (`f((x = 1))`), because otherwise the
          // reader is told their syntax is fine when what they wanted needs two more characters.
          if (i < 0) {
            this.expr(a.value, null);
            // When the name IS a variable in scope, the writer meant an assignment, not a
            // parameter: naming the nearest parameter there would send them to the wrong fix.
            const isVar = this.scopes.some((sc) => sc.has?.(a.name));
            const near = this.suggest(a.name, names);
            this.err('E0240', isVar
              ? `'${a.name}' is not a parameter of ${whose}, and a named argument is not an assignment: write f((${a.name} = ...)) if you meant to assign`
              : near ? `'${a.name}' is not a parameter of ${whose}${near}` : `'${a.name}' is not a parameter of ${whose}`, a);
            continue;
          }
          if (seen.has(i)) { this.expr(a.value, null); this.err('E0241', `parameter '${a.name}' is given twice: once by name here, and once earlier`, a); continue; }
          seen.add(i); slots[i] = a.value;
        } else if (namedSeen) {
          this.expr(a, null);
          this.err('E0241', 'a positional argument cannot follow a named one; name this argument too, or move it before the first named one', a);
        } else {
          slots[positional] = a; seen.add(positional); positional++;
        }
      }
      for (let i = 0; i < slots.length; i++) {
        if (slots[i]) continue;
        const p = callee[i];
        if (p.def && isConstDefault(p.def)) slots[i] = defaultCopy(p.def);
        else this.err('E0216', `argument '${names[i]}' of this function has no default, so the call has to give it`, e);
      }
      e.args = slots.filter(Boolean);
    }
    if (callee && e.args.length < params.length && !e.args.some((a) => a.type === 'NamedArg')) {
      const missing = callee.slice(e.args.length);
      if (missing.every((p) => p.def && isConstDefault(p.def))) for (const p of missing) e.args.push(defaultCopy(p.def));
    }
    if (e.args.length !== params.length) {
      this.arityErr(params.length, e.args.length, e);
      e.args.forEach((a) => this.expr(a, null));
      return ret;
    }
    e.args.forEach((a, i) => {
      const t = this.expr(a, params[i]);
      if (this.borrowArg(e, i, params[i], t)) return;
      // A temporary such as core::clone(&m) is read for this call, as it is for a
      // generic std call; mutable parameters still need a place.
      if (params[i].k === 'ref' && !params[i].mut && this.fits(t, params[i].inner)) return;
      if (!this.fits(t, params[i])) this.mismatch(params[i], t, a);
    });
    if(this.hasReference(ret)||!this.globalBorrowSafe(e)){for(const arg of e.args){if(arg.type!=='Borrow'&&arg.ty?.k!=='ref')continue;const place=arg.type==='Borrow'?arg.operand:arg,root=this.placeRoot(place);if(root?.kind==='var'&&this.lookup(root.name)?.global)this.err('E0703','a global borrow requires a non-escaping leaf function with no closures or indirect calls',e);}}
    // A global place passed mutably is the object the callee's &mut parameter aliases, and E0703 has
    // already made that the only way to borrow a module var at all. So a callee that writes that same
    // module var writes through the exclusive borrow: the two paths are one object and the checker
    // cannot see it from either side alone. The write is named with its own position, because the line
    // that is refused is the call, and nothing on it explains why.
    if (e.callee?.type === 'Path' && Array.isArray(e.callee.segments)) {
      const sig = this.fns.get(e.callee.segments[0]);
      if (sig?.node?.body) {
        for (const arg of e.args) {
          const place = arg.type === 'Borrow' ? arg.operand : arg;
          const root = this.placeRoot(place);
          if (root?.kind !== 'var' || !this.lookup(root.name)?.global) continue;
          const w = this.globalWriteIn(sig.node.body, root.name);
          if (w) this.err('E0702', `cannot pass module var '${root.name}' mutably to '${e.callee.segments.join('::')}', which writes '${root.name}' at ${w.line}:${w.col}; the parameter and the module var are the same object`, e);
        }
      }
    }
    return ret;
  }

  field(e) {
    let ot = this.expr(e.object, null);
    if (this.continueChain(e.object, ot)) {
      e.type = 'OptionalField';
      return this.optionalFieldOn(e, ot);
    }
    if (ot.k === 'ref') ot = ot.inner;
    return this.fieldOn(ot, e.name, e);
  }

  fieldOn(ot, name, n) {
    if (ot.k === 'err') return ERR;
    if (ot.k === 'dyn') return this.err('E0208', `a 'dyn ${ot.name}' value has no fields; call a trait method instead`, n);
    if (ot.k === 'named' && ot.kind === 'struct') {
      const info = this.structs.get(ot.name);
      const t = info.fields.get(name);
      if (!t) return this.err('E0208', `struct '${ot.name}' has no field '${name}'${this.didYouMeanField(ot.name, name)}`, n);
      if (info.pubFields && !info.pubFields.has(name) && !this.sameModule(info.node, n)) {
        return this.memberPrivate(`field '${name}'`, ot.name, n);
      }
      return t;
    }
    if (ot.k === 'tuple' && /^\d+$/.test(name)) {
      const t = ot.elems[Number(name)];
      return t ?? this.err('E0208', `tuple has no element ${name}`, n);
    }
    return this.err('E0208', `${ty.show(ot)} has no field '${name}'`, n);
  }

  index(e) {
    let ot = this.expr(e.object, null);
    if (ot.k === 'ref') ot = ot.inner;
    const it = this.expr(e.index, prim('uint64'));
    if (it.k !== 'err' && !ty.isInt(it)) this.err('E0209', `index must be an integer, found ${ty.show(it)}`, e.index);
    else if (it.k !== 'err' && ty.isSigned(it)) this.err('E0209', `index must be unsigned, found ${ty.show(it)}; convert explicitly with \`as\``, e.index);
    if (ot.k === 'err') return ERR;
    if(this.containsJoin(ot.k==='array'?ot.elem:this.vecElem(ot)))this.err('E0800','indexing cannot copy concurrency handles; use Vec.pop or remove',e);
    if (this.vecElem(ot)) return this.vecElem(ot);
    if (ot.k !== 'array') return this.err('E0209', `cannot index ${ty.show(ot)}`, e);
    if (e.index.type === 'IntLit' && ot.len !== null && e.index.value >= ot.len) {
      this.err('E0218', `index ${e.index.value} is out of bounds for an array of length ${ot.len}`, e.index);
    }
    return ot.elem;
  }

  // ---- match ----
  matchExpr(e, exp) {
    let st = this.expr(e.scrutinee, null);
    // Enum matching reads the value behind a reference. Use the ordinary dereference
    // node so every backend and the ownership pass see the same checked operation.
    let target = st;
    while (target.k === 'ref') target = target.inner;
    if (target.k === 'named' && target.kind === 'enum') {
      while (st.k === 'ref') {
        st = st.inner;
        const operand = e.scrutinee;
        e.scrutinee = {type:'Unary', op:'*', operand, ty:st,
          line:operand.line, col:operand.col, file:operand.file};
      }
    }
    let result = null;
    let invalidPattern = false;
    let shieldedResult = false;
    const total = { all: false, variants: new Set(), bools: new Set() };
    // Whether the value being matched is shielded. A pattern binding is a new name for that same
    // value, so it carries the flag; the payload of a destructuring pattern does not, because a
    // shielded value is an opaque byte string and has no payload to take.
    const scrutineeShielded = this.isShielded(e.scrutinee);
    for (const arm of e.arms) {
      this.push();
      const info = { all: false, variants: new Set(), bools: new Set() };
      const beforePattern = this.diags.length;
      this.pattern(arm.pattern, st, info, scrutineeShielded);
      invalidPattern ||= info.invalid || this.diags.slice(beforePattern).some(d => d.severity === 'error');
      if (arm.guard) this.expectBool(arm.guard);
      else {
        total.all ||= info.all;
        info.variants.forEach((v) => total.variants.add(v));
        info.bools.forEach((v) => total.bools.add(v));
      }
      const bt = this.expr(arm.body, exp);
      // Read while the arm's scope is still open: the binding that makes the value shielded is
      // popped with it, and after the pop there is nothing left to ask.
      if (this.isShielded(arm.body)) shieldedResult = true;
      result = result === null ? bt : this.unify(result, bt, arm);
      this.pop();
    }
    e.shieldedResult = shieldedResult;
    if (st.k !== 'err' && !invalidPattern) total.all = this.patternsExhaustive(e.arms.filter(a => !a.guard).map(a => a.pattern), st);
    if (st.k !== 'err' && !invalidPattern && !total.all) {
      const enumInfo = st.k === 'named' && st.kind === 'enum' ? this.enums.get(st.name) : null;
      if (enumInfo) {
        const missing = [...enumInfo.variants.keys()].filter((v) => !total.variants.has(v));
        this.err('E0213', missing.length ? `non-exhaustive match: missing ${missing.join(', ')}` : 'non-exhaustive match: missing payload cases', e);
      } else if (st.k === 'opt') {
        const missing = ['some(_)', 'none'].filter(v => !total.variants.has(v));
        this.err('E0213', missing.length ? `non-exhaustive match: missing ${missing.join(', ')}` : 'non-exhaustive match: missing payload cases', e);
      } else if (ty.isPrim(st, 'bool')) {
        if (total.bools.size < 2) this.err('E0213', 'non-exhaustive match on bool', e);
      } else this.err('E0213', `non-exhaustive match on ${ty.show(st)}: add a '_' arm`, e);
    }
    return result ?? NEVER;
  }

  // Pattern-matrix coverage keeps payload combinations together. Collecting variant
  // names alone loses the distinction between some(A(_)) and all of some(_).
  patternsExhaustive(patterns, type) {
    let budget = 4096;
    const wildcard = { type: 'WildcardPattern' };
    const any = p => p.type === 'WildcardPattern' || p.type === 'BindingPattern';
    const alternatives = p => p.type === 'OrPattern' ? p.alts.flatMap(alternatives) : [p];
    const covered = (rows, types) => {
      if (--budget < 0 || !rows.length) return false;
      if (!types.length) return true;
      rows = rows.flatMap(row => alternatives(row[0]).map(p => [p, ...row.slice(1)]));
      const [head, ...tail] = types;
      const defaults = rows.filter(row => any(row[0])).map(row => row.slice(1));
      if (defaults.length && covered(defaults, tail)) return true;
      let constructors;
      if (head.k === 'opt') constructors = [
        { key: 'none', fields: [] }, { key: 'some', fields: [head.inner] },
      ];
      else if (head.k === 'tuple') constructors = [{ key: 'tuple', fields: head.elems }];
      else if (ty.isPrim(head, 'bool')) constructors = [{ key: 'true', fields: [] }, { key: 'false', fields: [] }];
      else if (head.k === 'named' && head.kind === 'enum') constructors =
        [...(this.enums.get(head.name)?.variants ?? [])].map(([key, fields]) => ({ key, fields }));
      else return false;
      const keyOf = p => p.type === 'TuplePattern' ? 'tuple'
        : p.type === 'OptionalPattern' ? 'some'
        : p.type === 'VariantPattern' ? p.path.at(-1)
        : p.type === 'LiteralPattern' && p.value.type === 'NoneLit' ? 'none'
        : p.type === 'LiteralPattern' && p.value.type === 'BoolLit' ? String(p.value.value) : null;
      return constructors.every(c => {
        const specialized = [];
        for (const [p, ...rest] of rows) {
          if (any(p)) specialized.push([...c.fields.map(() => wildcard), ...rest]);
          else if (keyOf(p) === c.key) specialized.push([...(p.elems ?? []), ...rest]);
        }
        return covered(specialized, [...c.fields, ...tail]);
      });
    };
    return covered(patterns.map(p => [p]), [type]);
  }

  pattern(p, st, info, shield = false) {
    if (st.k === 'err') { info.invalid = true; this.bindAll(p); return; }
    switch (p.type) {
      case 'WildcardPattern': info.all = true; return;
      case 'BindingPattern':
        if (this.lookup(p.name)) {
          this.err('E0102', `pattern name '${p.name}' is already in use; a match pattern cannot reuse the name of a variable, constant or global that is in scope (pick another name)`, p);
          info.invalid = true;
          return;
        }
        // A binding pattern binds the value the scrutinee holds, so it inherits what that value is:
        // a `shield let` key that is renamed by a match is still the same key, and dropping the flag
        // here would let `let m = match k { x => x }` copy it where `let m = k` is refused (E0312).
        this.declare(p.name, st, false, p, shield);
        info.all = true;
        return;
      case 'OrPattern': {
        // Each alternative is checked in its own scope, so a name bound by one alternative
        // is not "already in use" for the next (E0102 is about names from outside the
        // pattern). All alternatives must bind the same names with the same types; those
        // names are then declared once for the arm body.
        const altBindings = [];
        const errCount = () => this.diags.filter((d) => d.severity === 'error').length;
        const before = errCount();
        for (const a of p.alts) {
          this.push();
          this.pattern(a, st, info);
          altBindings.push(this.scopes[this.scopes.length - 1]);
          this.pop();
          // An error inside one alternative (a name that shadows an outer variable, say) would
          // repeat for every other alternative and cascade; report it once.
          if (errCount() > before) {
            for (const b of altBindings[altBindings.length - 1].keys()) this.declare(b, ERR, false, p);
            info.invalid = true;
            return;
          }
        }
        const keyOf = (m) => [...m.keys()].sort().join(' ');
        const first = altBindings[0];
        for (const alt of altBindings) {
          if (keyOf(alt) !== keyOf(first)) {
            this.err('E0102', 'each alternative of an or-pattern must bind the same names', p);
            info.invalid = true;
            return;
          }
          for (const [name, entry] of alt) {
            if (ty.show(entry.ty) !== ty.show(first.get(name).ty)) {
              this.err('E0102', `or-pattern alternatives bind '${name}' at different types`, p);
              info.invalid = true;
              return;
            }
          }
        }
        for (const [name, entry] of first) this.declare(name, entry.ty, false, p);
        return;
      }
      case 'LiteralPattern': {
        const v = p.value;
        if (v.type === 'IntLit') {
          if (!ty.isInt(st)) return this.patMismatch(st, 'integer', p);
          this.intLiteral(v.value, st, v);
        } else if (v.type === 'StringLit') {
          if (!ty.isPrim(st, 'string')) this.patMismatch(st, 'string', p);
        } else if (v.type === 'BoolLit') {
          if (!ty.isPrim(st, 'bool')) return this.patMismatch(st, 'bool', p);
          info.bools.add(v.value);
        } else if (v.type === 'NoneLit') {
          if (st.k !== 'opt') this.patMismatch(st, 'none', p);
          else info.variants.add('none');
        }
        return;
      }
      case 'RangePattern':
        if (!ty.isInt(st)) return this.patMismatch(st, 'integer range', p);
        this.intLiteral(p.lo.value, st, p.lo);
        this.intLiteral(p.hi.value, st, p.hi);
        return;
      case 'TuplePattern': {
        if (st.k !== 'tuple' || st.elems.length !== p.elems.length) return this.patMismatch(st, 'tuple', p);
        let irrefutable = true;
        p.elems.forEach((sp, i) => {
          const sub = { all: false, variants: new Set(), bools: new Set() };
          this.pattern(sp, st.elems[i], sub);
          info.invalid ||= sub.invalid;
          irrefutable &&= sub.all;
        });
        if (irrefutable) info.all = true;
        return;
      }
      case 'OptionalPattern':
      case 'VariantPattern': {
        if (st.k === 'opt' && p.path.length === 1 && p.path[0] === 'some') {
          if (p.elems.length !== 1) return this.err('E0212', "some pattern needs exactly one payload pattern", p);
          p.type = 'OptionalPattern';
          const sub = {all:false, variants:new Set(), bools:new Set()};
          this.pattern(p.elems[0], st.inner, sub);
          info.invalid ||= sub.invalid;
          if (sub.all) info.variants.add('some(_)');
          return;
        }
        if ((st.k !== 'named' || st.kind !== 'enum') && p.path.length === 1 && p.elems.length === 0 && this.consts.has(p.path[0])) {
          info.invalid = true;
          return this.err('E0212', `'${p.path[0]}' is a constant, and a constant cannot be used as a match pattern; match a literal, or bind a name and compare it ('n if n == ${p.path[0]}')`, p);
        }
        if (st.k !== 'named' || st.kind !== 'enum') return this.patMismatch(st, 'enum variant', p);
        const vname = p.path[p.path.length - 1];
        const named = p.path.length === 2 ? this.typeName(p.path[0]) : null;
        const baseOfSt = this.instanceInfo.get(st.name)?.base ?? st.name;
        if (p.path.length > 2 || (named !== null && named !== st.name && named !== baseOfSt)) {
          return this.err('E0212', `pattern '${p.path.join('::')}' does not belong to ${st.name}`, p);
        }
        const enumInfo = this.enums.get(st.name);
        if (!enumInfo) return this.patMismatch(st, 'enum variant', p);
        const fields = enumInfo.variants.get(vname);
        if (!fields) return this.err('E0212', `enum '${st.name}' has no variant '${vname}'${this.didYouMeanVariant(st.name, vname)}`, p);
        if (fields.length !== p.elems.length) {
          return this.err('E0212', `variant '${vname}' has ${fields.length} field(s), pattern has ${p.elems.length}`, p);
        }
        let irrefutable = true;
        p.elems.forEach((sp, i) => {
          const sub = { all: false, variants: new Set(), bools: new Set() };
          this.pattern(sp, fields[i], sub);
          info.invalid ||= sub.invalid;
          irrefutable &&= sub.all;
        });
        if (irrefutable) info.variants.add(vname);
        return;
      }
      // A pattern kind with no case here is not a pattern that matches nothing. `info` is what
      // decides exhaustiveness and which names an arm binds, and leaving it untouched lets the
      // arm be judged by answers it never earned - an unknown kind would read as a partial
      // pattern whose bindings are missing. The pattern kinds are closed in the parser, so
      // reaching this line means one was added and the checker was not told.
      default:
        throw new Error(`the checker has no case for a '${p?.type}' pattern at ${typeof this.file === 'string' ? this.file : (this.file?.path ?? '<unknown file>')}:${p?.line ?? 0}:${p?.col ?? 0}; add one, because an unchecked pattern is judged by the info it left behind`);
    }
  }

  patMismatch(st, what, p) {
    const deref = st.k === 'ref' && st.inner.k !== 'named' ? `; match on the value behind the reference instead (write *name)` : '';
    this.err('E0212', `${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what} pattern cannot match ${ty.show(st)}${deref}`, p);
  }

  // After a type error, still declare names so later uses don't cascade into "unknown name".
  bindAll(p) {
    if (!p || typeof p !== 'object') return;
    if (p.type === 'BindingPattern') this.declare(p.name, ERR, false, p);
    for (const k of ['alts', 'elems']) if (p[k]) p[k].forEach((x) => this.bindAll(x));
  }
}

// Levenshtein with adjacent transposition (optimal string alignment): the commonest typo of
// all, two letters swapped, costs 1 instead of 2.
// Is `b` a name a reader could have meant by `a`? Edit distance alone misses the pairs that
// actually get typed: `read_to_string` is five edits from `read_text`, but it is the same
// opening word and the same intent, and no suggestion is worse than a wrong one. A shared
// opening (four letters, or six and the same first word) or a shared `_`-separated word counts.
function nameNear(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const d = editDistance(a, b);
  if (d <= 2) return true;
  if (d <= Math.floor(Math.max(a.length, b.length) / 3)) return true;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  const words = (s) => s.split('_').filter((w) => w.length > 2);
  const wa = words(a), wb = words(b);
  return (p >= 4 && wa.some((w) => wb.includes(w))) || (p >= 6 && wa[0] === wb[0]);
}

// Longest common subsequence, used only to rank suggestions: the candidate that keeps the most
// of the name in order is the one the reader most likely meant (`read_text` over `read_link`
// for `read_to_string`).
function lcsLength(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(row[j], row[j - 1]);
      prev = keep;
    }
  }
  return row[b.length];
}

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// std/ is optional, but a std/ file that is present and broken is not: say so, once per
// process, before the check turns it into a pile of unknown-type and unknown-function
// errors. Reported here rather than at import time so that it lands in the process that
// actually checks something, and so `ruu --version` and `ruu fmt` stay quiet.
let stdProblemsReported = false;
function reportStdProblems() {
  if (stdProblemsReported) return;
  stdProblemsReported = true;
  for (const p of [PRELUDE_PROBLEM, SIGNATURES_PROBLEM]) if (p) process.stderr.write(`ruu: ${p}\n`);
}

export function check(program, opts = {}) {
  reportStdProblems();
  program = withPrelude(program);
  return new Checker(opts).run(program);
}

export function checkSource(src, opts = {}) {
  return check(parse(src), opts);
}
