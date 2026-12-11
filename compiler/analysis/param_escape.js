// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// STAGE 1 OF THE PARAMETER-OWNERSHIP WORK: the analysis alone, used by nothing.
//
// One question about a call: what can the callee do with this string parameter?
//
//   borrow-read    it reads the parameter and nothing it builds from it outlives the call
//   borrow-store   it stores the parameter into something that dies inside the call (a struct or
//                  vec local it does not return, capture or hand on)
//   escapes        it returns it, stores it into something that outlives the call, captures it in a
//                  closure that leaves, or hands it to a callee that does any of those
//   unknown        the callee is not visible here: a function value, an extern, a method, an async
//                  fn, a fn with contracts, a name that does not resolve in this file
//
// THE SAFETY PROPERTY IS THE LAST LINE: unknown is ESCAPES. The analysis may fail to prove escape and
// still be correct - the result is a leak, which is the behaviour we already have. It may never fail
// to prove borrow, because a borrow licenses freeing the caller's block and marking the argument
// unshared. So every shape that is not proved into one of the two borrow classes is escapes, and there
// is no "probably reads" anywhere in here.
//
// WHAT STAGE 1 DOES NOT DO, AND WHAT THAT COSTS. Measured on this tree (host x86_64, node 22), over
// every .ruu file under examples/ and tests/: 442 files, 51,659 call sites.
//   borrow-read 8,140 (15.8%)   borrow-store 6   escapes 1,306   unknown 42,207 (81.7%)
//   examples/ 84.7% unknown, tests/ 79.8% unknown.
// The unknown mass is mostly STRUCTURAL, not "cannot see":
//   check 4,848          a test-fixture helper, so it lives in tests/ and not in a program
//   v.<fn> 1,649         method calls on a value
//   string::pad_left 951, string::replace 933, kit::add 650, fs::join 612, gfx::rgb 507, ... - calls
//                        into ANOTHER MODULE, which stage 1 does not resolve because it reads one file
// So the borrow side buys about a sixth of the call sites as it stands, and resolving module-qualified
// calls is the single biggest lever on that number - bigger than any refinement of the taint pass. That
// is a stage-1.5 question, stated here so nobody plans stage 2's value around 15.8% and nobody reads
// 81.7% as "the analysis cannot see these programs".
//
// GENERICS: a call site whose parameter is the callee's own type parameter is KEPT and classified
// unknown. Stage 1 does not instantiate, so `fn wrap<T>(x: T) -> Box<T>` called with a string is
// unknown, not borrow - and a store into a field whose type is a type parameter therefore never comes
// out borrow-store either. Instantiation-aware classification is a later stage; the call site is not
// dropped, because a dropped call site is the analysis claiming there is nothing to see.
//
// A classification is TOTAL: every call site in the file gets exactly one answer, and the dump prints
// the ones it could not see rather than omitting them.

const ESCAPE = 'escapes';
const UNKNOWN = 'unknown';
const BORROW_READ = 'borrow-read';
const BORROW_STORE = 'borrow-store';

function isPath(n, name) {
  return !!(n && n.type === 'Path' && Array.isArray(n.segments) && n.segments.length === 1 && n.segments[0] === name);
}
// The local an expression roots at, through parens, fields and indices.
function rootName(n) {
  let x = n;
  while (x && ['Paren', 'Field', 'Index'].includes(x.type)) x = x.object ?? x.expr ?? (Array.isArray(x.segments) ? null : null);
  return x && x.type === 'Path' && Array.isArray(x.segments) && x.segments.length === 1 ? x.segments[0] : null;
}
function paramTypeName(p) {
  const t = p && p.ty;
  if (!t) return null;
  if (t.type === 'NamedType') return t.name;
  if (t.type === 'RefType' || t.type === 'BorrowType') return paramTypeName({ ty: t.inner ?? t.innerTy });
  return null;
}

