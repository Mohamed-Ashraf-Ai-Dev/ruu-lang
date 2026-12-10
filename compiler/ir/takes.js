// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Copy elision at the last use of a local.
//
// Ruu copies a copy-type value everywhere it is bound, assigned, passed or matched, and a
// copy type that holds itself (enum List { Nil, Cons(int32, List) }) makes that copy cost
// the whole tail, so building and walking such a list is quadratic. Most of those copies
// cannot be observed. Once a local is dead, nothing can read the value through it again,
// and the only write left to it is an assignment that rebinds the name rather than writing
// into the value, so the consumer of the read may take the value itself. This pass finds
// exactly those reads and marks the source expression with `$owned`; every backend reads
// that mark at its copy sites and skips the copy.
//
// Dead is decided by a backward liveness analysis over the function's control flow, so a
// name that is re-assigned in a loop (`l = List::Cons(i, l)`) is dead at the read that
// feeds the assignment, while a name read again after the site is not. A name is never
// taken when it is declared twice in the function (shadowing), captured by a closure or
// mentioned inside one, borrowed anywhere, or named in a contract. Only aggregate copy
// types are marked (structs, enums, tuples, arrays and optionals built from copy types),
// so no buffer, reference or trait object is ever shared this way.

import { isCopyType, hasConcurrencyHandle } from '../semantic/ownership.js';

// Node keys that hold resolved types, resolved call targets and capture records rather
// than child expressions.
const META = new Set(['ty', 'resolved', 'resolvedSegs', 'method', 'instance', 'file', 'captures', 'sig', 'env', 'parent', 'concrete']);

const MAX_DEPTH = 400;
const EXIT = -1;

// Every node object under `root`, in source order, without descending into a closure body
// (that body runs later, in its own scope, and is handled through the capture check).
//
// A tree deeper than MAX_DEPTH is never cut short silently: that would hide reads from the
// liveness analysis, so the walk gives up and the whole function keeps its copies.
function eachNode(root, fn, depth = 0, intoClosures = false) {
  if (!root || typeof root !== 'object') return;
  if (depth > MAX_DEPTH) throw new UnsupportedStatement('a tree deeper than the walk limit');
  if (Array.isArray(root)) {
    for (const x of root) eachNode(x, fn, depth + 1, intoClosures);
    return;
  }
  // A plain object without a node type (an interpolation part, a struct literal field) can
  // still hold expressions, so it is walked too; only typed nodes are handed to `fn`. That
  // keeps the walk complete over the AST without a list of the wrapper shapes.
  const typed = typeof root.type === 'string';
  if (typed) fn(root);
  if (typed && root.type === 'Closure' && !intoClosures) return;
  for (const [k, v] of Object.entries(root)) {
    if (META.has(k)) continue;
    // A call's `target` is a resolved callee record, not an expression; an assignment's
    // `target` is the place being written, and a write into a field is a use of it.
    if (k === 'target' && root.type === 'Call') continue;
    if (v && typeof v === 'object') eachNode(v, fn, depth + 1, intoClosures);
  }
}

// The names a pattern binds.
function patternNames(p, out) {
  if (!p || typeof p !== 'object') return out;
  if (p.type === 'BindingPattern') { if (typeof p.name === 'string') out.add(p.name); return out; }
  if (p.type === 'TuplePattern' || p.type === 'VariantPattern' || p.type === 'OptionalPattern') {
    for (const el of p.elems ?? []) patternNames(el, out);
    return out;
  }
  if (p.type === 'OrPattern') { for (const alt of p.alts ?? []) patternNames(alt, out); return out; }
  return out;
}

function pathName(n) {
  return n && n.type === 'Path' && n.segments?.length === 1 && typeof n.segments[0] === 'string' ? n.segments[0] : null;
}

// A value of this type is copied by the backends, so taking it instead is worth a mark.
// Only copy types are taken: a Vec owns a buffer the callee may free, and a trait object
// owns its payload, so both keep their copies.
export function takesValue(ty, env) {
  if (!ty) return false;
  if (ty.k !== 'named' && ty.k !== 'tuple' && ty.k !== 'array' && ty.k !== 'opt') return false;
  if (ty.k === 'named' && ty.name === 'Vec') return false;
  return isCopyType(ty, env);
}

