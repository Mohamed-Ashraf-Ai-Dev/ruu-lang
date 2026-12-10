// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Optimization passes over the Ruu IR.
//
// Three passes, each a real rewrite that keeps the program's meaning:
//
//   1. constant folding      evaluate operator trees whose operands are all literals.
//                            Folding uses the reference interpreter's own operator
//                            semantics (checked arithmetic, exact decimals, string
//                            concat), so a folded constant is exactly what the program
//                            would have computed. A fold that would trap is left alone.
//   2. constant propagation  replace reads of a `let` that is bound to a literal and
//                            never assigned with that literal.
//   3. dead code elimination remove statements after a `return`/`break`/`continue`,
//                            bindings that are never read and cannot have effects,
//                            `if` on a constant condition, and `while false`.
//   4. block flattening      a collapsed branch or loop leaves a block inside a block;
//                            splicing it into the parent keeps scoping the same.
//
// The passes run before interpretation, so their output is what the reference
// interpreter executes. `ruu run --emit-ir` prints the result.

import { Interp } from '../interpreter/interpreter.js';
import { bindEnv } from './env.js';
import { markTakes } from './takes.js';

const SHARED = new Set(['ty', 'resolved', 'resolvedSegs', 'method', 'instance', 'file']);
const LITERALS = new Set(['IntLit', 'FloatLit', 'DecimalLit', 'StringLit', 'BoolLit', 'NoneLit']);

export function optimize(unit, opts = {}) {
  const stats = { folded: 0, propagated: 0, droppedStatements: 0, droppedBindings: 0, branches: 0, loops: 0 };
  const folder = new Folder();
  let program = unit.program;
  program = mapBodies(program, (e) => fold(e, folder, stats));
  // Propagation and folding are run to a fixed point rather than once each, because a const is a
  // program-level read of a value: folding `const B = A + 1` to 6 is what makes a third const read B
  // as a literal, and a read of a const inside an `if` only becomes an `if` on a literal - the form
  // the dead-arm drop already handles for every backend - once the read is gone. Four rounds is more
  // than a chain of consts needs and is bounded so a pathological program cannot loop here.
  for (let round = 0; round < 4; round++) {
    const assigned = assignments(program);
    const consts = constValues(program);
    program = mapBodies(program, (e) => new Propagator(assigned, stats, consts).run(e));
    program = mapBodies(program, (e) => dce(e, stats));
    program = mapBodies(program, (e) => fold(e, folder, stats));
  }
  program = mapBodies(program, flattenBlocks);
  const env = bindEnv(unit.env, program);
  // Last, on the code that will run: a read whose local is dead may hand its value over
  // instead of copying it (compiler/ir/takes.js). Every backend reads the mark.
  markTakes(program, env);
  return { program, env, stats };
}

function mapBodies(program, f) {
  return {
    ...program,
    items: program.items.map((it) => {
      if (it.type === 'Fn') {
        return { ...it, requires: it.requires.map(f), ensures: it.ensures.map(f), body: it.body ? f(it.body) : null };
      }
      if (it.type === 'Const'||it.type==='GlobalVar') return { ...it, value: f(it.value) };
      return it;
    }),
  };
}

function children(node) {
  return Object.entries(node).filter(([k, v]) => !SHARED.has(k) && v && typeof v === 'object');
}

// Rebuilds a node bottom-up: children first, then `fn` may replace it.
function rewrite(node, fn) {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((x) => rewrite(x, fn));
  let out = node;
  for (const [k, v] of children(node)) {
    const nv = rewrite(v, fn);
    if (nv !== v) { if (out === node) out = { ...node }; out[k] = nv; }
  }
  const replaced = fn(out);
  return replaced === undefined ? out : replaced;
}

// ---- pass 1: constant folding ----

class Folder {
  constructor() {
    // A bare interpreter, used only for its operator semantics.
    this.interp = new Interp({ type: 'Program', items: [] }, { fns: new Map(), structs: new Map(), enums: new Map(), methods: new Map() }, () => {});
  }

