// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Lowering: checked AST -> Ruu IR.
//
// What the IR is: a normalised, fully typed core form of the program. Compared with the
// AST it has no `Paren` nodes, every expression keeps its resolved type, every call names
// its target (a function instance, a native, a method on a concrete type, or a builtin),
// struct literals and enum variants name the type they build, closures carry their capture
// list, and loops know what they iterate. Functions are taken from the checked env, so a
// monomorphised instance is its own IR function.
//
// What the IR is not: it is not SSA, not three-address code and not machine code. There is
// no register allocation and no calling convention. A native backend would lower this form
// further; compiler/backend/ documents where that work would start.
//
// The reference interpreter executes this form, so the optimizer's output is what runs.

const SHARED = new Set(['ty', 'resolved', 'resolvedSegs', 'method', 'instance', 'file']);
const BUILTINS = new Set(['print', 'to_string', 'len', 'div_round']);

export function compileIr(program, env) {
  return new Lowerer(env).program(program);
}

class Lowerer {
  constructor(env) {
    this.env = env;
    this.count = 0;
    this.lowered = new WeakMap();
  }

  program(program) {
    const items = [];
    for (const [name, sig] of this.env.fns) {
      if (!sig || !sig.node || sig.node.type !== 'Fn') continue;
      items.push(this.function(sig.node, { kind: 'fn', name }));
      this.count++;
    }
    for (const [owner, table] of this.env.methods) {
      for (const [name, sig] of table) {
        if (!sig || !sig.node || sig.node.type !== 'Fn') continue; // native methods have no body here
        items.push(this.function(sig.node, { kind: 'method', owner, name }));
        this.count++;
      }
    }
    for (const [name, info] of this.env.structs) {
      if (info.node) items.push({ ...this.copy(info.node), name });
    }
    for (const it of program.items) {
      if ((it.type === 'Const'||it.type==='GlobalVar')) items.push({ ...this.copy(it), value: this.expr(it.value) });
      else if (it.type === 'Enum' || it.type === 'Trait' || it.type === 'TypeAlias') items.push(this.copy(it));
    }
    return { program: { type: 'Program', form: 'ruu-ir', file: program.file, items }, env: this.env, stats: { functions: this.count } };
  }

  function(node, meta) {
    return {
      type: 'Fn',
      kind: meta.kind,
      owner: meta.owner ?? null,
      name: meta.name ?? node.name,
      pub: !!node.pub,
      isAsync:!!node.isAsync,
      extern: node.extern ?? null,
      export: !!node.export,
      params: node.params.map((p) => ({ name: p.name, mut: !!p.mut, ref: !!p.ref, refMut: !!p.refMut, ty: p.ty ?? p.tyResolved ?? null })),
      ret: node.ret ?? null,
      requires: (node.requires ?? []).map((r) => this.expr(r)),
      ensures: (node.ensures ?? []).map((e) => this.expr(e)),
      body: node.body ? this.expr(node.body) : null,
      line: node.line,
      col: node.col,
      file: node.file,
    };
  }

  // Copies a node tree, keeping resolved types by reference (immutable and shared).
  copy(node) {
    if (node === null || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((x) => this.copy(x));
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (SHARED.has(k)) out[k] = v;
      else if (v && typeof v === 'object') out[k] = this.expr(v);
      else out[k] = v;
    }
    return out;
  }

  expr(e) {
    if (e === null || typeof e !== 'object') return e;
    if (this.lowered.has(e)) return this.lowered.get(e);
    const out = this.exprInner(e);
    this.lowered.set(e, out);
    return out;
  }

  exprInner(e) {
    if (e === null || typeof e !== 'object') return e;
    if (Array.isArray(e)) return e.map((x) => this.expr(x));
    switch (e.type) {
      case 'Paren': {
        const inner = this.expr(e.expr);
        if (!inner.ty && e.ty) inner.ty = e.ty;
        return inner;
      }
      case 'Call': return this.call(e);
      case 'For': return this.forLoop(e);
      case 'StructLit': {
        const out = this.copy(e);
        out.fields = e.fields.map((f) => ({ name: f.name, value: this.expr(f.value) }));
        return out;
      }
      case 'Path': {
        const out = this.copy(e);
        out.kind = e.resolvedSegs ? 'variant' : e.instance ? 'fn' : 'var';
        return out;
      }
      case 'Interp': {
        const out = this.copy(e);
        out.parts = e.parts.map((p) => (p.kind === 'text' ? p : { ...p, expr: this.expr(p.expr) }));
        return out;
      }
      case 'Match': {
        const out = this.copy(e);
        out.scrutinee = this.expr(e.scrutinee);
        out.arms = e.arms.map((a) => ({ ...this.copy(a), body: this.expr(a.body), guard: a.guard ? this.expr(a.guard) : null }));
        return out;
      }
      // `unsafe { .. }` and `atomic { .. }` wrap a block rather than carrying statements of
      // their own, so both shapes have to be lowered here.
      case 'Block': case 'UnsafeBlock': case 'AtomicBlock': {
        const out = this.copy(e);
        if (e.stmts) out.stmts = e.stmts.map((s) => this.stmt(s));
        if (e.tail) out.tail = this.expr(e.tail);
        if (e.body) out.body = this.expr(e.body);
        return out;
      }
      default: return this.copy(e);
    }
  }