// A move type (a struct or enum that owns, say, a Vec) never satisfies takesValue, so a
// match on one cloned the whole value even at the last use of the scrutinee. A by-value
// read of a move-typed local is itself a move: the checker rejects any later use of the
// local (and of any place the value was moved out of), so after the last use nothing can
// observe whether the consumer took the value or copied it. Mark those reads too; every
// backend reads the same mark, so the interpreter and the backends change together.
// Concurrency handles are the exception: their clone is refcounted (cloneSender,
// cloneAtomic), not a data copy, so they keep their copies.
export function movesValue(ty, env) {
  if (!ty) return false;
  if (ty.k !== 'named' && ty.k !== 'tuple' && ty.k !== 'array' && ty.k !== 'opt') return false;
  if (takesValue(ty, env)) return false; // already handled, and a copy type is never a move
  return !hasConcurrencyHandle(ty, env);
}

class UnsupportedStatement extends Error {
  constructor(type) { super(`copy elision: '${type}' is not a statement this pass knows`); }
}

// One node per statement, and per branch of if/while/loop/for/match, carrying the names it
// reads (`uses`) and the names it binds whole (`defs`). Expressions inside a statement are
// one node: a name read anywhere in it counts as read there, which is what keeps a name
// read later in the same statement alive.
class Builder {
  constructor() { this.steps = []; this.loops = []; this.matchArms = new Map(); }

  step(owner, uses, defs) {
    const i = this.steps.length;
    this.steps.push({ owner, uses, defs, succ: [], occ: [] });
    return i;
  }

  // A statement becomes two nodes, the reads and then the bindings, so that a back edge to
  // the statement (a loop) does not make the read look live after the write that kills it:
  // `l = List::Cons(i, l)` reads `l` and then binds it, and the value read is dead once the
  // new one is stored.
  add(owner, nodes, defNames, next) {
    const uses = new Set();
    const defs = new Set(defNames);
    const targets = new Set();
    for (const n of nodes) if (n.type === 'Assign' && n.target && n.op === '=') targets.add(n.target);
    for (const n of nodes) {
      if (n.type === 'Assign' && n.op === '=') {
        const name = pathName(n.target);
        if (name !== null) defs.add(name);
      } else if (n.type === 'Let') {
        if (typeof n.name === 'string') defs.add(n.name);
        patternNames(n.pattern, defs);
      } else if (n.type === 'Match') {
        for (const a of n.arms ?? []) patternNames(a.pattern, defs);
      }
    }
    for (const n of nodes) {
      const name = pathName(n);
      if (name !== null && !targets.has(n)) uses.add(name);
    }
    const entry = this.step(owner, uses, new Set());
    const tail = this.step(owner, new Set(), defs);
    this.steps[entry].succ = [tail];
    this.steps[tail].succ = next === null ? [] : [next];
    const occ = this.steps[entry].occ;
    for (const n of nodes) {
      if (n.type === 'Path' && n.kind === 'var' && pathName(n) !== null && !targets.has(n)) occ.push(n);
    }
    return { entry, tail };
  }

  nodesOf(node) {
    const out = [];
    eachNode(node, (n) => out.push(n));
    return out;
  }