// Every name a statement binds, so the taint pass knows what a local is.
function boundNames(stmt, out = []) {
  if (!stmt || typeof stmt !== 'object') return out;
  if (Array.isArray(stmt)) { for (const s of stmt) boundNames(s, out); return out; }
  if (stmt.type === 'Let' && stmt.name) out.push(stmt.name);
  return out;
}

// THE TAINT PASS. `carries(x)` answers "is the value of x (or something inside it) the parameter's
// pointer". `tainted` holds the locals that carry it. A use that puts a carrying value where it can
// outlive the call is an escape; a store into a local container that does not leave is a borrow-store.
//
// Builtins with no body: a short list of the ones that only read a string. Anything not on it is
// UNKNOWN, which the consumers treat as escapes. The list is a claim about these five functions, not a
// general permission for bodyless callees.
const READING_BUILTINS = new Set(['len', 'print', 'to_string', 'string::parse_int', 'core::ok', 'eprint', 'debug']);

// True when parameter i of f is typed by one of f's own type parameters.
function isTypeParam(f, i) {
  const t = (f.params ?? [])[i] && (f.params ?? [])[i].ty;
  const nm = t && t.type === 'NamedType' ? t.name : null;
  if (!nm) return false;
  return (f.generics ?? []).some((g) => (typeof g === 'string' ? g : g.name) === nm);
}

// The declared return type of the callee at a call, or null when it is not visible here.
let FN_TABLE = null;
const CLOSURES = new Map(); // a local bound to a closure, so a call through it knows its result type
function returnTypeName(call) {
  const c = call && call.callee;
  if (!c || c.type !== 'Path' || !Array.isArray(c.segments) || c.segments.length !== 1) return null;
  const f = FN_TABLE && FN_TABLE.get(c.segments[0]);
  if (!f || !f.ret) return null;
  if (f.ret.type === 'NamedType') return f.ret.name;
  return null;
}

// The result type of a closure: its declared type, else the type of what it returns.
function closureResultName(closure) {
  if (!closure) return null;
  if (closure.ret && closure.ret.type === 'NamedType') return closure.ret.name;
  let out = null;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Return' && n.value && n.value.type === 'Cast' && n.value.ty && n.value.ty.type === 'NamedType') out = n.value.ty.name;
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
      if (typeof v === 'object') walk(v);
    }
  };
  walk(closure.body);
  return out;
}