  // The value of a constant expression, or undefined when it is not constant.
  value(e) {
    if (!e || typeof e !== 'object') return undefined;
    if (LITERALS.has(e.type)) {
      try { return this.interp.eval(e); } catch { return undefined; }
    }
    if (e.type === 'Unary' && isConst(e.operand)) {
      try { return this.interp.unary(e); } catch { return undefined; }
    }
    if (e.type === 'Cast' && isConst(e.expr)) {
      try { return this.interp.cast(e); } catch { return undefined; }
    }
    if (e.type === 'Binary' && isConst(e.left) && isConst(e.right) && !['&&', '||', '??'].includes(e.op)) {
      try { return this.interp.binop(e.op, this.interp.eval(e.left), this.interp.eval(e.right), e.left.ty, e); } catch { return undefined; }
    }
    return undefined;
  }
}

export function isConst(e) {
  if (!e || typeof e !== 'object') return false;
  if (LITERALS.has(e.type)) return true;
  if (e.type === 'Unary') return isConst(e.operand);
  if (e.type === 'Cast') return isConst(e.expr);
  if (e.type === 'Binary') return isConst(e.left) && isConst(e.right);
  return false;
}

// A literal node for a computed value, or null when the value has no literal form
// (decimals are left to the interpreter, which owns their exact representation).
function literal(v, ty, at) {
  if (typeof v === 'bigint') return { type: 'IntLit', value: v, ty, line: at.line, col: at.col, file: at.file };
  if (typeof v === 'boolean') return { type: 'BoolLit', value: v, ty, line: at.line, col: at.col, file: at.file };
  if (typeof v === 'string') return { type: 'StringLit', value: v, ty, line: at.line, col: at.col, file: at.file };
  if (typeof v === 'number') return { type: 'FloatLit', value: v, ty, line: at.line, col: at.col, file: at.file };
  return null;
}

function fold(node, folder, stats) {
  return rewrite(node, (n) => {
    if (n.type === 'Binary') {
      if (n.op === '??' && n.left && n.left.type === 'NoneLit') return n.right;
      // A propagated literal still carries its binding's optional type (`let o: ?int64 = 7`).
      // The unwrapped value has the `??` node's own type, and the interpreter reads operand
      // types off the nodes, so an enclosing `+` would otherwise see an optional.
      if (n.op === '??' && isConst(n.left) && n.left.type !== 'NoneLit') return n.ty ? { ...n.left, ty: n.ty } : n.left;
      if ((n.op === '&&' || n.op === '||') && n.left && n.left.type === 'BoolLit' && pure(n.right)) {
        const short = n.op === '&&' ? !n.left.value : n.left.value;
        if (short) { stats.folded++; return literal(n.op === '&&' ? false : true, n.ty, n); }
        // The other half of the same rule: when both sides are literals the operator has a value,
        // and leaving `true && true` unfolded is what made a const bool built from two consts
        // unrepresentable on the backends that need a literal.
        if (n.right.type === 'BoolLit') {
          stats.folded++;
          return literal(n.op === '&&' ? (n.left.value && n.right.value) : (n.left.value || n.right.value), n.ty, n);
        }
      }
      const v = folder.value(n);
      const lit = v === undefined ? null : literal(v, n.ty, n);
      if (lit) { stats.folded++; return lit; }
      return;
    }
    if ((n.type === 'Unary' || n.type === 'Cast') && isConst(n)) {
      const v = folder.value(n);
      const lit = v === undefined ? null : literal(v, n.ty, n);
      if (lit) { stats.folded++; return lit; }
      return;
    }
    if (n.type === 'If' && n.cond && n.cond.type === 'BoolLit') {
      stats.branches++;
      const branch = n.cond.value ? n.then : n.otherwise;
      return branch ?? { type: 'Block', stmts: [], tail: null, ty: n.ty, line: n.line, col: n.col };
    }
    if (n.type === 'While' && n.cond && n.cond.type === 'BoolLit' && !n.cond.value) {
      stats.loops++;
      return { type: 'Block', stmts: [], tail: null, ty: { k: 'unit' }, line: n.line, col: n.col };
    }
    return;
  });
}

// ---- pass 2: constant propagation ----

// Every name assigned anywhere in the program. A name that is assigned anywhere is never
// propagated, which is conservative and always sound.
function assignments(program) {
  const names = new Set();
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === 'Assign' && n.target && n.target.type === 'Path' && n.target.segments.length === 1) names.add(n.target.segments[0]);
    for (const [k, v] of Object.entries(n)) {
      if (SHARED.has(k)) continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(program);
  return names;
}