  // Linearize backwards: the entry step of `node` when control flows on to `next`.
  linearize(node, next) {
    if (!node || typeof node !== 'object') return next;
    switch (node.type) {
      case 'Block': case 'UnsafeBlock': case 'AtomicBlock': {
        if (node.type !== 'Block') return this.linearize(node.body, next);
        let entry = node.tail ? this.linearizeExpr(node.tail, next) : next;
        const stmts = node.stmts ?? [];
        for (let i = stmts.length - 1; i >= 0; i--) entry = this.linearize(stmts[i], entry);
        return entry;
      }
      case 'ExprStmt': {
        // `if c { ... }` or `match x { ... }` written as a statement is control flow, not one
        // lump: a name read in one branch is not read by the other.
        const e = node.expr;
        if (e && (e.type === 'If' || e.type === 'Match' || e.type === 'Block' || e.type === 'UnsafeBlock' || e.type === 'AtomicBlock')) return this.linearize(e, next);
        return this.add(node, this.nodesOf(node), [], next).entry;
      }
      case 'Let': case 'Assert': case 'Verify': {
        return this.add(node, this.nodesOf(node), [], next).entry;
      }
      case 'Return': {
        return this.add(node, this.nodesOf(node), [], EXIT).entry;
      }
      case 'Break': case 'Continue': {
        const loop = this.loops[this.loops.length - 1];
        const i = this.step(node, new Set(), new Set());
        this.steps[i].succ = [node.type === 'Break' ? (loop ? loop.breakTo : EXIT) : (loop ? loop.continueTo : EXIT)];
        return i;
      }
      case 'If': {
        const cond = this.add(node, this.nodesOf(node.cond), [], null);
        const thenI = this.linearize(node.then, next);
        const elseI = node.otherwise ? this.linearize(node.otherwise, next) : next;
        this.steps[cond.tail].succ = [thenI, elseI];
        return cond.entry;
      }
      case 'Match': {
        const scrut = this.add(node, this.nodesOf(node.scrutinee), [], null);
        const entries = [];
        const armInfo = [];
        this.matchArms.set(node, armInfo);
        for (const arm of node.arms ?? []) {
          const bindDefs = new Set();
          patternNames(arm.pattern, bindDefs);
          const bodyI = this.linearizeExpr(arm.body, next);
          const bind = this.add(arm, arm.guard ? this.nodesOf(arm.guard) : [], [...bindDefs], bodyI);
          entries.push(bind.entry);
          armInfo.push({ entry: bind.entry, binds: bindDefs.size > 0 });
        }
        this.steps[scrut.tail].succ = entries.length ? entries : [next];
        return scrut.entry;
      }
      case 'While': {
        const cond = this.add(node, this.nodesOf(node.cond), [], null);
        this.loops.push({ breakTo: next, continueTo: cond.entry });
        const bodyI = this.linearize(node.body, cond.entry);
        this.loops.pop();
        this.steps[cond.tail].succ = [bodyI, next];
        return cond.entry;
      }
      case 'Loop': {
        const headI = this.step(node, new Set(), new Set());
        this.loops.push({ breakTo: next, continueTo: headI });
        const bodyI = this.linearize(node.body, headI);
        this.loops.pop();
        this.steps[headI].succ = [bodyI];
        return headI;
      }
      case 'For': {
        const iter = this.add(node, this.nodesOf(node.iter), typeof node.name === 'string' ? [node.name] : [], null);
        this.loops.push({ breakTo: next, continueTo: iter.entry });
        const bodyI = this.linearize(node.body, iter.entry);
        this.loops.pop();
        this.steps[iter.tail].succ = [bodyI, next];
        return iter.entry;
      }
      default: throw new UnsupportedStatement(node.type);
    }
  }

  // An expression in tail position. A block or a branch there is still control flow, so it
  // is linearized rather than lumped into the statement that contains it.
  linearizeExpr(node, next) {
    if (!node || typeof node !== 'object') return next;
    if (node.type === 'Block' || node.type === 'If' || node.type === 'Match' || node.type === 'UnsafeBlock' || node.type === 'AtomicBlock') return this.linearize(node, next);
    return this.add(node, this.nodesOf(node), [], next).entry;
  }
}

function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

// Backward liveness: what each step must keep alive before it runs.
function liveness(steps) {
  const liveIn = steps.map(() => new Set());
  const liveOut = steps.map(() => new Set());
  let changed = true;
  let rounds = 0;
  while (changed && rounds++ < 500) {
    changed = false;
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      const out = new Set();
      for (const j of s.succ) if (j !== EXIT && j >= 0 && steps[j]) for (const n of liveIn[j]) out.add(n);
      const inSet = new Set(s.uses);
      for (const n of out) if (!s.defs.has(n)) inSet.add(n);
      if (!sameSet(out, liveOut[i]) || !sameSet(inSet, liveIn[i])) {
        liveOut[i] = out;
        liveIn[i] = inSet;
        changed = true;
      }
    }
  }
  return { liveIn, liveOut };
}