function escapeInfo(fn, paramName, calleeClass) {
  const tainted = new Set();       // locals that hold the pointer
  const containers = new Set();    // tainted locals that are a struct/vec/closure built from it
  const notes = [];
  let storedInside = false;
  let escapes = false;
  const body = fn.body;
  if (!body) return { escapes: true, storedInside: false, notes: ['no body'] };

  const mentions = (n) => {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(mentions);
    if (isPath(n, paramName)) return true;
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
      if (typeof v === 'object' && mentions(v)) return true;
    }
    return false;
  };

  const carries = (n) => {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(carries);
    switch (n.type) {
      case 'Path': {
        if (isPath(n, paramName)) return true;
        const r = rootName(n);
        return !!(r && tainted.has(r));
      }
      case 'Paren': return carries(n.expr ?? n.inner);
      case 'StructLit': return (n.fields ?? []).some((f) => carries(f.value));
      case 'VecLit': case 'Tuple': case 'ArrayLit': return (n.elems ?? n.items ?? []).some(carries);
      case 'Field': case 'Index': {
        // a field or element of a tainted local: the string inside it
        const r = rootName(n);
        return !!(r && tainted.has(r));
      }
      case 'Cast': {
        // a cast to a scalar produces a scalar; a cast to a string or a container keeps the pointer
        const t = n.ty && (n.ty.name ?? null);
        return !!(t && (t === 'string' || t === 'Vec' || t === 'bytes')) && carries(n.expr);
      }
      case 'Call': {
        // A call's result carries the pointer only if the result TYPE can hold one. len() returns an
        // int and cannot; a struct or a string can. A callee with no visible declaration is treated as
        // able to (the same rule as everywhere else: unproved is the unsafe direction).
        const cl = n.callee && n.callee.type === 'Path' && n.callee.segments?.length === 1 ? CLOSURES.get(n.callee.segments[0]) : null;
        const rt = cl ? closureResultName(cl) : returnTypeName(n);
        if (rt === null) return true;
        return (rt === 'string' || rt === 'bytes' || rt === 'Vec') && carriesArg(n);
      }
      default: return false;
    }
  };
  // Does this call hand a carrying value to a callee that may keep it?
  const carriesArg = (call) => (call.args ?? []).some(carries);

  // Every local a statement binds, and every statement's own structure, walked in order.
  const scan = (stmts) => {
    for (const st of stmts ?? []) {
      if (!st || typeof st !== 'object') continue;
      if (st.type === 'Block') { scan(st.stmts); continue; }
      if (st.type === 'If' || st.type === 'While' || st.type === 'For') {
        // A loop can run the body any number of times; nothing here depends on that, so the same rules
        // apply to the body and the branches.
        scan(st.then ? [st.then] : st.body ? [st.body] : []);
        if (st.else) scan([st.else]);
        if (mentions(st.cond)) notes.push('compared');
        continue;
      }
      if (st.type === 'Return') {
        if (carries(st.value)) { escapes = true; notes.push('returned'); }
        continue;
      }
      if (st.type === 'Let' || st.type === 'Assign') {
        const init = st.init ?? st.value;
        const name = st.name ?? (st.target && st.target.type === 'Path' ? st.target.segments?.[0] : null);
        if (!init) continue;
        if (!carries(init) && !mentions(init)) continue;
        // A closure that mentions the parameter captures it. It leaves unless every use of the bound
        // name in this body is a direct call - that is the "called inside the callee" shape.
        if (init.type === 'Closure' && mentions(init)) {
          if (name) CLOSURES.set(name, init);
          const calledHere = name && name !== '__assign__' && closureIsOnlyCalled(body.stmts, name);
          if (calledHere) { notes.push(`captured and called inside (${name})`); continue; }
          escapes = true; notes.push(`captured by a closure that leaves (${name ?? '?'})`);
          continue;
        }
        if (name) {
          tainted.add(name);
          if (['StructLit', 'VecLit', 'Tuple', 'ArrayLit'].includes(init.type)) { containers.add(name); storedInside = true; notes.push(`stored into ${name}`); }
          else if (init.type === 'Call' && /\.new$|::new$/.test(calleeText({ callee: init.callee }))) { containers.add(name); notes.push(`container local ${name}`); }
          else notes.push(`bound to ${name}`);
        }
        // A store through a field or index of something outside this frame escapes.
        if (st.type === 'Assign' && st.target && (st.target.type === 'Field' || st.target.type === 'Index')) {
          const r = rootName(st.target);
          if (!r || !tainted.has(r)) { escapes = true; notes.push('stored through a target this analysis does not own'); }
          else { storedInside = true; notes.push(`stored into ${r}`); }
        }
        continue;
      }
      // An expression statement: a call, a push, a print, a comparison.
      const e = st.expr ?? st.value ?? st;
      if (e && e.type === 'Call') {
        const c = e.callee;
        const argCarries = (e.args ?? []).some(carries);
        if (c && c.type === 'Field') {
          // v.push(x): a store into a local container, or a method on something else.
          const r = rootName(c.object);
          if (r && (tainted.has(r) || containers.has(r))) { storedInside = true; containers.add(r); notes.push(`stored into ${r}`); }
          else if (argCarries) { escapes = true; notes.push('handed to a method this analysis does not own'); }
          continue;
        }
        if (c && c.type === 'Path') {
          const name = (c.segments ?? []).join('::');
          if (!argCarries) continue;
          const cls = calleeClass(e);
          if (cls === ESCAPE || cls === UNKNOWN) {
            if (READING_BUILTINS.has(name)) { notes.push(`read by builtin ${name}`); continue; }
            escapes = true; notes.push(`handed to a ${cls} callee (${name})`);
            continue;
          }
          notes.push(`read by a ${cls} callee (${name})`);
          continue;
        }
        if (argCarries) { escapes = true; notes.push('handed to a callee this analysis does not own'); }
        continue;
      }
      if (mentions(st)) { escapes = true; notes.push('used in a statement this analysis does not model'); }
    }
  };
  scan(body.stmts);
  // A container that received the pointer and then left would have been caught by the return, the
  // closure or the call rule; a container still here is one that dies with the frame.
  return { escapes, storedInside, notes };
}