// Every name a pattern binds. A binding that is not folded still hides an outer constant of
// the same name, so the propagator has to know about it.
function boundNames(p, out = []) {
  if (!p || typeof p !== 'object') return out;
  if (Array.isArray(p)) { for (const x of p) boundNames(x, out); return out; }
  if (p.type === 'BindingPattern' && typeof p.name === 'string') out.push(p.name);
  for (const v of Object.values(p)) if (v && typeof v === 'object') boundNames(v, out);
  return out;
}

// The value of every const whose initializer folded to a literal. A const is read-only and
// program-scoped, so a read of it is a read of its value - the same rule the propagator already
// applies to an immutable `let`, applied to the one binding that cannot be assigned at all. This is
// the whole of the const-from-const fix: it happens once, here, and every backend inherits it.
function constValues(program) {
  const m = new Map();
  for (const it of program.items) {
    if (it.type === 'Const' && it.value && LITERALS.has(it.value.type)) m.set(it.name, it.value);
  }
  return m;
}

class Propagator {
  constructor(assigned, stats, consts = new Map()) {
    this.assigned = assigned;
    this.stats = stats;
    this.consts = consts;
    this.scopes = [];
  }

  // A body is a block, but contracts and const values are plain expressions.
  run(body) {
    if (!body || typeof body !== 'object') return body;
    if (body.type === 'Block') return this.block(body);
    return this.expr(body);
  }

  lookup(name) {
    // A local shadows a const of the same name, including a local that is not folded itself.
    for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    return this.consts.get(name) ?? null;
  }

  block(b) {
    this.scopes.push(new Map());
    const stmts = b.stmts.map((s) => this.stmt(s));
    const tail = b.tail ? this.expr(b.tail) : b.tail;
    this.scopes.pop();
    return { ...b, stmts, tail };
  }

  stmt(s) {
    if (s.type === 'Let') {
      const init = s.init ? this.expr(s.init) : s.init;
      // A pattern binding names several values at once; nothing here folds it.
      const top = this.scopes[this.scopes.length - 1];
      if (s.pattern) { for (const n of boundNames(s.pattern)) top.set(n, null); return { ...s, init }; }
      // Any `let` hides an outer constant of the same name; only a literal one is folded.
      if (init && LITERALS.has(init.type) && !s.mutable && !s.shield && !this.assigned.has(s.name)) top.set(s.name, init);
      else top.set(s.name, null);
      return { ...s, init };
    }
    if (s.type === 'ExprStmt') return { ...s, expr: this.expr(s.expr) };
    if (s.type === 'Return') return { ...s, value: s.value ? this.expr(s.value) : s.value };
    if (s.type === 'While') return { ...s, cond: this.expr(s.cond), body: this.block(s.body) };
    if (s.type === 'Loop') return { ...s, body: this.block(s.body) };
    if (s.type === 'For') {
      const iter = this.expr(s.iter);
      this.scopes.push(new Map([[s.name, null]]));
      const body = this.block(s.body);
      this.scopes.pop();
      return { ...s, iter, body };
    }
    if (s.type === 'Assert' || s.type === 'Verify') {
      return { ...s, cond: this.expr(s.cond), message: s.message ? this.expr(s.message) : s.message };
    }
    return s;
  }