export function markTakes(program, env) {
  for (const item of program.items) {
    if (item.type !== 'Fn' || !item.body) continue;
    try {
      takeInFn(item, env);
    } catch (e) {
      // An unknown statement shape leaves the function exactly as it was: no mark is
      // better than a wrong one.
      if (!(e instanceof UnsupportedStatement)) throw e;
    }
  }
  return program;
}

function takeInFn(f, env) {
  const body = f.body;
  const declared = new Map();
  const bump = (name) => { if (typeof name === 'string') declared.set(name, (declared.get(name) ?? 0) + 1); };
  for (const p of f.params ?? []) bump(p.name);

  const nodes = [];
  eachNode(body, (n) => nodes.push(n));
  for (const n of nodes) {
    if (n.type === 'Let') {
      bump(n.name);
      for (const name of patternNames(n.pattern, new Set())) bump(name);
    } else if (n.type === 'For') bump(n.name);
    else if (n.type === 'Match') {
      // Sibling arms are disjoint scopes: a name bound by several arms is one declaration here.
      const armNames = new Set();
      for (const a of n.arms ?? []) patternNames(a.pattern, armNames);
      for (const name of armNames) bump(name);
    }
  }

  // Names that keep their copies whatever liveness says.
  const blocked = new Set();
  for (const [name, count] of declared) if (count > 1) blocked.add(name); // shadowed
  eachNode(body, (n) => {
    if (n.type !== 'Closure') return;
    for (const c of n.captures ?? []) if (typeof c?.name === 'string') blocked.add(c.name);
    // Every name mentioned anywhere in the body, including inside closures nested in it:
    // the capture record of the outer closure is not relied on to list those.
    eachNode(n.body, (m) => {
      const name = pathName(m);
      if (name !== null) blocked.add(name);
      if (m.type === 'Let' && typeof m.name === 'string') blocked.add(m.name);
    }, 0, true);
  });
  for (const n of nodes) if (n.type === 'Borrow') { const name = pathName(n.operand); if (name !== null) blocked.add(name); }
  for (const e of [...(f.requires ?? []), ...(f.ensures ?? [])]) {
    eachNode(e, (n) => { const name = pathName(n); if (name !== null) blocked.add(name); });
  }

  const builder = new Builder();
  const entry = builder.linearize(body, EXIT);
  if (entry === EXIT) return;
  const steps = builder.steps;
  const { liveIn, liveOut } = liveness(steps);

  // A node that the IR happens to share between two places must not be taken twice.
  const shared = new Set();
  const seen = new Set();
  for (const s of steps) {
    for (const n of s.occ) {
      if (seen.has(n)) shared.add(n);
      seen.add(n);
    }
  }

  // A value this function has just built cannot be reached from anywhere else yet, so the
  // copy a binding, argument or field store would make of it is redundant too.
  for (const n of nodes) {
    // A move-type aggregate built here is just as private as a copy-type one: a struct holding a
    // Vec is not a copy type, so the copy-type test alone left every freshly built literal of that
    // shape to be cloned by the consumer - the `var x = In { v: Vec::new() }; return Out { inner: x }`
    // shape paid one block per call for a copy of a value that was already nobody else's.
    if (!takesValue(n.ty, env) && !movesValue(n.ty, env)) continue;
    if (n.type === 'StructLit' || n.type === 'TupleLit' || n.type === 'ArrayLit') n.$owned = true;
    else if (n.type === 'Call' && n.callee?.kind === 'variant') n.$owned = true;
  }

  const marks = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const done = new Set();
    for (let k = s.occ.length - 1; k >= 0; k--) {
      const n = s.occ[k];
      const name = pathName(n);
      if (name === null || done.has(name)) continue;
      done.add(name); // only the last read of the name in this statement can be its last use
      if (blocked.has(name) || !declared.has(name)) continue;
      if (liveOut[i].has(name)) {
        // A match consumes its scrutinee only through the bindings of the arm that matches.
        // If the name is dead on entry to every arm that binds something, the bindings may
        // take the payload even when an arm without bindings (a `Nil =>` that loops back to
        // the same match) still reads the name afterwards.
        const arms = s.owner?.type === 'Match' && n === s.owner.scrutinee ? builder.matchArms.get(s.owner) : null;
        if (!arms || arms.some((a) => a.binds && liveIn[a.entry].has(name))) continue;
      }
      if (shared.has(n)) continue;
      if (!takesValue(n.ty, env) && !movesValue(n.ty, env)) continue;
      n.$owned = true;
      marks.push({ i, name });
    }
  }
  checkMarks(steps, marks);
}