// True when every mention of `name` in these statements is the callee of a direct call.
function closureIsOnlyCalled(stmts, name) {
  let ok = true;
  let uses = 0;
  const walk = (n, parentKey) => {
    if (!ok || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, parentKey); return; }
    if (isPath(n, name)) {
      if (parentKey === 'callee') uses++;
      else ok = false;
      return;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
      if (typeof v === 'object') walk(v, k);
    }
  };
  walk(stmts, null);
  return ok && uses > 0;
}

function collectCalls(n, out) {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { for (const x of n) collectCalls(x, out); return out; }
  if (n.type === 'Call') out.push(n);
  for (const [k, v] of Object.entries(n)) {
    if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
    if (typeof v === 'object') collectCalls(v, out);
  }
  return out;
}

// A CALL CYCLE IS ORDINARY RUU, and it has to terminate on the call graph rather than on the stack.
// `fn walk(b: &Box, out: &mut string) { walk(&b.children[i], out); }` is the shape this analysis exists
// for, and the recursion that answers "what can the callee do with this parameter" follows the call
// graph, so f calling f - or f and g calling each other - overflowed the stack and the compiler died
// with its own internal error.
//
// A guard that stops on a revisit is not enough. Stopping early can return a MORE PERMISSIVE class than
// the true one, and a more permissive class licenses a free, so a leak row could go green because the
// analysis gave up rather than because the code is clean. The memo therefore keeps the previous pass's
// answer for a pair already on the stack, and the passes repeat until nothing moves. The lattice is
// borrow-read < borrow-store < escapes and the scan is monotone in the callee's class, so the iteration
// reaches the LEAST fixed point in at most three passes: a string read all the way round a cycle stays
// borrow-read, and one that escapes anywhere in the cycle escapes everywhere in it. Nothing is capped
// by a depth, and nothing is guessed from where the stack happened to stop.
//
// An acyclic program never fires the marker, so it is computed in exactly one pass and gets exactly the
// answer it got before this change.
const CLASSIFIER_STATE = new WeakMap(); // resolve -> { prev, cur, stack, running, cycled, fnTable }

function stateFor(resolve, fnTable) {
  let st = CLASSIFIER_STATE.get(resolve);
  if (!st) {
    st = { prev: new Map(), cur: new Map(), stack: new Map(), running: false, cycled: false, fnTable };
    CLASSIFIER_STATE.set(resolve, st);
  }
  return st;
}
function memoAt(map, decl, i) { const m = map.get(decl); return m ? m.get(i) : undefined; }
function memoPut(map, decl, i, v) { let m = map.get(decl); if (!m) { m = new Map(); map.set(decl, m); } m.set(i, v); }
function sameMemo(a, b) {
  if (a.size !== b.size) return false;
  for (const [d, m] of a) {
    const n = b.get(d);
    if (!n || n.size !== m.size) return false;
    for (const [i, v] of m) if (n.get(i) !== v) return false;
  }
  return true;
}