  expr(e) {
    if (!e || typeof e !== 'object') return e;
    if (Array.isArray(e)) return e.map((x) => this.expr(x));
    if (e.type === 'Path' && e.segments.length === 1) {
      const c = this.lookup(e.segments[0]);
      // A plain literal is not the boxed representation of a present optional.
      // Keep the binding read so every consumer receives the same ?T value.
      if (c && !(e.ty?.k === 'opt' && c.type !== 'NoneLit')) {
        this.stats.propagated++;
        return { ...c, ty: e.ty ?? c.ty, line: e.line, col: e.col };
      }
      return e;
    }
    if (e.type === 'Block') return this.block(e);
    if (e.type === 'UnsafeBlock' || e.type === 'AtomicBlock') return { ...e, body: this.block(e.body) };
    if (e.type === 'Closure') {
      this.scopes.push(new Map((e.params ?? []).map((p) => [p.name, null])));
      const body = this.expr(e.body);
      this.scopes.pop();
      return { ...e, body };
    }
    if (e.type === 'Match') {
      return {
        ...e,
        scrutinee: this.expr(e.scrutinee),
        arms: e.arms.map((a) => {
          this.scopes.push(new Map(boundNames(a.pattern).map((n) => [n, null])));
          const arm = { ...a, guard: a.guard ? this.expr(a.guard) : a.guard, body: this.expr(a.body) };
          this.scopes.pop();
          return arm;
        }),
      };
    }
    if (e.type === 'If') {
      const cond = this.expr(e.cond);
      const then = this.block(e.then);
      const otherwise = e.otherwise ? (e.otherwise.type === 'If' ? this.expr(e.otherwise) : this.block(e.otherwise)) : null;
      return { ...e, cond, then, otherwise };
    }
    const out = { ...e };
    for (const [k, v] of children(e)) out[k] = this.expr(v);
    return out;
  }
}

// ---- pass 3: dead code elimination ----

// Expressions that cannot print, trap, call or move anything.
export function pure(e) {
  if (!e || typeof e !== 'object') return true;
  if (LITERALS.has(e.type)) return true;
  if (e.type === 'Binary') return ['==', '!=', '<', '>', '<=', '>=', '&&', '||', '|', '&', '^'].includes(e.op) && pure(e.left) && pure(e.right);
  if (e.type === 'Unary') return e.op !== '-' && pure(e.operand);
  if (e.type === 'Cast') return false; // a cast can trap on a value that does not fit
  if (e.type === 'Paren') return pure(e.expr);
  if (e.type === 'Path') return true;
  if (e.type === 'Field') return pure(e.object);
  if (e.type === 'TupleLit' || e.type === 'ArrayLit') return e.elems.every(pure);
  if (e.type === 'StructLit') return e.fields.every((f) => pure(f.value));
  return false;
}

function references(node, out) {
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === 'Path' && n.segments.length === 1) out.add(n.segments[0]);
    for (const [k, v] of Object.entries(n)) {
      if (SHARED.has(k)) continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(node);
  return out;
}

const TERMINATORS = new Set(['Return', 'Break', 'Continue']);

function dce(node, stats) {
  return rewrite(node, (n) => {
    if (n.type !== 'Block') return;
    let stmts = n.stmts;
    // Everything after a terminator is unreachable.
    const end = stmts.findIndex((s) => TERMINATORS.has(s.type));
    if (end >= 0 && end < stmts.length - 1) {
      stats.droppedStatements += stmts.length - 1 - end;
      stmts = stmts.slice(0, end + 1);
    }
    // Bindings nobody reads afterwards and whose initialiser cannot have an effect.
    const kept = [];
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      if (s.type === 'Let' && s.init && !s.shield && !s.pattern && pure(s.init)) {
        const after = references({ stmts: stmts.slice(i + 1), tail: n.tail }, new Set());
        if (!after.has(s.name)) { stats.droppedBindings++; continue; }
      }
      kept.push(s);
    }
    return kept === n.stmts ? undefined : { ...n, stmts: kept };
  });
}

// ---- pass 4: block flattening ----

// Statements that bring a name into scope. A block that declares nothing can be spliced
// into its parent without changing what any name means.
const DECLARES = new Set(['Let', 'Var', 'Fn', 'Const', 'Struct', 'Enum', 'Impl', 'Trait', 'TypeAlias']);

function declares(stmts) {
  return (stmts ?? []).some((s) => DECLARES.has(s.type));
}

function flattenBlocks(body) {
  return rewrite(body, (n) => {
    if (n.type !== 'Block') return;
    const stmts = [];
    let changed = false;
    for (const s of n.stmts ?? []) {
      if (s.type === 'Block' && !declares(s.stmts) && !s.tail) {
        stmts.push(...s.stmts);
        changed = true;
      } else {
        stmts.push(s);
      }
    }
    let tail = n.tail;
    if (tail && tail.type === 'Block' && !declares(tail.stmts)) {
      stmts.push(...tail.stmts);
      tail = tail.tail;
      changed = true;
    }
    return changed ? { ...n, stmts, tail } : undefined;
  });
}