// ---- a second look at every mark -------------------------------------------------------------
// The mark is decided by the backward fixpoint above, and a wrong mark is invisible to everything
// downstream: the call-site guard in the llvm backend asks "is this argument marked $owned", so a
// mark that should not be there answers its own question. Measured 2026-12-10: with the live-out
// guard in this file disabled, that guard stayed silent and the build succeeded.
//
// So each mark is re-checked by a different question: can the CFG REACH, from the step that carries
// the mark, a step that reads the name - stopping at a step that re-defines it, because a read after
// a re-definition reads the new value. That is a forward reachability search over the same edges,
// with no fixpoint and no liveIn/liveOut, so it does not inherit a fixpoint that stopped early: the
// liveness loop above gives up after 500 rounds and says nothing when it does, and a truncated
// fixpoint is exactly the failure this catches.
//
// WHAT IT SHARES, stated because it is the difference between a check and a second opinion: it reads
// the per-step use and def sets, the same def-use map the fixpoint runs on. A wrong use set therefore
// makes both agree. It catches a wrong transfer function, wrong successors and a truncated fixpoint;
// it does not catch a use set that is wrong the same way for both. And if the walk and the fixpoint
// are wrong in the same way it stays green - acceptable because they are different questions, not a
// proof of correctness.
//
// The third computation, below, removes most of that: it recomputes reads and defs from the AST, so a
// use set that omits a read makes the two looks disagree. What all three still share is the
// successor edges, and that is the least dangerous shared input here for a reason worth writing
// down: the same edges drive code generation. A wrong edge set does not quietly make liveness wrong
// - it emits code that runs the wrong blocks, and every conformance program and every fixture would
// see that before any liveness question came up. So the dependency they share is covered by being
// shared with the thing that produces the output, which is not true of the use set.
//
// NO MAJORITY VOTE. Two-out-of-three sounds reasonable and is a trap: the pair that agrees may be
// the pair that shares an input. Any read found by any look refuses the build, and the message says
// which looks found it and which did not.
const BODY_STMTS = new Set(['Block', 'UnsafeBlock', 'AtomicBlock']);
function sourceReads(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const x of node) sourceReads(x, out); return out; }
  const t = node.type;
  if (BODY_STMTS.has(t)) return out;
  if (t === 'If') { sourceReads(node.cond, out); return out; }
  if (t === 'While') { sourceReads(node.cond, out); return out; }
  if (t === 'For') { sourceReads(node.iter, out); return out; }
  if (t === 'Match') { sourceReads(node.scrutinee, out); return out; }
  if (t === 'Loop') return out;
  if (t === 'Closure') return out;
  if (t === 'Assign') {
    if (node.op !== '=' || pathName(node.target) === null) sourceReads(node.target, out);
    sourceReads(node.value ?? node.expr, out);
    return out;
  }
  if (t === 'Path') { const nm = pathName(node); if (nm !== null && node.kind === 'var') out.add(nm); return out; }
  for (const [k, v] of Object.entries(node)) {
    if (META.has(k)) continue;
    if (k === 'target' && t === 'Call') continue;
    if (v && typeof v === 'object') sourceReads(v, out);
  }
  return out;
}