function classifyOne(decl, i, resolve, st) {
  const done = memoAt(st.cur, decl, i);
  if (done !== undefined) return done;
  let onStack = st.stack.get(decl);
  if (onStack && onStack.has(i)) {
    // A cycle. Answer with the previous pass's value for this pair; the passes settle it.
    st.cycled = true;
    return memoAt(st.prev, decl, i) ?? BORROW_READ;
  }
  if (!onStack) { onStack = new Set(); st.stack.set(decl, onStack); }
  onStack.add(i);
  const p = (decl.params ?? [])[i];
  const savedTable = FN_TABLE;
  const savedClosures = new Map(CLOSURES);
  FN_TABLE = st.fnTable;
  CLOSURES.clear();
  let info;
  try {
    info = escapeInfo(decl, p.name, (call) => {
      const target = resolve(call);
      if (!target || target.extern || target.isAsync || target.isRule || (target.requires ?? []).length || (target.ensures ?? []).length || !target.body) return UNKNOWN;
      const at = (call.args ?? []).findIndex((a) => mentionsName(a, p.name));
      if (at < 0) return BORROW_READ;
      // The nested classification owns CLOSURES and FN_TABLE while it runs; the outer scan's copies are
      // restored on the way out, so a callee's locals never leak into the caller's analysis.
      const innerTable = FN_TABLE;
      const innerClosures = new Map(CLOSURES);
      try {
        return classifyParamNode(target, at, resolve);
      } finally {
        FN_TABLE = innerTable;
        CLOSURES.clear();
        for (const [k, v] of innerClosures) CLOSURES.set(k, v);
      }
    });
  } finally {
    onStack.delete(i);
    FN_TABLE = savedTable;
    CLOSURES.clear();
    for (const [k, v] of savedClosures) CLOSURES.set(k, v);
  }
  const cls = info.escapes ? ESCAPE : (info.storedInside ? BORROW_STORE : BORROW_READ);
  memoPut(st.cur, decl, i, cls);
  return cls;
}

// The classification for one parameter of one declaration, for a caller that already has the AST node
// (the llvm backend's function table is the same nodes this module parses). `resolve(callNode)` returns
// the declaration of a callee or null; a null is unknown, which is escapes. `fnTable`, when the caller
// has one, is the module's own function table, which escapeInfo uses to read a call's result type.
export function classifyParamNode(fnDecl, paramIndex, resolve, fnTable = null) {
  const p = (fnDecl.params ?? [])[paramIndex];
  if (!p || paramTypeName(p) !== 'string') return BORROW_READ;
  const st = stateFor(resolve, fnTable);
  if (st.running) return classifyOne(fnDecl, paramIndex, resolve, st);
  st.running = true;
  try {
    for (let pass = 0; pass < 4; pass++) {
      st.cur = new Map();
      st.cycled = false;
      classifyOne(fnDecl, paramIndex, resolve, st);
      const settled = sameMemo(st.cur, st.prev) || !st.cycled;
      st.prev = st.cur;
      if (settled) break;
    }
  } finally {
    st.running = false;
  }
  return memoAt(st.prev, fnDecl, paramIndex) ?? BORROW_READ;
}

// Build the classification for a PROGRAM: one or more parsed files, each named by its module name (the
// file's basename without .ruu). A module-qualified call `mod::fn` resolves into the module when that
// module is part of the program, and stays unknown - with the reason recorded as a residue - when it is
// not: an imported package, a builtin module, a file outside the compiled set.
export function classifyProgram(units) {
  const modules = new Map(); // module name -> Map(fn name -> decl)
  for (const u of units) {
    const fns = new Map();
    for (const it of u.ast.items ?? []) if (it && it.type === 'Fn' && it.name) fns.set(it.name, it);
    modules.set(u.name, fns);
  }
  return classifyWith(modules);
}

// One file, its own module name. Kept because most readers want one file and nothing else.
export function classifyFile(ast, moduleName = 'main') {
  return classifyProgram([{ name: moduleName, ast }]);
}