  stmt(s) {
    if (!s || typeof s !== 'object') return s;
    const out = this.copy(s);
    if (s.init) out.init = this.expr(s.init);
    if (s.value) out.value = this.expr(s.value);
    if (s.expr) out.expr = this.expr(s.expr);
    if (s.cond) out.cond = this.expr(s.cond);
    if (s.body) out.body = this.expr(s.body);
    if (s.type === 'For') {
      const f = this.forLoop(s);
      out.iter = f.iter;
      out.body = f.body;
      out.iterKind = f.iterKind;
    }
    if (s.message) out.message = this.expr(s.message);
    return out;
  }

  call(e) {
    const out = this.copy(e);
    out.args = e.args.map((a) => this.expr(a));
    out.callee = this.expr(e.callee);
    const c = e.callee;
    if (e.method) {
      out.callKind = 'method';
      out.target = { owner: e.method.owner, name: e.method.name, mode: e.method.mode, dyn: !!e.method.dyn };
      return out;
    }
    if (c.type === 'Path' && c.segments.length === 2 && c.segments[0] === 'crypto') {
      out.callKind = 'native';
      out.target = { native: c.segments.join('::') };
    } else if (c.type === 'Path' && c.segments.length === 1 && BUILTINS.has(c.segments[0]) && !this.env.fns.has(c.segments[0])) {
      out.callKind = 'builtin';
      out.target = { builtin: c.segments[0] };
    } else if (c.type === 'Path' && c.segments.length === 1) {
      out.callKind = 'fn';
      out.target = { fn: c.instance ?? c.segments[0] };
    } else if (c.type === 'Path') {
      out.callKind = 'assoc';
      out.target = { fn: (c.resolvedSegs ?? c.segments).join('::') };
    } else {
      out.callKind = 'value';
    }
    return out;
  }

  forLoop(e) {
    // `iterKind` answers "what does this loop walk". The checker has already refused every type it
    // cannot answer for: E0214 "value cannot be iterated" (compiler/semantic/codes.js:53) is raised
    // at compiler/semantic/checker.js:1876 for anything that is not a range, an array, a vec-shaped
    // value, bytes or an iter::Iter. Measured on all four surfaces, `for x in 5`,
    // `for x in (1, 2)`, `for kv in map` and `for ch in "hi"` each stop there with a located E0214.
    //
    // THE LAST ARM BELOW DEPENDS ON THAT, AND IS UNREACHABLE TODAY. Bytes is the case that shows the
    // dependency working: when the checker learned to walk a bytes value, this chain learned it in
    // the same change (the two arms above the last one), because a bytes value that fell through
    // would be lowered as a vec. This pass cannot refuse instead of falling through: it has no error
    // channel at all (compileIr is called bare from compiler/ir/run.js:16, and there is no throw, no
    // `this.err`, no position and no error type here). So the dependency is recorded here and pinned
    // from outside by tests/iteration_kind_dependency.test.js: the refused shapes stay refused, and
    // the bytes loop stays correct, on all four surfaces.
    //
    // What the last arm would do was measured by removing the E0214 raise and building
    // `for x in 5`: js compiles it as a vec and the artifact then dies at run time with a host
    // TypeError and no Ruu diagnostic at all, llvm and wasm refuse with a located E-BACKEND naming
    // the value, and the interpreter dies with an internal error (BigInt mixed with a number). None
    // of the three names this site, and the interpreter never reads iterKind anyway - it dispatches
    // on the runtime value (compiler/interpreter/interpreter.js:490-502).
    const t = e.iter.ty;
    const kind = !t ? 'unknown'
      : t.k === 'range' ? 'range'
      : t.k === 'array' ? 'array'
      : t.k === 'ref' && t.inner && t.inner.k === 'array' ? 'array'
      : t.k === 'prim' && t.name === 'bytes' ? 'bytes'
      : t.k === 'ref' && t.inner && t.inner.k === 'prim' && t.inner.name === 'bytes' ? 'bytes'
      : t.k === 'ref' ? 'vec'
      : 'vec';
    const out = this.copy(e);
    out.iter = this.expr(e.iter);
    out.body = this.expr(e.body);
    out.iterKind = kind;
    return out;
  }
}