// The reads of a statement belong to the FIRST step that carries it. The builder splits a statement
// into a reads step and a bindings step, and both name the same AST node as their owner, so a reader
// that asks the owner for its reads answers the same thing twice - and the second answer lands after
// the statement's own bindings, which is where a walk reports a read that already happened.
function firstStepOfOwner(steps) {
  const first = new Map();
  for (let i = 0; i < steps.length; i++) {
    const o = steps[i].owner;
    if (o && !first.has(o)) first.set(o, i);
  }
  return first;
}

function sourceDefs(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const x of node) sourceDefs(x, out); return out; }
  // A statement written as an expression (`cur = cur + 1` is an ExprStmt over an Assign) binds the
  // name at the statement it wraps, not at the wrapper. A reader that stops at the wrapper sees no
  // def, walks straight past the assignment, and reports the read that comes AFTER it as a read of
  // the value before it - which is how this reader first disagreed with the fixpoint on text::words.
  if (node.type === 'ExprStmt') { sourceDefs(node.expr, out); return out; }
  if (BODY_STMTS.has(node.type)) { if (node.tail) sourceDefs(node.tail, out); return out; }
  if (node.type === 'Let') {
    if (typeof node.name === 'string') out.add(node.name);
    patternNames(node.pattern, out);
  } else if (node.type === 'Assign' && node.op === '=') {
    const nm = pathName(node.target);
    if (nm !== null) out.add(nm);
  } else if (node.type === 'For' && typeof node.name === 'string') out.add(node.name);
  else if (node.type === 'Match') for (const a of node.arms ?? []) patternNames(a.pattern, out);
  return out;
}

function walkForRead(steps, from, name, readsOf, defsOf) {
  const seen = new Set([from]);
  const queue = [...(steps[from]?.succ ?? [])];
  while (queue.length) {
    const j = queue.shift();
    if (j === EXIT || j < 0 || !steps[j] || seen.has(j)) continue;
    seen.add(j);
    if (readsOf(j).has(name)) return j;
    if (defsOf(j).has(name)) continue;
    for (const k of steps[j].succ) if (!seen.has(k)) queue.push(k);
  }
  return -1;
}

function checkMarks(steps, marks) {
  for (const m of marks) {
    const seen = new Set([m.i]);
    const queue = [...(steps[m.i]?.succ ?? [])];
    let hit = -1;
    while (queue.length && hit < 0) {
      const j = queue.shift();
      if (j === EXIT || j < 0 || !steps[j] || seen.has(j)) continue;
      seen.add(j);
      const st = steps[j];
      if (st.uses.has(m.name)) { hit = j; break; }
      if (st.defs.has(m.name)) continue; // a read past this point reads the new value
      for (const k of st.succ) if (!seen.has(k)) queue.push(k);
    }
    const first = firstStepOfOwner(steps);
    const readsOf = (j) => (first.get(steps[j].owner) === j ? sourceReads(steps[j].owner) : new Set());
    const defsOf = (j) => sourceDefs(steps[j].owner);
    const viaAst = walkForRead(steps, m.i, m.name, readsOf, defsOf);
    if (hit < 0 && viaAst < 0) continue;
    const say = (v) => (v < 0 ? 'no read' : `a read at step ${v}`);
    throw new Error(`last-use mark is wrong for '${m.name}': the liveness fixpoint reported it dead after step ${m.i}; the walk over the per-step sets reports ${say(hit)}; the walk over the source shape reports ${say(viaAst)}. ` +
      `A mark that takes a value while it is still readable is a use-after-move in the generated code. ` +
      (hit >= 0 && viaAst >= 0 ? 'Both looks found the read, so the fixpoint is the one to distrust.'
        : hit >= 0 ? 'The looks disagree: the per-step set found a read the source shape does not have.'
          : 'The looks disagree: the per-step set is missing a read the source shape has, which is the dangerous direction - distrust the set.'));
  }
}