function classifyWith(modules) {
  const resolve = (call, here) => {
    const c = call && call.callee;
    if (!c || c.type !== 'Path' || !Array.isArray(c.segments)) return { fn: null, why: 'callee-not-a-path' };
    const segs = c.segments;
    if (segs.length === 1) {
      const f = modules.get(here)?.get(segs[0]);
      return f ? { fn: f, why: null } : { fn: null, why: 'unresolved-name' };
    }
    if (segs.length === 2) {
      const mod = modules.get(segs[0]);
      if (!mod) return { fn: null, why: 'module-not-in-tree' };   // the honest floor
      const f = mod.get(segs[1]);
      return f ? { fn: f, why: null } : { fn: null, why: 'module-in-tree-fn-missing' };
    }
    return { fn: null, why: 'nested-module' };
  };
  const visible = (f) => !(f.extern || f.isAsync || f.isRule || (f.requires ?? []).length || (f.ensures ?? []).length || !f.body);
  const resolvers = new Map();
  const resolverFor = (here) => {
    let r = resolvers.get(here);
    if (!r) {
      r = (call) => {
        const x = resolve(call, here);
        return x.fn && visible(x.fn) ? x.fn : null;
      };
      resolvers.set(here, r);
    }
    return r;
  };
  // ONE ANALYSIS, ONE ANSWER. The call-site class comes from the same function the compiler's backend
  // asks, so a cycle is the fixed point here as well rather than a revisit guess, and a deep chain is
  // classified rather than capped at six. The guard this replaced - a per-chain `seen` set answering
  // borrow-read on a revisit and a depth cap of 6 answering escapes - could disagree with the compiler
  // about the same call site, and the census is what we quote when we say how many programs fall into
  // which class, so a disagreement there is a published number that is the analysis's guess.
  const classOf = (f, here, i) => classifyParamNode(f, i, resolverFor(here), modules.get(here) ?? null);

  const calls = [];
  const visit = (n, here, inFn) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x, here, inFn); return; }
    if (n.type === 'Call') {
      const r = resolve(n, here);
      const target = r.fn && visible(r.fn) ? r.fn : null;
      for (let i = 0; i < (n.args ?? []).length; i++) {
        const a = n.args[i];
        const genericParam = target ? isTypeParam(target, i) : false;
        const isStringArg = target ? (paramTypeName((target.params ?? [])[i]) === 'string' || genericParam) : true;
        if (!isStringArg) continue;
        const calleeName = n.callee && n.callee.type === 'Path' ? (n.callee.segments ?? []).join('::') : calleeText(n);
        let cls, reason = null;
        if (!target) {
          if (READING_BUILTINS.has(calleeName)) { cls = BORROW_READ; }
          else { cls = UNKNOWN; reason = r.why ?? (r.fn ? 'callee-not-visible' : 'unresolved'); }
        } else if (genericParam) { cls = UNKNOWN; reason = 'type-parameter'; }
        else cls = classOf(target, here, i);
        calls.push({ fn: inFn, module: here, line: n.line, col: n.col, callee: calleeName, argIndex: i, cls, reason, argRoot: rootName(a) });
      }
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
      if (typeof v === 'object') visit(v, here, inFn);
    }
  };
  for (const [mod, fns] of modules) for (const [, f] of fns) visit(f.body, mod, f.name);

  const totals = { [BORROW_READ]: 0, [BORROW_STORE]: 0, [ESCAPE]: 0, [UNKNOWN]: 0 };
  const reasons = new Map();
  for (const c of calls) {
    totals[c.cls]++;
    if (c.cls === UNKNOWN) reasons.set(c.reason, (reasons.get(c.reason) ?? 0) + 1);
  }
  return { calls, totals, reasons, modules: [...modules.keys()] };
}

function mentionsName(n, name) {
  if (!n || typeof n !== 'object') return false;
  if (Array.isArray(n)) return n.some((x) => mentionsName(x, name));
  if (isPath(n, name)) return true;
  for (const [k, v] of Object.entries(n)) {
    if (k === 'ty' || k === 'loc' || k === 'line' || k === 'col' || k === 'resolved') continue;
    if (typeof v === 'object' && mentionsName(v, name)) return true;
  }
  return false;
}
function calleeText(call) {
  const c = call && call.callee;
  if (!c) return '?';
  if (c.type === 'Path') return (c.segments ?? []).join('::');
  if (c.type === 'Field') return `${calleeText({ callee: c.object })}.<fn>`;
  return c.type;
}
export { BORROW_READ, BORROW_STORE, ESCAPE, UNKNOWN };
